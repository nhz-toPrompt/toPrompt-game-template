/**
 * The one wrapper for every Anthropic call.
 * - Structured output via tool use: one tool per expected output, forced with tool_choice, validated with zod,
 *   one retry that sends the validation errors back as an is_error tool_result.
 * - Prompt caching: large fixed system blocks marked cache_control ephemeral, always in the same order.
 * - Cost: usage → pricing.ts → RunContext (cap enforced there) → costUpdate.
 * - Logging: every request/response to runs/<id>/calls/NN-<step>.json (secrets removed).
 * - Streaming for every call (long outputs). No eager_input_streaming: with it the API sends the model's tool JSON
 *   unvalidated, and the SDK strictly parses each tool_use block when it ends (content_block_stop) — one raw control
 *   character in generated code threw inside the SDK and killed the call (twice: an ice run and a BMX run). Without
 *   it the API buffers and validates the JSON; progress arrives in larger chunks.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import type { z } from 'zod/v4';
import { CancelledError, CostCapError, type RunContext } from './context';
import type { ModelRole, Usage } from './pricing';
import { toolSchema } from './schemas';

const ENV = { sonnet: 'TP_MODEL_SONNET', haiku: 'TP_MODEL_HAIKU' } as const;

/** Exit with a clear message when credentials or model ids are missing. Never guesses ids. */
export function requireLlmEnv(): void {
  const missing = [...Object.values(ENV), 'ANTHROPIC_API_KEY'].filter((k) => !process.env[k]);
  if (missing.length) {
    console.error(
      `\n✗ Missing environment variable(s): ${missing.join(', ')}\n` +
      '  Set them in your shell or in .env.generator at the repo root (git-ignored), e.g.\n' +
      '    ANTHROPIC_API_KEY=…\n    TP_MODEL_SONNET=<the Sonnet 4.6 model id toPrompt uses>\n    TP_MODEL_HAIKU=<the Haiku 4.5 model id toPrompt uses>\n' +
      '  Model ids are never guessed by the generator.\n',
    );
    process.exit(2);
  }
}

export function modelId(role: ModelRole): string {
  const id = process.env[ENV[role]];
  if (!id) throw new Error(`${ENV[role]} is not set`);
  return id;
}

let client: Anthropic | null = null;
function getClient(): Anthropic {
  // Outer loop retries transient connection errors with logging; keep per-attempt timeout bounded
  // so a stalled TCP stream fails over in 4 min instead of hanging silently for 40 min.
  client ??= new Anthropic({ maxRetries: 2, timeout: 4 * 60 * 1000 });
  return client;
}

