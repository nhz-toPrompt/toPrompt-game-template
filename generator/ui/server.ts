/**
 * pnpm gen:ui — a local page for the generator (http://127.0.0.1:4600): start runs, answer triage questions,
 * follow every step live (the same events the CLI prints, plus check errors, playtest results and screenshots),
 * browse past runs (rebuilt from runs/<id>/events.jsonl) and play a generated game in the page.
 *
 * Local only: binds 127.0.0.1, serves files from runs/<id>/ only, never sends the API key anywhere
 * (child processes get an environment without it, see proc.ts).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { loadGeneratorEnv } from '../env';
import { modelId, requireLlmEnv } from '../llm';
import { exec, startDevServer, type DevServer } from '../proc';
import { REPO_ROOT, runOne } from '../run';
import type { TriageResult } from '../schemas';

const PORT = Number(process.env.GEN_UI_PORT ?? 4600);
const RUNS = join(REPO_ROOT, 'runs');
const PAGE = join(__dirname, 'index.html');
const PER_RUN_CAP = 8;
const ID_RE = /^[\w.-]+$/;

interface LiveEvent { t: number; e: string; [k: string]: unknown }
interface LiveRun {
  id: string;
  t0: number;
  events: LiveEvent[];
  clients: Set<ServerResponse>;
  done: boolean;
  answer?: (a: Record<string, string>) => void;
  stop: AbortController;
}

const live = new Map<string, LiveRun>();
const previews = new Map<string, DevServer>();
const previewStarting = new Map<string, Promise<DevServer>>();

function send(res: ServerResponse, code: number, body: unknown, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : (body as string | Buffer));
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((ok, fail) => {
    let s = '';
    req.on('data', (d) => { s += d; if (s.length > 1_000_000) req.destroy(); });
    req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { fail(e); } });
    req.on('error', fail);
  });
}

function push(run: LiveRun, ev: LiveEvent) {
  run.events.push(ev);
  const line = `data: ${JSON.stringify(ev)}\n\n`;
  for (const c of run.clients) c.write(line);
}

function runDir(id: string): string | null {
  if (!ID_RE.test(id)) return null;
  const d = join(RUNS, id);
  return existsSync(d) && statSync(d).isDirectory() ? d : null;
}

function readJson(file: string): unknown {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

/** Past and live runs, newest first. */
function listRuns() {
  if (!existsSync(RUNS)) return [];
  return readdirSync(RUNS)
    .filter((n) => ID_RE.test(n) && existsSync(join(RUNS, n, 'events.jsonl')))
    .map((id) => {
      const r = readJson(join(RUNS, id, 'report.json')) as Record<string, unknown> | null;
      const plan = readJson(join(RUNS, id, 'plan.json')) as { config?: { title?: string; style?: string } } | null;
      const lr = live.get(id);
      const cost = r?.cost as { totalUsd?: number } | undefined;
      const times = r?.times as { total?: number } | undefined;
      return {
        id,
        status: lr && !lr.done ? 'running' : (r?.status as string) ?? 'unknown',
        failedStep: r?.failedStep ?? null,
        title: plan?.config?.title ?? null,
        style: plan?.config?.style ?? (r?.triage as { style?: string } | undefined)?.style ?? null,
        prompt: typeof r?.prompt === 'string' ? (r.prompt as string).slice(0, 200) : null,
        costUsd: cost?.totalUsd ?? null,
        totalMs: times?.total ?? null,
        startedAt: (r?.startedAt as string) ?? statSync(join(RUNS, id)).mtime.toISOString(),
        testId: r?.testId ?? null,
        hasApp: existsSync(join(RUNS, id, 'app', 'package.json')),
        preview: previews.get(id)?.url ?? null,
      };
    })
    .sort((a, b) => (a.id < b.id ? 1 : -1));
}

