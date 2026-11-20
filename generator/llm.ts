/**
 * The one wrapper for every Anthropic call.
 * - Structured output via tool use: one tool per expected output, forced with tool_choice, validated with zod,
 *   one retry that sends the validation errors back as an is_error tool_result.
 * - Prompt caching: large fixed system blocks marked cache_control ephemeral, always in the same order.
 * - Cost: usage → pricing.ts → RunContext (cap enforced there) → costUpdate.
 * - Logging: every request/response to runs/<id>/calls/NN-<step>.json (secrets removed).
 * - Streaming for every call (long outputs); eager tool-input streaming for live progress.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import type { z } from 'zod/v4';
import type { RunContext } from './context';
import type { ModelRole } from './pricing';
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
  // SDK retries 408/409/429/5xx and connection errors with backoff; 10-minute timeout per attempt.
  client ??= new Anthropic({ maxRetries: 2, timeout: 10 * 60 * 1000 });
  return client;
}

export interface SystemPart {
  text: string;
  /** Mark as a cache breakpoint (max 4 per request). Keep cached parts first and in a fixed order. */
  cache?: boolean;
}

export interface StructuredCall<T> {
  step: string;
  role: ModelRole;
  system: SystemPart[];
  user: string;
  tool: { name: string; description: string; schema: z.ZodType<T> };
  maxTokens: number;
  /** Extra semantic validation; return an error message to send back to the model once. */
  validate?: (data: T) => string | null;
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

/** Run one structured call; returns validated tool input. */
export async function callStructured<T>(ctx: RunContext, call: StructuredCall<T>): Promise<T> {
  const model = modelId(call.role);
  const tool: Anthropic.Tool = {
    name: call.tool.name,
    description: call.tool.description,
    input_schema: toolSchema(call.tool.schema) as Anthropic.Tool.InputSchema,
    eager_input_streaming: true,
  };
  const system: Anthropic.TextBlockParam[] = call.system.map((p) => ({
    type: 'text',
    text: p.text,
    ...(p.cache ? { cache_control: { type: 'ephemeral' as const } } : {}),
  }));
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: call.user }];

  let lastError = '';
  for (let attempt = 0; attempt < 2; attempt++) {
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
    try {
      const stream = getClient().messages.stream(request);
      if (call.onProgress) stream.on('inputJson', (_delta, snapshot) => call.onProgress!(JSON.stringify(snapshot ?? '').length));
      message = await stream.finalMessage();
    } catch (err) {
      if (forced && err instanceof Anthropic.BadRequestError && /tool_choice/i.test(err.message)) {
        forcedUnsupported.add(model);
        attempt--;
        continue;
      }
      logCall(ctx, call.step, { model, attempt, request: summarizeRequest(request), error: String(err) });
      throw err;
    }
    const usd = ctx.addUsage(call.step, call.role, message.usage);
    const block = message.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === call.tool.name);

    let problem: string | null = null;
    let data: T | null = null;
    if (message.stop_reason === 'max_tokens') problem = `Your output was cut off at max_tokens (${call.maxTokens}). Call ${call.tool.name} again with a shorter, complete answer.`;
    else if (!block) problem = `You must call the ${call.tool.name} tool.`;
    else {
      const parsed = call.tool.schema.safeParse(block.input);
      if (!parsed.success) problem = `The ${call.tool.name} input failed validation:\n${formatZodIssues(parsed.error.issues)}`;
      else {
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

function summarizeRequest(r: Anthropic.MessageCreateParamsNonStreaming) {
  return { model: r.model, max_tokens: r.max_tokens, tool_choice: r.tool_choice, system: r.system, tools: r.tools, messages: r.messages };
}

function formatZodIssues(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): string {
  return issues.slice(0, 30).map((i) => `- ${i.path.map(String).join('.') || '(root)'}: ${i.message}`).join('\n');
}