/** Transient transport failures (stream drops / APIConnectionError). Not validation problems. */
export function isTransientConnectionError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return /terminated|ECONNRESET|ETIMEDOUT|EPIPE|socket hang up|network|fetch failed|connection error|APIConnectionError|ConnectTimeout|other side closed|UND_ERR|overloaded|529/i.test(msg);
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new CancelledError();
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    const onAbort = () => { clearTimeout(t); reject(new CancelledError()); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface SystemPart {
  text: string;
  /** Mark as a cache breakpoint (max 4 per request). Keep cached parts first and in a fixed order. */
  cache?: boolean;
}

/** A screenshot sent with the user message (PNG or JPEG), shown after its label. */
export interface ImageInput { path: string; label?: string }

export interface StructuredCall<T> {
  step: string;
  role: ModelRole;
  system: SystemPart[];
  user: string;
  /** Images placed before the user text (vision: the looks review). Logged as placeholders, never as data. */
  images?: ImageInput[];
  tool: { name: string; description: string; schema: z.ZodType<T> };
  maxTokens: number;
  /** Optional input normalizer/repair run before zod validation (e.g. recovering leaked XML params). */
  normalizeInput?: (raw: unknown) => unknown;
  /** Optional extra repair instruction appended to zod validation failures on retry. */
  repairHint?: (issues: string, raw: unknown) => string | null;
  /** Extra semantic validation; return an error message to send back to the model once. */
  validate?: (data: T) => string | null;
  /** One more retry (3 attempts) when the second attempt fails for a different reason than the first. */
  extraRetryOnNewProblem?: boolean;
  /** Live progress while the tool input streams (characters of JSON so far). */
  onProgress?: (chars: number) => void;
}

/** Models that rejected forced tool_choice (newer models do): fall back to auto + instruction. */
const forcedUnsupported = new Set<string>();

const SECRET = /sk-ant-[A-Za-z0-9_-]{8,}/g;
function redact(s: string): string {
  let out = s.replace(SECRET, 'sk-ant-[REDACTED]');
  const key = process.env.ANTHROPIC_API_KEY;
  if (key && key.length > 8) out = out.split(key).join('[REDACTED]');
  return out;
}

function logCall(ctx: RunContext, step: string, body: unknown): void {
  const dir = join(ctx.runDir, 'calls');
  mkdirSync(dir, { recursive: true });
  const n = String(++ctx.callIndex).padStart(2, '0');
  writeFileSync(join(dir, `${n}-${step}.json`), redact(JSON.stringify(body, null, 2)));
}

export class LlmOutputError extends Error {}

/** Mutable accumulator tracking tokens across Anthropic SSE stream events (survives abort/timeout/drop). */
export class StreamUsageTracker {
  readonly usage: Usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

  observe(ev: { type: string; message?: { usage?: Partial<Usage> }; usage?: Partial<Usage> }): void {
    const merge = (u?: Partial<Usage>) => {
      if (!u) return;
      if (typeof u.input_tokens === 'number') this.usage.input_tokens = Math.max(this.usage.input_tokens, u.input_tokens);
      if (typeof u.output_tokens === 'number') this.usage.output_tokens = Math.max(this.usage.output_tokens, u.output_tokens);
      if (typeof u.cache_creation_input_tokens === 'number') {
        this.usage.cache_creation_input_tokens = Math.max(this.usage.cache_creation_input_tokens ?? 0, u.cache_creation_input_tokens);
      }
      if (typeof u.cache_read_input_tokens === 'number') {
        this.usage.cache_read_input_tokens = Math.max(this.usage.cache_read_input_tokens ?? 0, u.cache_read_input_tokens);
      }
    };
    if (ev.type === 'message_start') merge(ev.message?.usage);
    else if (ev.type === 'message_delta') merge(ev.usage);
  }

  hasAny(): boolean {
    return this.usage.input_tokens > 0
      || this.usage.output_tokens > 0
      || (this.usage.cache_creation_input_tokens ?? 0) > 0
      || (this.usage.cache_read_input_tokens ?? 0) > 0;
  }
}

/** Run one structured call; returns validated tool input. */
export async function callStructured<T>(ctx: RunContext, call: StructuredCall<T>): Promise<T> {
  const model = modelId(call.role);
  const tool: Anthropic.Tool = {
    name: call.tool.name,
    description: call.tool.description,
    input_schema: toolSchema(call.tool.schema) as Anthropic.Tool.InputSchema,
  };
  const system: Anthropic.TextBlockParam[] = call.system.map((p) => ({
    type: 'text',
    text: p.text,
    ...(p.cache ? { cache_control: { type: 'ephemeral' as const } } : {}),
  }));
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: userContent(call) }];

  let lastError = '';
  const problems: string[] = [];
  // Connection retries are separate from validation attempts: a dropped stream must not burn the only
  // validation retry (and "Connection error." from the SDK must match — earlier regex missed it).
  const MAX_CONNECTION_RETRIES = 4;
  for (let attempt = 0; attempt < 4; attempt++) {
    // Attempts 3 & 4 only when allowed and the previous attempt made progress (failed for a new reason).
    if (attempt >= 2 && (!call.extraRetryOnNewProblem || problems[attempt - 1] === problems[attempt - 2])) break;
    const forced = !forcedUnsupported.has(model);
    const sys = forced ? system : [...system, { type: 'text' as const, text: `Respond only by calling the ${call.tool.name} tool exactly once.` }];
    const request: Anthropic.MessageCreateParamsNonStreaming = {
      model,
      max_tokens: call.maxTokens,
      system: sys,
      tools: [tool],
      tool_choice: forced ? { type: 'tool', name: call.tool.name } : { type: 'auto' },
      messages,
    };
    const t0 = Date.now();
    let message: Anthropic.Message;
    let connectionTries = 0;
    try {
      for (;;) {
        const tracker = new StreamUsageTracker();
        let usageCredited = false;
        const creditPartial = (ignoreCap: boolean) => {
          if (usageCredited || !tracker.hasAny()) return;
          usageCredited = true;
          ctx.addUsage(call.step, call.role, tracker.usage, { ignoreCap });
        };
        try {
          ctx.checkCancelled();
          const stream = getClient().messages.stream(request, { signal: ctx.options.signal });
          // Progress & incremental usage from raw stream events. Never subscribe to 'inputJson': the SDK parses
          // partial JSON on every delta, which wastes CPU and crashes on unvalidated JSON.
          let chars = 0;
          stream.on('streamEvent', (ev) => {
            tracker.observe(ev as unknown as { type: string; message?: { usage?: Partial<Usage> }; usage?: Partial<Usage> });
            if (call.onProgress && ev.type === 'content_block_delta' && ev.delta.type === 'input_json_delta') {
              chars += ev.delta.partial_json.length;
              call.onProgress!(chars);
            }
          });
          message = materializeToolInputs(await stream.finalMessage());
          usageCredited = true;
          break;
        } catch (err) {
          const aborted = !!ctx.options.signal?.aborted || err instanceof Anthropic.APIUserAbortError;
          creditPartial(aborted);
          if (aborted) {
            if (tracker.hasAny()) logCall(ctx, call.step, { model, attempt, request: summarizeRequest(request), partialUsage: tracker.usage, error: 'cancelled' });
            throw new CancelledError();
          }
          if (forced && err instanceof Anthropic.BadRequestError && /tool_choice/i.test(err.message)) {
            forcedUnsupported.add(model);
            // Outer loop will rebuild with auto tool_choice.
            throw err;
          }
          if (isTransientConnectionError(err) && connectionTries < MAX_CONNECTION_RETRIES) {
            connectionTries++;
            const delay = Math.min(30_000, 1500 * 2 ** (connectionTries - 1));
            logCall(ctx, call.step, {
              model, attempt, connectionTries, delayMs: delay,
              request: summarizeRequest(request), partialUsage: tracker.hasAny() ? tracker.usage : undefined, error: String(err), retry: 'connection',
            });
            ctx.emit('nodeProgress', { step: call.step, status: 'retry-connection', try: connectionTries, delayMs: delay, error: String(err).slice(0, 160) });
            await sleep(delay, ctx.options.signal);
            continue;
          }
          throw err;
        }
      }
    } catch (err) {
      if (err instanceof CancelledError || ctx.options.signal?.aborted || err instanceof Anthropic.APIUserAbortError) throw err instanceof CancelledError ? err : new CancelledError();
      if (forced && err instanceof Anthropic.BadRequestError && /tool_choice/i.test(err.message)) {
        forcedUnsupported.add(model);
        attempt--;
        continue;
      }
      logCall(ctx, call.step, { model, attempt, request: summarizeRequest(request), error: String(err) });
      throw err;
    }
    let usd: number;
    try {
      usd = ctx.addUsage(call.step, call.role, message.usage);
    } catch (e) {
      // The call that crossed the cost cap is still logged (it was paid for), then the run stops.
      if (e instanceof CostCapError) logCall(ctx, call.step, { model, role: call.role, attempt, ms: Date.now() - t0, usd: 'over cap', request: summarizeRequest(request), response: { stop_reason: message.stop_reason, usage: message.usage, content: message.content }, problem: e.message });
      throw e;
    }
    const block = message.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === call.tool.name);

    let problem: string | null = null;
    let data: T | null = null;
    const badJson = (block as (Anthropic.ToolUseBlock & { [INVALID_JSON]?: string }) | undefined)?.[INVALID_JSON];
    if (badJson) problem = `Your ${call.tool.name} input was not valid JSON (${badJson}). Call ${call.tool.name} again with valid JSON: escape newlines, tabs and quotes inside strings.`;
    else if (message.stop_reason === 'max_tokens') problem = `Your output was cut off at max_tokens (${call.maxTokens}). Call ${call.tool.name} again with a shorter, complete answer.`;
    else if (!block) problem = `You must call the ${call.tool.name} tool.`;
    else {
      const normalized = call.normalizeInput ? call.normalizeInput(block.input) : block.input;
      const parsed = call.tool.schema.safeParse(normalized);
      if (!parsed.success) {
        const issues = formatZodIssues(parsed.error.issues);
        const hint = call.repairHint?.(issues, block.input);
        problem = `The ${call.tool.name} input failed validation:\n${issues}${hint ? `\n\n${hint}` : ''}`;
      } else {
        data = parsed.data;
        problem = call.validate?.(data) ?? null;
      }
    }
    logCall(ctx, call.step, {
      model, role: call.role, attempt, ms: Date.now() - t0, usd,
      request: summarizeRequest(request),
      response: { stop_reason: message.stop_reason, usage: message.usage, content: message.content },
      problem,
    });
    if (!problem && data !== null) return data;
    lastError = problem ?? 'unknown';
    problems.push(lastError);
    // Retry once with the errors sent back.
    messages.push({ role: 'assistant', content: message.content });
    messages.push({
      role: 'user',
      content: block
        ? [{ type: 'tool_result', tool_use_id: block.id, is_error: true, content: lastError }]
        : lastError,
    });
  }
  throw new LlmOutputError(`${call.step}: invalid output after retry — ${lastError.slice(0, 500)}`);
}

