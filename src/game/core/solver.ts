/**
 * Level-solution helpers for data/solutions.ts (LOCKED). Plain TypeScript, no Phaser: solutions.ts is imported
 * in Node.js by check:game (R14) and the replay script.
 *
 * Turn-based puzzles with deterministic rules (push/slide/swap/toggle…) never work moves out by hand: keep the
 * rules in a pure class (no Phaser) and let solveBfs find the moves; keySteps turns them into replay steps.
 *
 * Top-down real-time grid games (arcade gravity 0): use solveTopDownGrid — A* + hold durations from speed and
 * diagonalFactor. Never invent durations by hand.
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

// ── Top-down grid navigation (real-time action games) ─────────────────────────

export type GridPos = { c: number; r: number };

export interface TopDownNavOptions {
  label?: string;
  grid: string[];
  tileSize: number;
  /** Axis speed in px/s (TUNING.player.speed). */
  speed: number;
  /** Multiplier applied to each axis when both are held. Default 1/√2. */
  diagonalFactor?: number;
  /** Chars treated as solid. Default: '#'. */
  solidChars?: string;
  /**
   * Objectives to visit in sequence groups. Each string is a grid char; all instances of that char are
   * visited (nearest-neighbour order) before the next char. Default: 'N' then 'P'.
   */
  objectiveChars?: string[];
  /** Chars that need an interact press when reached (default 'N'). Portal 'P' is reached only. */
  interactChars?: string;
  interactAction?: Action;
  interactHoldMs?: number;
  startMs?: number;
  afterInteractMs?: number;
}

const CARDINALS: Array<{ dc: number; dr: number }> = [
  { dc: 1, dr: 0 },
  { dc: -1, dr: 0 },
  { dc: 0, dr: 1 },
  { dc: 0, dr: -1 },
];

const DIAGONALS: Array<{ dc: number; dr: number }> = [
  { dc: 1, dr: -1 },
  { dc: 1, dr: 1 },
  { dc: -1, dr: -1 },
  { dc: -1, dr: 1 },
];

export function gridMarkers(grid: string[], chars = 'SNPACGEX'): Record<string, GridPos[]> {
  const out: Record<string, GridPos[]> = {};
  for (const ch of chars) out[ch] = [];
  for (let r = 0; r < grid.length; r++) {
    const row = grid[r];
    for (let c = 0; c < row.length; c++) {
      const ch = row[c];
      if (out[ch]) out[ch].push({ c, r });
    }
  }
  return out;
}

export function tileCenter(pos: GridPos, tileSize: number): { x: number; y: number } {
  return { x: pos.c * tileSize + tileSize / 2, y: pos.r * tileSize + tileSize / 2 };
}

function isSolidAt(grid: string[], c: number, r: number, solid: string): boolean {
  if (r < 0 || r >= grid.length) return true;
  const row = grid[r];
  if (c < 0 || c >= row.length) return true;
  return solid.includes(row[c]);
}

/** 8-connected A* with no corner-cutting. Returns inclusive tile path, or null if unreachable. */
export function astarGrid(grid: string[], start: GridPos, goal: GridPos, solidChars = '#'): GridPos[] | null {
  const key = (p: GridPos) => `${p.c},${p.r}`;
  if (isSolidAt(grid, goal.c, goal.r, solidChars) || isSolidAt(grid, start.c, start.r, solidChars)) return null;
  type Node = { p: GridPos; g: number; f: number };
  const came = new Map<string, string | null>();
  const gScore = new Map<string, number>();
  const open = new Map<string, Node>();
  const h = (p: GridPos) => Math.hypot(p.c - goal.c, p.r - goal.r);
  const sk = key(start);
  gScore.set(sk, 0);
  open.set(sk, { p: start, g: 0, f: h(start) });
  came.set(sk, null);
  while (open.size) {
    let bestK = '';
    let bestF = Infinity;
    for (const [k, v] of open) if (v.f < bestF) { bestF = v.f; bestK = k; }
    const cur = open.get(bestK)!;
    open.delete(bestK);
    if (cur.p.c === goal.c && cur.p.r === goal.r) {
      const path: GridPos[] = [];
      for (let k: string | null = bestK; k !== null; k = came.get(k) ?? null) {
        const [c, r] = k.split(',').map(Number);
        path.push({ c, r });
      }
      return path.reverse();
    }
    const tryN = (p: GridPos, cost: number) => {
      if (isSolidAt(grid, p.c, p.r, solidChars)) return;
      const nk = key(p);
      const tentative = cur.g + cost;
      if (tentative >= (gScore.get(nk) ?? Infinity)) return;
      came.set(nk, bestK);
      gScore.set(nk, tentative);
      open.set(nk, { p, g: tentative, f: tentative + h(p) });
    };
    for (const d of CARDINALS) tryN({ c: cur.p.c + d.dc, r: cur.p.r + d.dr }, 1);
    for (const d of DIAGONALS) {
      if (isSolidAt(grid, cur.p.c + d.dc, cur.p.r, solidChars) || isSolidAt(grid, cur.p.c, cur.p.r + d.dr, solidChars)) continue;
      tryN({ c: cur.p.c + d.dc, r: cur.p.r + d.dr }, Math.SQRT2);
    }
    if (gScore.size > 50_000) return null;
  }
  return null;
}

