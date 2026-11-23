/**
 * The reference games (examples/<name>), used as few-shot context. The code calls copy a reference's conventions
 * (and its art style), so every reference meets the art bar in rules §8b.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { PlanConfig, STYLES } from './schemas';

type Style = (typeof STYLES)[number];
type Scheme = PlanConfig['controls']['scheme'];

interface Reference { name: string; when: string }

/** References per style; with several, the first whose `match` accepts the plan's control scheme wins. */
export const STYLE_EXAMPLES: Record<Style, Array<Reference & { match?: (scheme: Scheme) => boolean }>> = {
  action: [{ name: 'platformer', when: 'action games' }],
  physics: [
    { name: 'bike-trials', when: 'physics games steered with keys or the d-pad (vehicles, characters): Matter bodies joined by constraints, terrain from a curve, a following camera', match: (s) => s.startsWith('dpad') },
    { name: 'physics-stack', when: 'physics games played with the pointer (throw, drag, stack, knock over)' },
  ],
  grid: [{ name: 'grid-puzzle', when: 'grid games' }],
  pointer: [{ name: 'card-golf', when: 'pointer games' }],
  story: [{ name: 'story-short', when: 'story games' }],
};

/** The reference for a planned game: by style, then by control scheme. */
export function exampleFor(style: Style, scheme?: Scheme): string {
  const refs = STYLE_EXAMPLES[style];
  return (scheme ? refs.find((r) => r.match?.(scheme)) : undefined)?.name ?? refs[refs.length - 1].name;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}

/** For the plan call: each reference of the style — its game.config.ts and file list (no code). */
export function exampleSummary(repoRoot: string, style: Style): string {
  return STYLE_EXAMPLES[style].map(({ name, when }) => {
    const dir = join(repoRoot, 'examples', name);
    const files = walk(dir).filter((f) => !f.endsWith('game.config.ts'))
      .map((f) => `- ${relative(dir, f)} (${statSync(f).size} bytes)`).join('\n');
    return `examples/${name} (the reference for ${when}) — game.config.ts:\n\`\`\`ts\n${readFileSync(join(dir, 'game.config.ts'), 'utf8')}\`\`\`\n\nEditable files (paths relative to src/game/):\n${files}`;
  }).join('\n\n');
}

/** For the code calls: every editable file of the reference for this style and control scheme, in full. */
export function exampleFiles(repoRoot: string, style: Style, scheme?: Scheme): string {
  const name = exampleFor(style, scheme);
  const dir = join(repoRoot, 'examples', name);
  const parts = walk(dir).map((f) => `### src/game/${relative(dir, f)}\n\`\`\`ts\n${readFileSync(f, 'utf8')}\`\`\``);
  return `# Reference game (style ${style}): examples/${name}\n\nIts game.config.ts is shown as src/game/game.config.ts.\n\n${parts.join('\n\n').replaceAll('### src/game/game.config.ts', '### src/game/game.config.ts (generated from the plan in your game)')}`;
}