const INVALID_JSON = Symbol('invalidJson');

/** Raw control characters inside JSON strings → escapes (what the model meant); other text unchanged. */
export function repairJsonControlChars(json: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (const ch of json) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      else if (ch < ' ') { out += ch === '\n' ? '\\n' : ch === '\r' ? '\\r' : ch === '\t' ? '\\t' : `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`; continue; }
    } else if (ch === '"') inString = true;
    out += ch;
  }
  return out;
}

/**
 * Replace the SDK's lazily parsed tool_use blocks with plain ones. Their JSON is parsed strictly here; JSON with
 * raw control characters inside strings is repaired; anything still invalid is marked (→ one retry with the error)
 * instead of throwing later while validating, logging or replaying the message.
 */
export function materializeToolInputs(message: Anthropic.Message): Anthropic.Message {
  const content = message.content.map((b) => {
    if (b.type !== 'tool_use') return b;
    const raw = (b as unknown as Record<string, unknown>).__json_buf;
    // Copy every field except the lazy `input` getter (spreading the block would run the parser).
    const fields = Object.fromEntries(Object.keys(b).filter((k) => k !== 'input').map((k) => [k, (b as unknown as Record<string, unknown>)[k]]));
    const plain = { ...fields, input: {} } as Anthropic.ToolUseBlock & { [INVALID_JSON]?: string };
    if (typeof raw !== 'string') {
      try { plain.input = b.input; } catch (e) { plain[INVALID_JSON] = (e as Error).message; }
      return plain;
    }
    if (!raw.trim()) return plain;
    try { plain.input = JSON.parse(raw); }
    catch {
      try { plain.input = JSON.parse(repairJsonControlChars(raw)); }
      catch (e) { plain[INVALID_JSON] = (e as Error).message.slice(0, 200); }
    }
    return plain;
  });
  return { ...message, content } as Anthropic.Message;
}

