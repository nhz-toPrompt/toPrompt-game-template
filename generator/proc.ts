/** Subprocess helpers for the no-AI steps (install, tsc, check:game, dev server, smoke, replay). */
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';

export interface ExecResult { code: number; stdout: string; stderr: string; ms: number }

/**
 * Children run in their own process group and are always killed as a whole tree (pnpm → tsx → node → browser).
 * Killing only the pnpm wrapper once left an orphaned replay holding the output pipe: 'close' never came and the
 * run waited forever. Every live group is also killed when the generator itself exits.
 */
const liveGroups = new Set<number>();
function killGroup(pid: number | undefined, sig: NodeJS.Signals): void {
  if (!pid) return;
  try { process.kill(-pid, sig); } catch { /* already gone */ }
}
/** Kill every live child process group started by exec() or startDevServer(). */
export function killAllGroups(sig: NodeJS.Signals = 'SIGKILL'): void {
  for (const pid of [...liveGroups]) {
    killGroup(pid, sig);
    if (sig === 'SIGKILL') liveGroups.delete(pid);
  }
}
let exitHooked = false;
function hookExit(): void {
  if (exitHooked) return;
  exitHooked = true;
  process.on('exit', () => killAllGroups('SIGKILL'));
}

/** Run a command; never throws on a non-zero exit. The API key is stripped from child environments.
 *  On timeout or abort the whole process tree is killed; the promise settles even if a stray grandchild
 *  kept the pipes open (2 s after the child exits). */
export function exec(cmd: string, args: string[], cwd: string, timeoutMs = 10 * 60 * 1000, signal?: AbortSignal): Promise<ExecResult> {
  hookExit();
  return new Promise((resolve) => {
    const t0 = Date.now();
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY;
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    if (child.pid) liveGroups.add(child.pid);
    let stdout = '';
    let stderr = '';
    let settled = false;
    let killedFor = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const done = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (child.pid) { killGroup(child.pid, 'SIGKILL'); liveGroups.delete(child.pid); } // reap anything left
      if (killedFor) stderr += `\n[generator] ${cmd} ${args.join(' ')} was killed: ${killedFor}`;
      resolve({ code: code ?? 1, stdout, stderr, ms: Date.now() - t0 });
    };
    const timer = setTimeout(() => { killedFor = `time limit ${Math.round(timeoutMs / 1000)} s`; killGroup(child.pid, 'SIGKILL'); }, timeoutMs);
    const onAbort = () => { killedFor = 'stopped on request'; killGroup(child.pid, 'SIGTERM'); setTimeout(() => killGroup(child.pid, 'SIGKILL'), 2000); };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('close', (code) => done(code));
    child.on('exit', (code) => { setTimeout(() => done(code), 2000); }); // pipes held by a stray grandchild
    child.on('error', (e) => { stderr += String(e); done(1); });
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
  hookExit();
  if (proc.pid) liveGroups.add(proc.pid);
  const stop = () => {
    killGroup(proc.pid, 'SIGTERM');
    setTimeout(() => { killGroup(proc.pid, 'SIGKILL'); if (proc.pid) liveGroups.delete(proc.pid); }, 3000).unref();
  };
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
