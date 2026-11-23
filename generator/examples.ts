/** The reference game of each style (examples/<name>), used as few-shot context. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { STYLES } from './schemas';

export const STYLE_EXAMPLE: Record<(typeof STYLES)[number], string> = {
  action: 'platformer',
  physics: 'physics-stack',
  grid: 'grid-puzzle',
  pointer: 'card-golf',
  story: 'story-short',
};

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}

/** For the plan call: the example's game.config.ts and its file list (no code). */
export function exampleSummary(repoRoot: string, style: keyof typeof STYLE_EXAMPLE): string {
  const dir = join(repoRoot, 'examples', STYLE_EXAMPLE[style]);
  const files = walk(dir).filter((f) => !f.endsWith('game.config.ts'))
    .map((f) => `- ${relative(dir, f)} (${statSync(f).size} bytes)`).join('\n');
  return `examples/${STYLE_EXAMPLE[style]}/game.config.ts:\n\`\`\`ts\n${readFileSync(join(dir, 'game.config.ts'), 'utf8')}\`\`\`\n\nEditable files (paths relative to src/game/):\n${files}`;
}

/** For the code calls: every editable file of the example, in full. */
export function exampleFiles(repoRoot: string, style: keyof typeof STYLE_EXAMPLE): string {
  const name = STYLE_EXAMPLE[style];
  const dir = join(repoRoot, 'examples', name);
  const parts = walk(dir).map((f) => `### src/game/${relative(dir, f)}\n\`\`\`ts\n${readFileSync(f, 'utf8')}\`\`\``);
  return `# Reference game (style ${style}): examples/${name}\n\nIts game.config.ts is shown as src/game/game.config.ts.\n\n${parts.join('\n\n').replaceAll('### src/game/game.config.ts', '### src/game/game.config.ts (generated from the plan in your game)')}`;
}