function startRun(body: Record<string, unknown>): Promise<string> {
  const prompt = String(body.prompt ?? '').trim();
  if (!prompt) return Promise.reject(new Error('prompt is empty'));
  return new Promise((ok, fail) => {
    let run: LiveRun | null = null;
    const pending: LiveEvent[] = [];
    const stop = new AbortController();
    runOne(
      {
        prompt,
        force: body.force === true,
        onStart: (id) => {
          run = { id, t0: Date.now(), events: [], clients: new Set(), done: false, stop };
          live.set(id, run);
          for (const e of pending) push(run, e);
          ok(id);
        },
        // Triage questions become a form in the page; unanswered after 15 min → the defaults.
        ask: (t: TriageResult) => new Promise((answer) => {
          const r = run!;
          const timer = setTimeout(() => { r.answer = undefined; answer({}); }, 15 * 60 * 1000);
          r.answer = (a) => { clearTimeout(timer); r.answer = undefined; answer(a); };
          push(r, { t: Date.now() - r.t0, e: 'questions', questions: t.questions });
        }),
      },
      { playtest: body.playtest !== false, looks: body.looks !== false, screens: body.screens !== false, keep: body.keep !== false, interactive: true, costCap: PER_RUN_CAP, signal: stop.signal },
      (e, p) => {
        const ev = { t: run ? Date.now() - run.t0 : 0, e, ...p };
        if (run) push(run, ev); else pending.push(ev);
      },
    ).then((report) => {
      const r = run as LiveRun | null;
      if (!r) return;
      r.done = true;
      push(r, { t: Date.now() - r.t0, e: 'end', status: report.status });
      for (const c of r.clients) c.end();
      r.clients.clear();
    }).catch((err: Error) => {
      const r = run as LiveRun | null;
      if (!r) { fail(err); return; }
      r.done = true;
      push(r, { t: Date.now() - r.t0, e: 'end', status: 'error', error: err.message });
      for (const c of r.clients) c.end();
    });
  });
}

/** SSE: buffered + live events of a running run, or the saved events.jsonl of a finished one. */
function streamEvents(id: string, req: IncomingMessage, res: ServerResponse) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  const lr = live.get(id);
  if (lr && !lr.done) {
    for (const ev of lr.events) res.write(`data: ${JSON.stringify(ev)}\n\n`);
    lr.clients.add(res);
    req.on('close', () => lr.clients.delete(res));
    return;
  }
  const file = join(RUNS, id, 'events.jsonl');
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
  for (const l of lines) res.write(`data: ${l}\n\n`);
  const r = readJson(join(RUNS, id, 'report.json')) as { status?: string } | null;
  res.write(`data: ${JSON.stringify({ t: -1, e: 'end', status: r?.status ?? 'unknown', saved: true })}\n\n`);
  res.end();
}

const TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.json': 'application/json', '.md': 'text/plain; charset=utf-8', '.ts': 'text/plain; charset=utf-8', '.jsonl': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };

function serveRunFile(id: string, rel: string, res: ServerResponse) {
  const dir = runDir(id);
  if (!dir) return send(res, 404, { error: 'no such run' });
  const abs = resolve(dir, rel);
  if (!abs.startsWith(dir + sep) || !existsSync(abs) || !statSync(abs).isFile()) return send(res, 404, { error: 'no such file' });
  send(res, 200, readFileSync(abs), TYPES[extname(abs)] ?? 'text/plain; charset=utf-8');
}

/** The AI calls of a run with what they cost (for the "AI calls" list). */
function listCalls(id: string) {
  const dir = runDir(id);
  if (!dir || !existsSync(join(dir, 'calls'))) return [];
  return readdirSync(join(dir, 'calls')).filter((f) => f.endsWith('.json')).sort().map((f) => {
    const j = readJson(join(dir, 'calls', f)) as { role?: string; attempt?: number; ms?: number; usd?: number; problem?: string | null; error?: string; response?: { usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number } } } | null;
    const u = j?.response?.usage;
    return { file: f, role: j?.role ?? null, attempt: j?.attempt ?? 0, ms: j?.ms ?? null, usd: typeof j?.usd === 'number' ? j.usd : null, problem: j?.problem ?? j?.error ?? null, input: u?.input_tokens ?? null, output: u?.output_tokens ?? null, cacheRead: u?.cache_read_input_tokens ?? null };
  });
}