export function userContent(call: Pick<StructuredCall<unknown>, 'user' | 'images'>): Anthropic.MessageParam['content'] {
  if (!call.images?.length) return call.user;
  const blocks: Anthropic.ContentBlockParam[] = [];
  for (const im of call.images) {
    const media = /\.jpe?g$/i.test(im.path) ? 'image/jpeg' as const : 'image/png' as const;
    blocks.push({ type: 'text', text: im.label ?? basename(im.path) });
    blocks.push({ type: 'image', source: { type: 'base64', media_type: media, data: readFileSync(im.path).toString('base64') } });
  }
  blocks.push({ type: 'text', text: call.user });
  return blocks;
}

/** Request for the call log: image data replaced by its size (logs stay small; the files are in the run folder). */
export function summarizeRequest(r: Anthropic.MessageCreateParamsNonStreaming) {
  const messages = r.messages.map((m) => (typeof m.content === 'string' ? m : {
    ...m,
    content: m.content.map((b) => (b.type === 'image' && b.source.type === 'base64' ? { type: 'image', source: `[${b.source.media_type}, ${Math.round((b.source.data.length * 3) / 4 / 1024)} KB, omitted]` } : b)),
  }));
  return { model: r.model, max_tokens: r.max_tokens, tool_choice: r.tool_choice, system: r.system, tools: r.tools, messages };
}

function formatZodIssues(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): string {
  return issues.slice(0, 30).map((i) => `- ${i.path.map(String).join('.') || '(root)'}: ${i.message}`).join('\n');
}

