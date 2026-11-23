/** Subprocess helpers for the no-AI steps (install, tsc, check:game, dev server, smoke, replay). */
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';

export interface ExecResult { code: number; stdout: string; stderr: string; ms: number }

/** Run a command; never throws on a non-zero exit. The API key is stripped from child environments. */
export function exec(cmd: string, args: string[], cwd: string, timeoutMs = 10 * 60 * 1000, signal?: AbortSignal): Promise<ExecResult> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY;
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    const onAbort = () => child.kill('SIGTERM');
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ code: code ?? 1, stdout, stderr, ms: Date.now() - t0 });
    });
  });
}

export function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); });
    s.on('error', rej);
  });
}

export interface DevServer { url: string; proc: ChildProcess; log: () => string; stop: () => void }

/** `pnpm dev:resilient --port <free>` inside an app folder; resolves once `/` answers. */
export async function startDevServer(appDir: string, signal?: AbortSignal): Promise<DevServer> {
  const port = await freePort();
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  const proc = spawn('pnpm', ['dev:resilient', '--port', String(port)], { cwd: appDir, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  proc.stdout?.on('data', (d) => { log += d; });
  proc.stderr?.on('data', (d) => { log += d; });
  const stop = () => { try { if (proc.pid) process.kill(-proc.pid, 'SIGTERM'); } catch { /* gone */ } };
  signal?.addEventListener('abort', stop, { once: true });
  const url = `http://localhost:${port}`;
  const t0 = Date.now();
  while (Date.now() - t0 < 180_000) {
    if (signal?.aborted) { stop(); throw new Error('stopped on request'); }
    if (proc.exitCode !== null) throw new Error(`dev server exited:\n${log.slice(-2000)}`);
    try {
      const r = await fetch(url);
      if (r.ok) return { url, proc, log: () => log, stop };
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  stop();
  throw new Error(`dev server did not start in 180 s:\n${log.slice(-2000)}`);
}