/** Start (or reuse) the dev server of a run's app so the game can be played in the page. */
async function startPreview(id: string): Promise<string> {
  const dir = runDir(id);
  if (!dir) throw new Error('no such run');
  const lr = live.get(id);
  if (lr && !lr.done) throw new Error('this run is still generating; its playtest uses the app folder — play it when it has finished');
  const existing = previews.get(id);
  if (existing && existing.proc.exitCode === null) return existing.url;
  const appDir = join(dir, 'app');
  if (!existsSync(join(appDir, 'package.json'))) throw new Error('this run has no app folder');
  let starting = previewStarting.get(id);
  if (!starting) {
    starting = (async () => {
      if (!existsSync(join(appDir, 'node_modules'))) {
        const inst = await exec('pnpm', ['install', '--offline', '--frozen-lockfile', '--reporter=silent'], appDir);
        if (inst.code !== 0) throw new Error(`pnpm install failed: ${(inst.stderr || inst.stdout).slice(-500)}`);
      }
      return startDevServer(appDir);
    })();
    previewStarting.set(id, starting);
  }
  try {
    const dev = await starting;
    previews.set(id, dev);
    return dev.url;
  } finally {
    previewStarting.delete(id);
  }
}

function stopPreview(id: string) {
  previews.get(id)?.stop();
  previews.delete(id);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
    const parts = url.pathname.split('/').filter(Boolean);
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) return send(res, 200, readFileSync(PAGE, 'utf8'), 'text/html; charset=utf-8');
    if (parts[0] !== 'api') return send(res, 404, { error: 'not found' });

    if (parts[1] === 'info' && req.method === 'GET') {
      return send(res, 200, { models: { sonnet: modelId('sonnet'), haiku: modelId('haiku') }, costCap: PER_RUN_CAP, repo: REPO_ROOT });
    }
    if (parts[1] === 'runs' && parts.length === 2) {
      if (req.method === 'GET') return send(res, 200, listRuns());
      if (req.method === 'POST') {
        const id = await startRun(await readBody(req));
        return send(res, 200, { id });
      }
    }
    const id = parts[2];
    if (parts[1] === 'runs' && id && ID_RE.test(id)) {
      const what = parts[3];
      if (what === 'events' && req.method === 'GET') return streamEvents(id, req, res);
      if (what === 'answers' && req.method === 'POST') {
        const lr = live.get(id);
        if (!lr?.answer) return send(res, 409, { error: 'no questions are waiting' });
        const body = await readBody(req);
        lr.answer((body.answers ?? {}) as Record<string, string>);
        return send(res, 200, { ok: true });
      }
      if (what === 'stop' && req.method === 'POST') {
        const lr = live.get(id);
        if (!lr || lr.done) return send(res, 409, { error: 'this run is not running' });
        lr.stop.abort();
        lr.answer?.({}); // a run waiting on triage questions stops right away
        push(lr, { t: Date.now() - lr.t0, e: 'nodeProgress', step: 'run', status: 'stopping' });
        return send(res, 200, { ok: true });
      }
      if (what === 'report' && req.method === 'GET') return send(res, 200, readJson(join(RUNS, id, 'report.json')));
      if (what === 'plan' && req.method === 'GET') return send(res, 200, readJson(join(RUNS, id, 'plan.json')));
      if (what === 'calls' && req.method === 'GET') return send(res, 200, listCalls(id));
      if (what === 'file' && req.method === 'GET') return serveRunFile(id, url.searchParams.get('path') ?? '', res);
      if (what === 'preview' && req.method === 'POST') {
        try { return send(res, 200, { url: await startPreview(id) }); } catch (e) { return send(res, 409, { error: (e as Error).message }); }
      }
      if (what === 'preview' && req.method === 'DELETE') { stopPreview(id); return send(res, 200, { ok: true }); }
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 500, { error: (e as Error).message });
  }
});

function shutdown() {
  for (const lr of live.values()) if (!lr.done) lr.stop.abort();
  for (const id of [...previews.keys()]) stopPreview(id);
  process.exit(0);
}

loadGeneratorEnv(REPO_ROOT);
requireLlmEnv();
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Game generator UI → http://127.0.0.1:${PORT}  (Ctrl+C stops it and any game previews)`);
});
