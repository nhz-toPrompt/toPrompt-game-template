/**
 * Level-solution helpers for data/solutions.ts (LOCKED). Plain TypeScript, no Phaser: solutions.ts is imported
 * in Node.js by check:game (R14) and the replay script.
 *
 * Turn-based puzzles with deterministic rules (push/slide/swap/toggle…) never work moves out by hand: keep the
 * rules in a pure class (no Phaser) and let solveBfs find the moves; keySteps turns them into replay steps.
 *
 *   const moves = solveBfs({
 *     label: 'level 1',
 *     start: new Board(LEVELS[0]),
 *     moves: ['left', 'right', 'up', 'down'] as const,
 *     next: (b, dir) => { const c = b.clone(); return c.move(dir).moved ? c : null; },
 *     isGoal: (b) => b.solved,
 *     key: (b) => b.key(),
 *   });
 *   export const solutions = { 1: keySteps(moves, { startMs: 800, gapMs: 400 }) };
 */
import type { Action, SolutionStep } from './types';

export interface BfsProblem<S, M> {
  /** Shown in errors, e.g. "level 3". */
  label?: string;
  start: S;
  /** Every move that can be tried from any state. */
  moves: readonly M[];
  /** The state after `move`, or null when the move is impossible or changes nothing. Must not mutate `state`. */
  next: (state: S, move: M) => S | null;
  isGoal: (state: S) => boolean;
  /** A string that is equal for equal states (positions of everything that can move, flags…). */
  key: (state: S) => string;
  /** Search limit (default 300 000 states). */
  maxStates?: number;
}

/** Shortest move list from start to a goal state. Throws (with the label) when there is none. */
export function solveBfs<S, M>(p: BfsProblem<S, M>): M[] {
  const label = p.label ? `${p.label}: ` : '';
  const max = p.maxStates ?? 300_000;
  if (p.isGoal(p.start)) return [];
  const seen = new Map<string, { prev: string | null; move: M | null }>();
  const startKey = p.key(p.start);
  seen.set(startKey, { prev: null, move: null });
  let frontier: Array<{ s: S; k: string }> = [{ s: p.start, k: startKey }];
  while (frontier.length) {
    const nextFrontier: Array<{ s: S; k: string }> = [];
    for (const { s, k } of frontier) {
      for (const m of p.moves) {
        const n = p.next(s, m);
        if (n === null) continue;
        const nk = p.key(n);
        if (seen.has(nk)) continue;
        seen.set(nk, { prev: k, move: m });
        if (p.isGoal(n)) {
          const path: M[] = [];
          for (let cur: string | null = nk; cur !== null;) {
            const e: { prev: string | null; move: M | null } = seen.get(cur)!;
            if (e.move !== null) path.push(e.move);
            cur = e.prev;
          }
          return path.reverse();
        }
        if (seen.size >= max) {
          throw new Error(`${label}no solution found within ${max} states (the level may be too open; make it tighter or raise maxStates)`);
        }
        nextFrontier.push({ s: n, k: nk });
      }
    }
    frontier = nextFrontier;
  }
  throw new Error(`${label}unsolvable with the game's own rules: all ${seen.size} reachable states were searched and none is a goal (start state: ${startKey.slice(0, 200)}). Check the level data against the rules class: a piece on a wall, a goal nobody can reach, rows of different lengths, a character the parser does not know`);
}

/**
 * One press + release per action, `gapMs` apart, starting at `startMs` of game time.
 * gapMs must cover the longest move animation + input cooldown of the scene (slides take longer than steps).
 */
export function keySteps(actions: readonly Action[], o: { startMs?: number; gapMs: number; holdMs?: number }): SolutionStep[] {
  const start = o.startMs ?? 800;
  const hold = o.holdMs ?? 60;
  return actions.flatMap((action, i) => {
    const at = start + i * o.gapMs;
    return [{ at, action, down: true }, { at: at + hold, action, down: false }];
  });
}
