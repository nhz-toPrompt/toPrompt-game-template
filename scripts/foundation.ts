/** The LOCKED foundation: files the AI must never edit. Shared by lock-foundation and check-game. */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export const ROOT = resolve(__dirname, '..');
export const LOCK_FILE = join(ROOT, 'foundation.lock.json');

/** Files and directories (recursive) that make up the foundation. */
export const LOCKED_PATHS = [
  'src/app/layout.tsx',
  'src/app/page.tsx',
  'src/app/globals.css',
  'src/app/dev-harness',
  'src/components/game',
  'src/game/core',
];

function walk(abs: string, out: string[]) {
  const st = statSync(abs);
  if (st.isDirectory()) readdirSync(abs).sort().forEach((n) => walk(join(abs, n), out));
  else out.push(abs);
}

export function lockedFiles(): string[] {
  const out: string[] = [];
  for (const p of LOCKED_PATHS) walk(join(ROOT, p), out);
  return out.map((f) => relative(ROOT, f).split('\\').join('/')).sort();
}

export function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(join(ROOT, file))).digest('hex');
}

export interface FoundationLock { version: 1; files: Record<string, string> }
