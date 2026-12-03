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
import type { Action, SolutionStep, TopDownSteerSpec } from './types';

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

// ── Closed-loop top-down navigation & live combat controller ──────────────────

export interface TopDownEntitySnapshot {
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  tex?: string;
  activated?: boolean;
}

export interface TopDownLiveTelemetry {
  player: { x: number; y: number; vx?: number; vy?: number } | null;
  enemies: TopDownEntitySnapshot[];
  projectiles: TopDownEntitySnapshot[];
  objectives: TopDownEntitySnapshot[];
  /** Optional health/lives change signal for knockback recovery detection. */
  justDamaged?: boolean;
}

/** 8-connected A* with no corner-cutting and optional soft tile traversal penalties. */
export function astarWeightedGrid(
  grid: string[],
  start: GridPos,
  goal: GridPos,
  solidChars = '#',
  penalty?: (c: number, r: number) => number,
): GridPos[] | null {
  if (!penalty) return astarGrid(grid, start, goal, solidChars);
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
    const tryN = (p: GridPos, stepCost: number) => {
      if (isSolidAt(grid, p.c, p.r, solidChars)) return;
      const nk = key(p);
      const extra = p.c === goal.c && p.r === goal.r ? 0 : penalty(p.c, p.r);
      const tentative = cur.g + stepCost + extra;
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

/** True when the segment between (x0, y0) and (x1, y1) contains no solid wall tiles. */
export function hasGridLineOfSight(
  grid: string[],
  solidChars: string,
  tileSize: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): boolean {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const step = Math.max(4, tileSize * 0.25);
  const steps = Math.max(1, Math.ceil(dist / step));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    const c = Math.floor(x / tileSize);
    const r = Math.floor(y / tileSize);
    if (isSolidAt(grid, c, r, solidChars)) return false;
  }
  return true;
}

/**
 * Validate top-down grid solvability in Node.js (R14) and emit a closed-loop steer step
 * that navigates around walls/hazards, recovers from knockback, dodges projectiles, and shoots threats.
 */
export function solveTopDownSteer(
  opts: TopDownNavOptions & { hazardChars?: string; fireAction?: Action },
): SolutionStep[] {
  const openLoop = solveTopDownGrid(opts);
  const openLast = openLoop[openLoop.length - 1]?.at ?? 8_000;
  const timeoutMs = Math.max(25_000, Math.min(90_000, Math.round(openLast * 2.5 + 15_000)));
  const spec: TopDownSteerSpec = {
    mode: 'win',
    grid: opts.grid,
    tileSize: opts.tileSize,
    speed: opts.speed,
    diagonalFactor: opts.diagonalFactor ?? 1 / Math.SQRT2,
    solidChars: opts.solidChars ?? '#',
    objectiveChars: opts.objectiveChars ?? ['N', 'P'],
    interactChars: opts.interactChars ?? 'N',
    interactAction: opts.interactAction ?? 'action2',
    hazardChars: opts.hazardChars ?? 'AEHQ',
    fireAction: opts.fireAction ?? 'action1',
    timeoutMs,
  };
  return [{ at: 0, steer: spec }];
}

/**
 * Closed-loop lose script for top-down action grids: continuously pursues the nearest live hazard/enemy
 * or projectile until gameOver (won: false), recovering cleanly from knockback and invulnerability frames.
 */
export function solveTopDownSteerLose(
  opts: Omit<TopDownNavOptions, 'objectiveChars' | 'interactChars'> & { hazardChars?: string },
): SolutionStep[] {
  const hazards = opts.hazardChars ?? 'AEHQ';
  const openLoop = solveTopDownLose({ ...opts, hazardChars: hazards });
  const openLast = openLoop[openLoop.length - 1]?.at ?? 8_000;
  const timeoutMs = Math.max(30_000, Math.min(90_000, Math.round(openLast + 35_000)));
  const spec: TopDownSteerSpec = {
    mode: 'lose',
    grid: opts.grid,
    tileSize: opts.tileSize,
    speed: opts.speed,
    diagonalFactor: opts.diagonalFactor ?? 1 / Math.SQRT2,
    solidChars: opts.solidChars ?? '#',
    hazardChars: hazards,
    timeoutMs,
  };
  return [{ at: 0, steer: spec }];
}

function quantizeAxis(dx: number, dy: number, deadzone = 0.22): { ax: -1 | 0 | 1; ay: -1 | 0 | 1 } {
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return { ax: 0, ay: 0 };
  const nx = dx / len;
  const ny = dy / len;
  return {
    ax: Math.abs(nx) >= deadzone ? (nx > 0 ? 1 : -1) : 0,
    ay: Math.abs(ny) >= deadzone ? (ny > 0 ? 1 : -1) : 0,
  };
}

function axesToActions(ax: number, ay: number, out: Set<Action>): void {
  if (ax < 0) out.add('left');
  else if (ax > 0) out.add('right');
  if (ay < 0) out.add('up');
  else if (ay > 0) out.add('down');
}

function nearestWalkableTile(grid: string[], solid: string, c0: number, r0: number): GridPos {
  if (!isSolidAt(grid, c0, r0, solid)) return { c: c0, r: r0 };
  for (let rad = 1; rad <= 3; rad++) {
    for (let dr = -rad; dr <= rad; dr++) {
      for (let dc = -rad; dc <= rad; dc++) {
        if (!isSolidAt(grid, c0 + dc, r0 + dr, solid)) return { c: c0 + dc, r: r0 + dr };
      }
    }
  }
  return { c: c0, r: r0 };
}

export interface SteerDecision {
  actions: Set<Action>;
  targetLabel: string;
}

export interface TopDownSteerController {
  step(elapsedMs: number, dtMs: number, live: TopDownLiveTelemetry): SteerDecision;
}

/**
 * Stateful closed-loop top-down controller driven every frame from live scene telemetry.
 * Pure TypeScript (zero Phaser dependency) so it runs identically in Chromium and unit tests.
 */
export function createTopDownSteerController(spec: TopDownSteerSpec): TopDownSteerController {
  const T = spec.tileSize;
  const wallSolid = '#';
  const grid = spec.grid;
  const objChars = spec.objectiveChars ?? ['N', 'P'];
  const interactChars = spec.interactChars ?? 'N';
  const interactAction = spec.interactAction ?? 'action2';
  const fireAction = spec.fireAction ?? 'action1';
  const hazardChars = spec.hazardChars ?? 'AEHQ';

  interface GoalCell {
    id: string;
    ch: string;
    c: number;
    r: number;
    x: number;
    y: number;
    groupIdx: number;
    isFinalExit: boolean;
    interact: boolean;
    done: boolean;
    trackedSprite: boolean;
    initialTex?: string;
    reachedAt: number | null;
    interactPressedAt: number | null;
  }

  const markers = gridMarkers(grid, 'SNPACGEXTHQMFKR');
  const goals: GoalCell[] = [];
  const lastGroupIdx = Math.max(0, objChars.length - 1);
  objChars.forEach((ch, gIdx) => {
    for (const p of markers[ch] ?? []) {
      const center = tileCenter(p, T);
      goals.push({
        id: `${ch}@${p.c},${p.r}`,
        ch,
        c: p.c,
        r: p.r,
        x: center.x,
        y: center.y,
        groupIdx: gIdx,
        isFinalExit: gIdx === lastGroupIdx && (ch === 'P' || ch === 'G' || ch === 'E' || ch === 'X'),
        interact: interactChars.includes(ch),
        done: false,
        trackedSprite: false,
        reachedAt: null,
        interactPressedAt: null,
      });
    }
  });

  const staticHazards: GridPos[] = [];
  for (const ch of hazardChars) for (const p of markers[ch] ?? []) staticHazards.push(p);

  let initializedSprites = false;
  let cachedPath: GridPos[] = [];
  let cachedTargetKey = '';
  let lastPlanAt = -9999;
  let lastPlanPlayerTile: GridPos | null = null;
  let lastCheckAt = 0;
  let lastCheckPos: { x: number; y: number } | null = null;
  let unstickUntil = -1;
  let fireCooldownUntil = 0;
  let fireHoldUntil = -1;
  let aimTapUntil = -1;
  let aimTapAxis: { ax: -1 | 0 | 1; ay: -1 | 0 | 1 } = { ax: 0, ay: 0 };
  let interactHoldUntil = -1;
  let wpIdx = 0;
  let exitWaitSince: number | null = null;

  const findSpriteNear = (list: TopDownEntitySnapshot[], x: number, y: number, radius: number): TopDownEntitySnapshot | undefined => {
    let best: TopDownEntitySnapshot | undefined;
    let bestD = radius;
    for (const s of list) {
      const d = Math.hypot(s.x - x, s.y - y);
      if (d <= bestD) { bestD = d; best = s; }
    }
    return best;
  };

  return {
    step(elapsedMs: number, _dtMs: number, live: TopDownLiveTelemetry): SteerDecision {
      const actions = new Set<Action>();
      const pl = live.player;
      if (!pl) return { actions, targetLabel: 'waiting-player' };

      if (!initializedSprites && live.objectives.length > 0) {
        initializedSprites = true;
        for (const g of goals) {
          const sp = findSpriteNear(live.objectives, g.x, g.y, T * 0.65);
          if (sp) {
            g.trackedSprite = true;
            g.initialTex = sp.tex;
          }
        }
      }

      if (spec.mode === 'lose') {
        // Pursue nearest live enemy or hostile projectile; recover continuously after knockback / iframes.
        let targetWorld: { x: number; y: number; label: string } | null = null;
        let bestDist = Infinity;
        for (const e of live.enemies) {
          const d = Math.hypot(e.x - pl.x, e.y - pl.y);
          if (d < bestDist) {
            bestDist = d;
            targetWorld = { x: e.x, y: e.y, label: `lose-enemy@${Math.floor(e.x / T)},${Math.floor(e.y / T)}` };
          }
        }
        for (const p of live.projectiles) {
          const d = Math.hypot(p.x - pl.x, p.y - pl.y);
          if (d < bestDist * 0.85) {
            bestDist = d;
            targetWorld = { x: p.x, y: p.y, label: `lose-proj@${Math.floor(p.x / T)},${Math.floor(p.y / T)}` };
          }
        }
        if (!targetWorld && staticHazards.length) {
          for (const h of staticHazards) {
            const c = tileCenter(h, T);
            const d = Math.hypot(c.x - pl.x, c.y - pl.y);
            if (d < bestDist) { bestDist = d; targetWorld = { x: c.x, y: c.y, label: `lose-hazard@${h.c},${h.r}` }; }
          }
        }
        if (!targetWorld) return { actions, targetLabel: 'lose-no-target' };

        const pTile = nearestWalkableTile(grid, wallSolid, Math.floor(pl.x / T), Math.floor(pl.y / T));
        const tTile = nearestWalkableTile(grid, wallSolid, Math.floor(targetWorld.x / T), Math.floor(targetWorld.y / T));
        const directLOS = hasGridLineOfSight(grid, wallSolid, T, pl.x, pl.y, targetWorld.x, targetWorld.y);
        if (bestDist < T * 1.6 && directLOS) {
          const { ax, ay } = quantizeAxis(targetWorld.x - pl.x, targetWorld.y - pl.y, 0.15);
          axesToActions(ax, ay, actions);
          return { actions, targetLabel: targetWorld.label };
        }
        if (elapsedMs - lastPlanAt >= 180 || live.justDamaged || !cachedPath.length) {
          cachedPath = astarGrid(grid, pTile, tTile, wallSolid) ?? [pTile, tTile];
          wpIdx = cachedPath.length > 1 ? 1 : 0;
          lastPlanAt = elapsedMs;
        }
        while (wpIdx < cachedPath.length - 1) {
          const wp = tileCenter(cachedPath[wpIdx], T);
          if (Math.hypot(wp.x - pl.x, wp.y - pl.y) <= T * 0.36) wpIdx++;
          else break;
        }
        const wp = tileCenter(cachedPath[Math.min(wpIdx, cachedPath.length - 1)], T);
        const { ax, ay } = quantizeAxis(wp.x - pl.x, wp.y - pl.y, 0.18);
        axesToActions(ax, ay, actions);
        return { actions, targetLabel: targetWorld.label };
      }

      // ── WIN MODE ──
      // 1. Update goal completion status from live sprites + player proximity.
      for (const g of goals) {
        if (g.done || g.isFinalExit) continue;
        const dist = Math.hypot(g.x - pl.x, g.y - pl.y);
        const nearSp = findSpriteNear(live.objectives, g.x, g.y, T * 0.6);
        if (g.interact) {
          if (nearSp && (nearSp.activated === true || (g.initialTex && nearSp.tex && nearSp.tex !== g.initialTex))) {
            g.done = true;
            continue;
          }
          if (g.trackedSprite && !nearSp && dist < T * 1.5) {
            g.done = true;
            continue;
          }
          if (dist <= T * 0.45) {
            if (g.reachedAt === null) g.reachedAt = elapsedMs;
            if (g.interactPressedAt === null) {
              g.interactPressedAt = elapsedMs;
              interactHoldUntil = elapsedMs + 70;
            }
            if (!nearSp || elapsedMs - g.reachedAt >= 400) g.done = true;
          }
        } else {
          if (g.trackedSprite && !nearSp) {
            g.done = true;
            continue;
          }
          if (dist <= (nearSp ? T * 0.16 : T * 0.36)) {
            if (g.reachedAt === null) g.reachedAt = elapsedMs;
            if (!nearSp || elapsedMs - g.reachedAt >= 900) g.done = true;
          }
        }
      }

      // 2. Select active objective group & nearest unfinished goal.
      let activeGoal: GoalCell | null = null;
      for (let gIdx = 0; gIdx < objChars.length; gIdx++) {
        const pending = goals.filter((g) => g.groupIdx === gIdx && !g.done);
        if (!pending.length) continue;
        let best: GoalCell | null = null;
        let bestD = Infinity;
        for (const g of pending) {
          const d = Math.hypot(g.x - pl.x, g.y - pl.y);
          if (d < bestD) { bestD = d; best = g; }
        }
        activeGoal = best;
        break;
      }

      // Fallback if player reached final exit and level-complete didn't trigger yet (e.g. missed pickup sprite).
      let targetPos: { x: number; y: number; key: string } | null = activeGoal
        ? { x: activeGoal.x, y: activeGoal.y, key: activeGoal.id }
        : null;
      if (activeGoal?.isFinalExit && Math.hypot(activeGoal.x - pl.x, activeGoal.y - pl.y) <= T * 0.32) {
        if (exitWaitSince === null) exitWaitSince = elapsedMs;
        if (elapsedMs - exitWaitSince > 500) {
          // Check if any non-portal collectible/unactivated sprite still exists on the map.
          const stray = live.objectives.find((o) =>
            o.activated !== true
            && !/portal|exit|door/i.test(o.tex ?? '')
            && Math.hypot(o.x - activeGoal!.x, o.y - activeGoal!.y) > T * 0.75,
          );
          if (stray) targetPos = { x: stray.x, y: stray.y, key: `stray@${Math.round(stray.x)},${Math.round(stray.y)}` };
        }
      } else {
        exitWaitSince = null;
      }

      if (!targetPos) return { actions, targetLabel: 'no-goal' };

      // 3. Recompute weighted A* path (re-plans on target change, knockback, or enemy movement).
      const pTile = nearestWalkableTile(grid, wallSolid, Math.floor(pl.x / T), Math.floor(pl.y / T));
      const tTile = nearestWalkableTile(grid, wallSolid, Math.floor(targetPos.x / T), Math.floor(targetPos.y / T));
      const offPath = cachedPath.length > 0 && wpIdx < cachedPath.length
        ? Math.hypot(tileCenter(cachedPath[wpIdx], T).x - pl.x, tileCenter(cachedPath[wpIdx], T).y - pl.y) > T * 1.55
        : false;
      const needReplan =
        targetPos.key !== cachedTargetKey
        || !cachedPath.length
        || !!live.justDamaged
        || offPath
        || elapsedMs - lastPlanAt >= 200
        || (lastPlanPlayerTile && (lastPlanPlayerTile.c !== pTile.c || lastPlanPlayerTile.r !== pTile.r) && elapsedMs - lastPlanAt >= 120);

      if (needReplan) {
        const enemyTiles = live.enemies.map((e) => ({ c: Math.floor(e.x / T), r: Math.floor(e.y / T) }));
        const penalty = enemyTiles.length
          ? (c: number, r: number) => {
              let pen = 0;
              for (const et of enemyTiles) {
                const md = Math.abs(et.c - c) + Math.abs(et.r - r);
                if (md === 0) pen += 9;
                else if (md === 1) pen += 4;
                else if (md === 2) pen += 1.5;
              }
              return pen;
            }
          : undefined;
        cachedPath = astarWeightedGrid(grid, pTile, tTile, wallSolid, penalty)
          ?? astarGrid(grid, pTile, tTile, wallSolid)
          ?? [pTile, tTile];
        cachedTargetKey = targetPos.key;
        lastPlanAt = elapsedMs;
        lastPlanPlayerTile = pTile;
        wpIdx = cachedPath.length > 1 ? 1 : 0;
      }

      while (wpIdx < cachedPath.length - 1) {
        const wp = tileCenter(cachedPath[wpIdx], T);
        if (Math.hypot(wp.x - pl.x, wp.y - pl.y) <= T * 0.34) wpIdx++;
        else break;
      }

      // 4. Stuck detection: if progress stalled on a wall corner, center onto current tile briefly.
      if (!lastCheckPos) lastCheckPos = { x: pl.x, y: pl.y };
      if (elapsedMs - lastCheckAt >= 320) {
        if (Math.hypot(pl.x - lastCheckPos.x, pl.y - lastCheckPos.y) < 4) {
          unstickUntil = elapsedMs + 240;
          lastPlanAt = -9999;
        }
        lastCheckAt = elapsedMs;
        lastCheckPos = { x: pl.x, y: pl.y };
      }

      let wpWorld = wpIdx >= cachedPath.length - 1
        ? { x: targetPos.x, y: targetPos.y }
        : tileCenter(cachedPath[wpIdx], T);
      if (elapsedMs < unstickUntil) {
        const curCenter = tileCenter(pTile, T);
        if (Math.hypot(curCenter.x - pl.x, curCenter.y - pl.y) > 5) wpWorld = curCenter;
      }

      // 5. Base navigation vector + projectile evasion + close enemy repulsion.
      const ndx = wpWorld.x - pl.x;
      const ndy = wpWorld.y - pl.y;
      const nLen = Math.hypot(ndx, ndy) || 1;
      let svx = ndx / nLen;
      let svy = ndy / nLen;

      let urgentProjectile = false;
      for (const b of live.projectiles) {
        const bvx = b.vx ?? 0;
        const bvy = b.vy ?? 0;
        const bSpd = Math.hypot(bvx, bvy);
        if (bSpd < 15) continue;
        const rx = pl.x - b.x;
        const ry = pl.y - b.y;
        const distNow = Math.hypot(rx, ry);
        if (distNow > T * 4) continue;
        const tClosest = (rx * bvx + ry * bvy) / (bSpd * bSpd);
        if (tClosest < -0.05 || tClosest > 0.75) continue;
        const cx = b.x + bvx * tClosest;
        const cy = b.y + bvy * tClosest;
        const miss = Math.hypot(pl.x - cx, pl.y - cy);
        if (miss < T * 0.75) {
          if (distNow < T * 2.2) urgentProjectile = true;
          // Perpendicular sides relative to projectile travel.
          const p1x = -bvy / bSpd;
          const p1y = bvx / bSpd;
          const sideDot = (pl.x - cx) * p1x + (pl.y - cy) * p1y;
          const cand1Ok = !isSolidAt(grid, Math.floor((pl.x + p1x * T * 0.75) / T), Math.floor((pl.y + p1y * T * 0.75) / T), wallSolid);
          const cand2Ok = !isSolidAt(grid, Math.floor((pl.x - p1x * T * 0.75) / T), Math.floor((pl.y - p1y * T * 0.75) / T), wallSolid);
          let sign = sideDot >= 0 ? 1 : -1;
          if (sign > 0 && !cand1Ok && cand2Ok) sign = -1;
          else if (sign < 0 && !cand2Ok && cand1Ok) sign = 1;
          const weight = distNow < T * 1.8 ? 2.4 : 1.5;
          svx += p1x * sign * weight;
          svy += p1y * sign * weight;
        }
      }

      if (elapsedMs >= unstickUntil) {
        for (const e of live.enemies) {
          const ex = pl.x - e.x;
          const ey = pl.y - e.y;
          const ed = Math.hypot(ex, ey);
          if (ed > 1 && ed < T * 1.75) {
            const weight = ((T * 1.75 - ed) / T) * 1.4;
            svx += (ex / ed) * weight;
            svy += (ey / ed) * weight;
          }
        }
      }

      // Project movement away from wall collisions if dodging pushed into a wall.
      let { ax, ay } = quantizeAxis(svx, svy, 0.22);
      const probeDist = T * 0.45;
      if (ax !== 0 && isSolidAt(grid, Math.floor((pl.x + ax * probeDist) / T), Math.floor(pl.y / T), wallSolid)) {
        // Wall blocks X component: keep Y if navigable, else drop blocked X.
        if (Math.abs(ndy) > 4) ay = ndy > 0 ? 1 : -1;
        ax = 0;
      }
      if (ay !== 0 && isSolidAt(grid, Math.floor(pl.x / T), Math.floor((pl.y + ay * probeDist) / T), wallSolid)) {
        if (Math.abs(ndx) > 4) ax = ndx > 0 ? 1 : -1;
        ay = 0;
      }
      if (ax !== 0 && ay !== 0 && isSolidAt(grid, Math.floor((pl.x + ax * probeDist) / T), Math.floor((pl.y + ay * probeDist) / T), wallSolid)) {
        if (Math.abs(ndx) >= Math.abs(ndy)) ay = 0;
        else ax = 0;
      }

      // 6. Active combat: aim & pulse fireAction toward threatening enemies in line of sight.
      let threat: TopDownEntitySnapshot | null = null;
      let threatDist = Infinity;
      for (const e of live.enemies) {
        const d = Math.hypot(e.x - pl.x, e.y - pl.y);
        if (d > T * 5.8 || d >= threatDist) continue;
        if (hasGridLineOfSight(grid, wallSolid, T, pl.x, pl.y, e.x, e.y)) {
          threat = e;
          threatDist = d;
        }
      }

      if (elapsedMs < aimTapUntil) {
        ax = aimTapAxis.ax;
        ay = aimTapAxis.ay;
      } else if (threat) {
        const leadS = Math.min(0.28, threatDist / Math.max(200, spec.speed * 2.4));
        const tx = threat.x + (threat.vx ?? 0) * leadS;
        const ty = threat.y + (threat.vy ?? 0) * leadS;
        const aim = quantizeAxis(tx - pl.x, ty - pl.y, 0.25);
        const navNorm = Math.hypot(ax, ay) || 1;
        const aimNorm = Math.hypot(aim.ax, aim.ay) || 1;
        const aligned = ax !== 0 || ay !== 0 ? ((ax * aim.ax + ay * aim.ay) / (navNorm * aimNorm)) >= 0.85 : false;
        const blockingPath = (ndx * (threat.x - pl.x) + ndy * (threat.y - pl.y)) / (nLen * Math.max(1, threatDist)) > 0.35;

        if (elapsedMs >= fireCooldownUntil && (aim.ax !== 0 || aim.ay !== 0)) {
          if (aligned) {
            fireHoldUntil = elapsedMs + 40;
            fireCooldownUntil = elapsedMs + 220;
          } else if (!urgentProjectile && (threatDist < T * 3.4 || (blockingPath && threatDist < T * 4.5))) {
            aimTapAxis = aim;
            aimTapUntil = elapsedMs + 45;
            fireHoldUntil = elapsedMs + 45;
            fireCooldownUntil = elapsedMs + 240;
            ax = aim.ax;
            ay = aim.ay;
          }
        }
      }

      axesToActions(ax, ay, actions);
      if (elapsedMs < fireHoldUntil) actions.add(fireAction);
      if (elapsedMs < interactHoldUntil) actions.add(interactAction);

      return { actions, targetLabel: targetPos.key };
    },
  };
}

