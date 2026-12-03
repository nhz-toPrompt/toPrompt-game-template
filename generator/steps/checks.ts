/**
 * ⑤ Checks (no AI): restore locked files, then tsc --noEmit and check:game --json inside the run app.
 * LangGraph port: deterministic node `game_checks` (the same commands run in the sandbox or a worker);
 * locked-file restore = the pipeline restoring files from foundation.lock.json after generation.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { RunContext } from '../context';
import { exec } from '../proc';
import type { CheckError } from '../schemas';

export interface ChecksOutput {
  ok: boolean;
  errors: CheckError[];
  warnings: CheckError[];
  restored: string[];
  ms: number;
}

export function restoreLockedFiles(repoRoot: string, appDir: string): string[] {
  const lock = JSON.parse(readFileSync(join(repoRoot, 'foundation.lock.json'), 'utf8')) as { files: Record<string, string> };
  const restored: string[] = [];
  for (const [file, hash] of Object.entries(lock.files)) {
    const target = join(appDir, file);
    const current = existsSync(target) ? createHash('sha256').update(readFileSync(target)).digest('hex') : null;
    if (current === hash) continue;
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(repoRoot, file), target);
    restored.push(file);
  }
  return restored;
}

/** `src/game/x.ts(12,5): error TS2304: Cannot find name 'foo'.` (preserving indented detail lines). */
export function parseTsc(out: string): CheckError[] {
  const errs: CheckError[] = [];
  const re = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.+)$/;
  for (const rawLine of out.split(/\r?\n/)) {
    const m = re.exec(rawLine);
    if (m) {
      errs.push({ file: m[1].trim(), line: Number(m[2]), rule: m[4], message: m[5].trim() });
    } else if (errs.length > 0 && /^\s+\S/.test(rawLine)) {
      const prev = errs[errs.length - 1];
      if (prev.message.length < 500) prev.message += ' ' + rawLine.trim();
    }
  }
  return errs;
}

export async function step(_input: Record<string, never>, ctx: RunContext): Promise<ChecksOutput> {
  ctx.emit('nodeProgress', { step: 'checks', status: 'start' });
  const t0 = Date.now();
  const restored = restoreLockedFiles(ctx.repoRoot, ctx.appDir);
  if (restored.length) ctx.emit('nodeProgress', { step: 'checks', status: 'restored-locked', files: restored });

  const [tsc, cg] = await Promise.all([
    exec('pnpm', ['exec', 'tsc', '--noEmit', '--pretty', 'false'], ctx.appDir, undefined, ctx.options.signal),
    exec('pnpm', ['-s', 'check:game', '--json', '--no-typecheck'], ctx.appDir, undefined, ctx.options.signal),
  ]);
  const errors: CheckError[] = parseTsc(tsc.stdout + tsc.stderr);
  const warnings: CheckError[] = [];
  if (tsc.code !== 0 && errors.length === 0) errors.push({ file: '(tsc)', line: 0, rule: 'TSC', message: (tsc.stdout + tsc.stderr).trim().slice(0, 1500) || 'tsc failed' });
  try {
    const line = cg.stdout.trim().split('\n').filter((l) => l.startsWith('{')).pop() ?? '';
    const j = JSON.parse(line) as { issues: Array<{ file: string; line: number; rule: string; level: 'error' | 'warn'; msg: string }> };
    for (const i of j.issues) (i.level === 'error' ? errors : warnings).push({ file: i.file, line: i.line, rule: i.rule, message: i.msg });
  } catch {
    errors.push({ file: '(check:game)', line: 0, rule: 'CHECK', message: (cg.stderr || cg.stdout).trim().slice(0, 1500) || 'check:game produced no JSON' });
  }
  const ok = errors.length === 0;
  ctx.emit('nodeProgress', { step: 'checks', status: 'done', ok, errors: errors.length, warnings: warnings.length });
  return { ok, errors, warnings, restored, ms: Date.now() - t0 };
}