function tryParseJsonArray(text: string): unknown[] | null {
  const s = text.trim();
  if (!s.startsWith('[')) return null;
  // Strip any trailing leaked XML closing tag (e.g. `</parameter>`).
  const end = s.lastIndexOf(']');
  if (end < 0) return null;
  const candidate = s.slice(0, end + 1);
  for (const attempt of [candidate, repairJsonControlChars(candidate)]) {
    try {
      const parsed = JSON.parse(attempt);
      if (Array.isArray(parsed)) return parsed;
    } catch { /* try next */ }
  }
  return null;
}

/**
 * Recover malformed `write_files` tool inputs before zod validation:
 * - Haiku occasionally leaks `</notes>\n<parameter name="files">[...]` inside the `notes` string,
 *   leaving top-level `files` undefined.
 * - Models occasionally stringify `files`, rename `files` (`changes`/`patches`/`edits`), or pass a
 *   single `{ path, content }` object.
 * - Individual entries may use `file`/`filePath`/`filename` or `code`/`text`/`contents`, or prefix `src/game/`.
 */
export function normalizeWriteFilesInput(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const obj: Record<string, unknown> = { ...(raw as Record<string, unknown>) };

  // 1. Stringified `files` field.
  if (typeof obj.files === 'string') {
    const parsed = tryParseJsonArray(obj.files);
    if (parsed) obj.files = parsed;
  }

  // 2. Missing `files`: check common alias keys or single-file shape.
  if (!Array.isArray(obj.files)) {
    for (const alias of ['changes', 'patches', 'updated_files', 'updatedFiles', 'edits', 'file_writes', 'outputs']) {
      const v = obj[alias];
      if (Array.isArray(v)) { obj.files = v; break; }
      if (typeof v === 'string') {
        const parsed = tryParseJsonArray(v);
        if (parsed) { obj.files = parsed; break; }
      }
    }
    if (!Array.isArray(obj.files) && typeof obj.path === 'string' && typeof obj.content === 'string') {
      obj.files = [{ path: obj.path, content: obj.content }];
    }
  }

  // 3. Still missing `files`: recover leaked `<parameter name="files">[...]` or JSON array inside `notes`.
  if (!Array.isArray(obj.files) && typeof obj.notes === 'string') {
    const notes = obj.notes;
    const markers = [
      /<parameter\s+name=["']files["']\s*>\s*/i,
      /<\/notes>\s*(?:<parameter[^>]*>\s*)?/i,
      /"files"\s*:\s*/,
    ];
    for (const re of markers) {
      const m = re.exec(notes);
      if (!m) continue;
      const tail = notes.slice(m.index + m[0].length);
      const arrStart = tail.indexOf('[');
      if (arrStart < 0) continue;
      const parsed = tryParseJsonArray(tail.slice(arrStart));
      if (parsed && parsed.length > 0) {
        obj.files = parsed;
        obj.notes = notes.slice(0, m.index).trim();
        break;
      }
    }
  }

  // 4. Normalize each file entry's keys and strip accidental `src/game/` prefix.
  if (Array.isArray(obj.files)) {
    obj.files = obj.files.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
      const f = { ...(item as Record<string, unknown>) };
      if (typeof f.path !== 'string') {
        for (const k of ['file', 'filePath', 'filepath', 'filename', 'name']) {
          if (typeof f[k] === 'string') { f.path = f[k]; break; }
        }
      }
      if (typeof f.content !== 'string') {
        for (const k of ['code', 'text', 'source', 'contents', 'body']) {
          if (typeof f[k] === 'string') { f.content = f[k]; break; }
        }
      }
      if (typeof f.path === 'string' && f.path.startsWith('src/game/')) {
        f.path = f.path.slice('src/game/'.length);
      }
      return f;
    });
  }

  return obj;
}

export function writeFilesRepairHint(issues: string, raw: unknown): string | null {
  if (!/\bfiles\b/.test(issues)) return null;
  const hasNotesOnly = raw && typeof raw === 'object' && !Array.isArray(raw) && !('files' in (raw as Record<string, unknown>));
  return hasNotesOnly
    ? 'CRITICAL: Your write_files call omitted the required top-level `files` array (do NOT put `<parameter name="files">` or file JSON inside `notes`). Keep `notes` to 3–5 short plain-text lines with no XML tags or code, and pass `files` as a top-level JSON array of `{ "path": "...", "content": "..." }` objects.'
    : 'Pass `files` as a non-empty top-level JSON array of `{ "path": "...", "content": "..." }` objects (paths relative to src/game/).';
}