/**
 * Path speed in px/s when holding axes.
 * Matches `vx = ax * speed; if (ax && ay) { vx *= diagonalFactor; vy *= diagonalFactor }`.
 * With diagonalFactor ≈ 1/√2, diagonal path speed equals `speed`.
 */
export function pathSpeed(speed: number, diagonalFactor: number, diagonal: boolean): number {
  if (!diagonal) return speed;
  return speed * diagonalFactor * Math.SQRT2;
}

function compressPath(path: GridPos[]): Array<{ from: GridPos; to: GridPos; dc: number; dr: number }> {
  if (path.length < 2) return [];
  const segs: Array<{ from: GridPos; to: GridPos; dc: number; dr: number }> = [];
  let from = path[0];
  let dc = Math.sign(path[1].c - path[0].c);
  let dr = Math.sign(path[1].r - path[0].r);
  for (let i = 2; i < path.length; i++) {
    const ndc = Math.sign(path[i].c - path[i - 1].c);
    const ndr = Math.sign(path[i].r - path[i - 1].r);
    if (ndc !== dc || ndr !== dr) {
      segs.push({ from, to: path[i - 1], dc, dr });
      from = path[i - 1];
      dc = ndc;
      dr = ndr;
    }
  }
  segs.push({ from, to: path[path.length - 1], dc, dr });
  return segs;
}

function nearestNeighbourOrder(start: GridPos, points: GridPos[]): GridPos[] {
  const left = [...points];
  const ordered: GridPos[] = [];
  let cur = start;
  while (left.length) {
    let bi = 0;
    let bd = Infinity;
    for (let i = 0; i < left.length; i++) {
      const d = Math.hypot(left[i].c - cur.c, left[i].r - cur.r);
      if (d < bd) { bd = d; bi = i; }
    }
    cur = left.splice(bi, 1)[0];
    ordered.push(cur);
  }
  return ordered;
}

/**
 * Timed key holds that walk a top-down grid from S through objectives.
 * Throws with a clear reason when unsolvable — never invents a fake success.
 */
