/** Start/stop `next dev` on a free port for scripts (smoke, test:camera). */
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); });
    s.on('error', rej);
  });
}

export async function startDev(warmPaths: string[] = ['/']): Promise<{ url: string; proc: ChildProcess }> {
  const port = await freePort();
  const proc = spawn('pnpm', ['exec', 'next', 'dev', '--port', String(port)], { cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  proc.stdout?.on('data', (d) => { log += d; });
  proc.stderr?.on('data', (d) => { log += d; });
  const url = `http://localhost:${port}`;
  const t0 = Date.now();
  while (Date.now() - t0 < 120_000) {
    if (proc.exitCode !== null) throw new Error(`next dev exited:\n${log}`);
    try {
      const r = await fetch(url + warmPaths[0]);
      if (r.ok || r.status === 404) {
        for (const p of warmPaths.slice(1)) await fetch(url + p).catch(() => {});
        return { url, proc };
      }
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`next dev did not start in time:\n${log}`);
}

export function stopDev(proc: ChildProcess) {
  try { if (proc.pid) process.kill(-proc.pid, 'SIGTERM'); } catch { /* already gone */ }
}
