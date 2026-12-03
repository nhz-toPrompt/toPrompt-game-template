/**
 * tsx scripts/load-solutions.ts <path/to/data/solutions.ts> <levels>
 * Imports a game's solutions file in Node.js (as the replay does) and validates what it exports.
 * Prints one JSON line: { ok, error?, problems[], counts{level: steps}, hasLevel1, demo, lose }. Used by check:game R14 (in a child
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
  if ('steer' in o) {
    const st = o.steer as Record<string, unknown> | null;
    if (!st || typeof st !== 'object') return '`{ at, steer }` needs a steer config object';
    if (st.mode !== 'win' && st.mode !== 'lose') return '`steer.mode` must be "win" or "lose"';
    if (!Array.isArray(st.grid) || !st.grid.length || !st.grid.every((r) => typeof r === 'string')) return '`steer.grid` must be a non-empty string[]';
    if (!num(st.tileSize) || (st.tileSize as number) <= 0) return '`steer.tileSize` must be positive';
    if (!num(st.speed) || (st.speed as number) <= 0) return '`steer.speed` must be positive';
    return null;
  }
  return 'is not an action, pointer, choice or steer step';
}

/** Problems of one step list (shape, released presses); `label` prefixes the messages. */
function listProblems(label: string, steps: unknown, allowEmpty: boolean): string[] {
  if (!Array.isArray(steps)) return [`${label}: steps must be an array of SolutionStep`];
  if (!steps.length && !allowEmpty) return [`${label}: the step list is empty`];
  const out: string[] = [];
  const bad = steps.map((st, i) => [i, stepProblem(st)] as const).filter(([, pr]) => pr);
  if (bad.length) out.push(`${label}: step ${bad[0][0]} ${bad[0][1]}${bad.length > 1 ? ` (+${bad.length - 1} more bad steps)` : ''}`);
  const held = new Map<string, number>();
  for (const st of steps as Array<Record<string, unknown>>) if (typeof st?.action === 'string') held.set(st.action, (held.get(st.action) ?? 0) + (st.down ? 1 : -1));
  const stuck = [...held].filter(([, n]) => n > 0).map(([a]) => a);
  if (stuck.length) out.push(`${label}: ${stuck.join(', ')} pressed but never released`);
  return out;
}

interface Out {
  ok: boolean;
  error?: string;
  problems: string[];
  counts: Record<string, number>;
  /** solutions[1] is a step list (a winnable single level). */
  hasLevel1: boolean;
  demo: { present: boolean; stat?: string; min?: number };
  /** present: exported; isNull: `lose = null` (declared not losable). */
  lose: { present: boolean; isNull: boolean };
  alternatesCount: number;
}

async function main() {
  const [file, levelsArg] = process.argv.slice(2);
  const levels = Number(levelsArg); // levels that must have a solution (0 for single-level games)
  const out: Out = { ok: false, problems: [], counts: {}, hasLevel1: false, demo: { present: false }, lose: { present: false, isNull: false }, alternatesCount: 0 };
  let mod: Record<string, unknown>;
  try {
    mod = await import(pathToFileURL(file).href);
  } catch (e) {
    out.error = `importing data/solutions.ts in Node.js threw: ${(e as Error).message.split('\n')[0].slice(0, 400)}`;
    console.log(JSON.stringify(out));
    return;
  }
  const sol = (mod.solutions ?? {}) as Record<string, unknown>;
  if (typeof sol !== 'object' || sol === null) out.problems.push('`solutions` must be an object: Record<number, SolutionStep[]>');
  if (levels > 0 && mod.solutions === undefined) out.problems.push('data/solutions.ts must export `solutions: Record<number, SolutionStep[]>`');
  // Every required level, and every level that is present.
  const keys = new Set<number>([...Array.from({ length: levels }, (_, i) => i + 1), ...Object.keys(sol).map(Number).filter((k) => Number.isInteger(k) && k > 0)]);
  for (const l of [...keys].sort((a, b) => a - b)) {
    const steps = sol[l];
    if (!Array.isArray(steps)) { out.problems.push(`level ${l}: no solution (solutions[${l}] is ${steps === undefined ? 'missing' : typeof steps})`); continue; }
    out.counts[l] = steps.length;
    out.problems.push(...listProblems(`level ${l}`, steps, false));
  }
  out.hasLevel1 = Array.isArray(sol[1]);

  if (mod.demo !== undefined && mod.demo !== null) {
    const d = mod.demo as Record<string, unknown>;
    out.demo = { present: true, stat: typeof d.stat === 'string' ? d.stat : undefined, min: typeof d.min === 'number' ? d.min : undefined };
    if (typeof d.stat !== 'string' || !d.stat) out.problems.push('demo.stat must be the key of a numeric HUD stat (usually "score")');
    if (typeof d.min !== 'number' || !Number.isFinite(d.min) || d.min < 2) {
      out.problems.push('demo.min must be a number ≥ 2 (demo.min <= 1 is trivial and disallowed; target a score reached through active gameplay past the opening runway)');
    }
    const demoProblems = listProblems('demo', d.steps, false);
    out.problems.push(...demoProblems);
    if (!demoProblems.length && Array.isArray(d.steps)) {
      const hasSteer = d.steps.some((st) => st && typeof st === 'object' && 'steer' in st);
      const meaningfulInputs = d.steps.filter((st) => {
        if (!st || typeof st !== 'object') return false;
        const rec = st as Record<string, unknown>;
        return ('action' in rec && rec.action !== 'pause') || 'pointer' in rec || 'choice' in rec;
      }).length;
      const lastAt = d.steps.reduce((m: number, st: Record<string, unknown>) => Math.max(m, Number(st?.at ?? 0)), 0);
      if (!hasSteer && meaningfulInputs < 2) out.problems.push('demo: must exercise core gameplay inputs (at least 2 movement/action/pointer events, not passive zero-input survival)');
      if (!hasSteer && lastAt < 4000) out.problems.push(`demo: steps end at ${lastAt} ms — endless demo must actively play past the opening runway (last step at ≥ 4000 ms, and playtest enforces ≥ 4500 ms survival)`);
    }
  }
  if ('lose' in mod) {
    out.lose = { present: true, isNull: mod.lose === null };
    if (mod.lose !== null) {
      const l = mod.lose as Record<string, unknown>;
      out.problems.push(...listProblems('lose', l?.steps, true));
      if (l?.withinMs !== undefined && (typeof l.withinMs !== 'number' || l.withinMs < 1000 || l.withinMs > 90_000)) out.problems.push('lose.withinMs must be between 1000 and 90000 ms');
    }
  }
  if (mod.alternates !== undefined) {
    if (!Array.isArray(mod.alternates)) out.problems.push('alternates must be an array of AlternateSpec');
    else {
      out.alternatesCount = mod.alternates.length;
      mod.alternates.forEach((alt, idx) => {
        const a = alt as Record<string, unknown> | null;
        if (!a || typeof a !== 'object') { out.problems.push(`alternates[${idx}] must be an object`); return; }
        const label = typeof a.label === 'string' && a.label ? a.label : `alternate ${idx + 1}`;
        out.problems.push(...listProblems(label, a.steps, false));
        if (a.expect !== undefined && a.expect !== 'won' && a.expect !== 'lost' && a.expect !== 'any') out.problems.push(`${label}: expect must be 'won', 'lost', or 'any'`);
      });
    }
  }
  if (mod.replaySeed !== undefined && typeof mod.replaySeed !== 'string') out.problems.push('replaySeed must be a string');
  out.ok = out.problems.length === 0;
  console.log(JSON.stringify(out));
}

void main();