export function solveTopDownGrid(opts: TopDownNavOptions): SolutionStep[] {
  const label = opts.label ? `${opts.label}: ` : '';
  const grid = opts.grid;
  if (!grid.length || !grid[0]?.length) throw new Error(`${label}empty grid`);
  const cols = grid[0].length;
  if (grid.some((r) => r.length !== cols)) throw new Error(`${label}ragged grid rows (expected ${cols} cols)`);

  const T = opts.tileSize;
  const speed = opts.speed;
  if (!(speed > 0) || !(T > 0)) throw new Error(`${label}speed and tileSize must be positive`);
  const diagF = opts.diagonalFactor ?? 1 / Math.SQRT2;
  const solid = opts.solidChars ?? '#';
  const objChars = opts.objectiveChars ?? ['N', 'P'];
  const interactChars = opts.interactChars ?? 'N';
  const interactAction = opts.interactAction ?? 'action2';
  const interactHoldMs = opts.interactHoldMs ?? 60;
  const afterInteractMs = opts.afterInteractMs ?? 120;
  const startMs = opts.startMs ?? 200;

  const markers = gridMarkers(grid);
  const starts = markers['S'] ?? [];
  if (starts.length !== 1) throw new Error(`${label}need exactly one 'S' spawn (found ${starts.length})`);

  const goals: Array<{ pos: GridPos; interact: boolean }> = [];
  let cursor = starts[0];
  for (const ch of objChars) {
    const pts = markers[ch] ?? [];
    if (!pts.length && ch === 'P') throw new Error(`${label}no portal 'P' on the grid`);
    if (!pts.length) continue;
    const ordered = nearestNeighbourOrder(cursor, pts);
    for (const p of ordered) {
      goals.push({ pos: p, interact: interactChars.includes(ch) });
      cursor = p;
    }
  }
  if (!goals.length) throw new Error(`${label}no objectives found for chars ${objChars.join(',')}`);

  cursor = starts[0];
  for (const g of goals) {
    if (!astarGrid(grid, cursor, g.pos, solid)) {
      throw new Error(`${label}no walkable path from (${cursor.c},${cursor.r}) to (${g.pos.c},${g.pos.r})`);
    }
    cursor = g.pos;
  }

  const steps: SolutionStep[] = [];
  let t = startMs;
  let world = tileCenter(starts[0], T);
  cursor = starts[0];

  const walkTo = (goal: GridPos) => {
    const path = astarGrid(grid, cursor, goal, solid);
    if (!path || path.length < 2) {
      cursor = goal;
      world = tileCenter(goal, T);
      return;
    }
    for (const seg of compressPath(path)) {
      const to = tileCenter(seg.to, T);
      const dx = to.x - world.x;
      const dy = to.y - world.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1) continue;
      const diagonal = seg.dc !== 0 && seg.dr !== 0;
      const spd = pathSpeed(speed, diagF, diagonal);
      // Tiny settle margin for arcade integration — not a generous LLM pad.
      const duration = Math.ceil((dist / spd) * 1000 * 1.02) + 16;
      const actions: Action[] = [];
      if (seg.dc > 0) actions.push('right');
      if (seg.dc < 0) actions.push('left');
      if (seg.dr > 0) actions.push('down');
      if (seg.dr < 0) actions.push('up');
      for (const a of actions) steps.push({ at: t, action: a, down: true });
      t += duration;
      for (const a of actions) steps.push({ at: t, action: a, down: false });
      world = to;
    }
    cursor = goal;
    world = tileCenter(goal, T);
  };

  for (const g of goals) {
    walkTo(g.pos);
    if (g.interact) {
      t += 40;
      steps.push({ at: t, action: interactAction, down: true });
      t += interactHoldMs;
      steps.push({ at: t, action: interactAction, down: false });
      t += afterInteractMs;
    } else {
      t += 80;
    }
  }

  if (!steps.length) throw new Error(`${label}produced no input steps`);
  return steps;
}

/**
 * Walk toward the nearest hazard spawn ('A' by default) for a lose-proof script.
 * Rewrites a temporary portal onto the hazard tile so the same walker can be reused.
 */
export function solveTopDownLose(
  opts: Omit<TopDownNavOptions, 'objectiveChars' | 'interactChars'> & { hazardChars?: string },
): SolutionStep[] {
  const label = opts.label ? `${opts.label}: ` : '';
  const hazards = opts.hazardChars ?? 'A';
  const markers = gridMarkers(opts.grid, hazards + 'S');
  const starts = markers['S'] ?? [];
  if (starts.length !== 1) throw new Error(`${label}lose script needs exactly one 'S'`);
  const targets: GridPos[] = [];
  for (const ch of hazards) for (const p of markers[ch] ?? []) targets.push(p);
  if (!targets.length) throw new Error(`${label}lose script: no hazard chars '${hazards}' on the grid`);
  const goal = nearestNeighbourOrder(starts[0], targets)[0];
  const patched = opts.grid.map((row, r) =>
    row
      .split('')
      .map((ch, c) => {
        if (c === goal.c && r === goal.r) return 'P';
        if (ch === 'P') return '.';
        return ch;
      })
      .join(''),
  );
  return solveTopDownGrid({
    ...opts,
    grid: patched,
    objectiveChars: ['P'],
    interactChars: '',
  });
}
