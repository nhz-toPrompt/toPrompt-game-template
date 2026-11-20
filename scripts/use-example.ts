/**
 * pnpm game:use <name>
 * Copies examples/<name> into src/game/, replacing the editable folders and game.config.ts.
 * Never touches src/game/core/.
 */
import { cpSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const EDITABLE_DIRS = ['scenes', 'entities', 'data', 'art'] as const;
export const EDITABLE_FILES = ['game.config.ts'] as const;

const root = resolve(__dirname, '..');
const examplesDir = join(root, 'examples');
const gameDir = join(root, 'src', 'game');

function listExamples(): string[] {
  return readdirSync(examplesDir).filter((d) => statSync(join(examplesDir, d)).isDirectory()).sort();
}

function main() {
  const name = process.argv[2];
  const available = listExamples();
  if (!name || !available.includes(name)) {
    console.error(`Usage: pnpm game:use <${available.join('|')}>`);
    process.exit(1);
  }
  const src = join(examplesDir, name);
  if (!existsSync(join(src, 'game.config.ts')) || !existsSync(join(src, 'scenes', 'index.ts'))) {
    console.error(`examples/${name} must contain game.config.ts and scenes/index.ts`);
    process.exit(1);
  }
  for (const d of EDITABLE_DIRS) {
    rmSync(join(gameDir, d), { recursive: true, force: true });
    if (existsSync(join(src, d))) cpSync(join(src, d), join(gameDir, d), { recursive: true });
  }
  for (const f of EDITABLE_FILES) cpSync(join(src, f), join(gameDir, f));
  console.log(`✓ src/game now runs examples/${name}`);
}

main();
