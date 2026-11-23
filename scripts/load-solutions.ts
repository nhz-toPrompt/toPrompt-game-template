/**
 * tsx scripts/load-solutions.ts <path/to/data/solutions.ts> <levels>
 * Imports a game's solutions file in Node.js (as the replay does) and validates what it exports.
 * Prints one JSON line: { ok, error?, problems[], counts{level: steps} }. Used by check:game R14 (in a child
 * process with a timeout, so a runaway search cannot hang the checker).
 */
import { pathToFileURL } from 'node:url';

const ACTIONS = new Set(['left', 'right', 'up', 'down', 'action1', 'action2', 'pause']);
const KINDS = new Set(['down', 'move', 'up']);
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

function stepProblem(s: unknown): string | null {
  if (!s || typeof s !== 'object') return 'is not an object';
  const o = s as Record<string, unknown>;
  if (!num(o.at) || (o.at as number) < 0) return '`at` must be a number ≥ 0 (ms of game time)';
  if ('action' in o) return ACTIONS.has(o.action as string) && typeof o.down === 'boolean' ? null : '`{ at, action, down }` needs a known action and down: true/false';
  if ('pointer' in o) {
    const p = o.pointer as Record<string, unknown> | null;
    return p && num(p.x) && num(p.y) && KINDS.has(p.kind as string) ? null : '`{ at, pointer: { x, y, kind } }` needs numbers x, y and kind down/move/up';
  }
  if ('choice' in o) return typeof o.choice === 'string' ? null : '`{ at, choice }` needs a string choice';
  return 'is not an action, pointer or choice step';
}

async function main() {
  const [file, levelsArg] = process.argv.slice(2);
  const levels = Number(levelsArg);
  const out: { ok: boolean; error?: string; problems: string[]; counts: Record<string, number> } = { ok: false, problems: [], counts: {} };
  let mod: Record<string, unknown>;
  try {
    mod = await import(pathToFileURL(file).href);
  } catch (e) {
    out.error = `importing data/solutions.ts in Node.js threw: ${(e as Error).message.split('\n')[0].slice(0, 400)}`;
    console.log(JSON.stringify(out));
    return;
  }
  const sol = mod.solutions as Record<string, unknown> | undefined;
  if (!sol || typeof sol !== 'object') {
    out.error = 'data/solutions.ts must export `solutions: Record<number, SolutionStep[]>`';
    console.log(JSON.stringify(out));
    return;
  }
  for (let l = 1; l <= levels; l++) {
    const steps = sol[l];
    if (!Array.isArray(steps)) { out.problems.push(`level ${l}: no solution (solutions[${l}] is ${steps === undefined ? 'missing' : typeof steps})`); continue; }
    out.counts[l] = steps.length;
    if (!steps.length) { out.problems.push(`level ${l}: the solution is empty`); continue; }
    const bad = steps.map((s, i) => [i, stepProblem(s)] as const).filter(([, p]) => p);
    if (bad.length) out.problems.push(`level ${l}: step ${bad[0][0]} ${bad[0][1]}${bad.length > 1 ? ` (+${bad.length - 1} more bad steps)` : ''}`);
    const held = new Map<string, number>();
    for (const s of steps as Array<Record<string, unknown>>) if (typeof s?.action === 'string') held.set(s.action, (held.get(s.action) ?? 0) + (s.down ? 1 : -1));
    const stuck = [...held].filter(([, n]) => n > 0).map(([a]) => a);
    if (stuck.length) out.problems.push(`level ${l}: ${stuck.join(', ')} pressed but never released`);
  }
  if (mod.replaySeed !== undefined && typeof mod.replaySeed !== 'string') out.problems.push('replaySeed must be a string');
  out.ok = out.problems.length === 0;
  console.log(JSON.stringify(out));
}

void main();
