/**
 * Plan-time BFS solvability validator for Sokoban & ice-sliding grid puzzles.
 * Rejects unsolvable boards (missing targets, corner deadlocks, unreachable crates,
 * 0-solution ice slides) in step ② before any code generation happens.
 */
import { astarGrid, gridMarkers, solveBfs, type GridPos } from '../src/game/core/solver';
import type { GamePlan } from './schemas';

type Dir = 'left' | 'right' | 'up' | 'down';
const DIRS: readonly Dir[] = ['left', 'right', 'up', 'down'];
const DELTA: Record<Dir, { dx: number; dy: number }> = {
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 },
  up: { dx: 0, dy: -1 },
  down: { dx: 0, dy: 1 },
};

type Tile = 'wall' | 'floor' | 'ice' | 'target' | 'ice-target';

interface SokoState {
  px: number;
  py: number;
  crates: Array<{ x: number; y: number }>;
}

export interface SokobanCheckOptions {
  label?: string;
  /** Whether 'C' starts on ice when '$' is absent. Default auto-false ('$' separates ice-crate vs floor-crate). */
  crateStartsOnIce?: boolean;
  maxStates?: number;
}

export interface SokobanCheckResult {
  solvable: boolean;
  moves?: Dir[];
  error?: string;
}

export function solveSokobanPlanGrid(grid: string[], opts: SokobanCheckOptions = {}): SokobanCheckResult {
  const label = opts.label ? `${opts.label}: ` : '';
  if (!grid.length || !grid[0]?.length) return { solvable: false, error: `${label}empty grid` };
  const h = grid.length;
  const w = grid[0].length;
  if (grid.some((r) => r.length !== w)) return { solvable: false, error: `${label}ragged grid rows (expected width ${w})` };

  const flat = grid.join('');
  const hasDollar = flat.includes('$');
  const tiles: Tile[][] = [];
  let px = -1;
  let py = -1;
  const crates: Array<{ x: number; y: number }> = [];
  const targets: Array<{ x: number; y: number }> = [];

  for (let y = 0; y < h; y++) {
    const row: Tile[] = [];
    for (let x = 0; x < w; x++) {
      const ch = grid[y][x];
      let t: Tile = 'floor';
      if (ch === '#') t = 'wall';
      else if (ch === 'I' || ch === 'i') t = 'ice';
      else if (ch === 'T') { t = 'target'; targets.push({ x, y }); }
      else if (ch === 'J' || ch === 't') { t = 'ice-target'; targets.push({ x, y }); }
      else if (ch === '*') { t = 'target'; crates.push({ x, y }); targets.push({ x, y }); }
      else if (ch === '&') { t = 'ice-target'; crates.push({ x, y }); targets.push({ x, y }); }
      else if (ch === '$') { t = 'floor'; crates.push({ x, y }); }
      else if (ch === 'C' || ch === 'c') {
        t = (hasDollar || opts.crateStartsOnIce) ? 'ice' : 'floor';
        crates.push({ x, y });
      } else if (ch === 'S' || ch === '@') {
        if (px >= 0) return { solvable: false, error: `${label}grid has multiple player spawns ('${ch}')` };
        px = x;
        py = y;
      }
      row.push(t);
    }
    tiles.push(row);
  }

  if (px < 0) return { solvable: false, error: `${label}missing player spawn ('S' or '@')` };
  if (crates.length < 1) return { solvable: false, error: `${label}crate-target grid has no crates ('C' / '$')` };
  if (targets.length < 1) {
    return { solvable: false, error: `${label}grid has ${crates.length} crate(s) and 0 target(s) ('T'/'t'/'J') — add ${crates.length} target(s)` };
  }
  if (targets.length < crates.length) {
    return { solvable: false, error: `${label}grid has ${crates.length} crate(s) but only ${targets.length} target(s) — need at least as many targets as crates` };
  }
  if (crates.length < targets.length) {
    return { solvable: false, error: `${label}grid has ${crates.length} crate(s) but ${targets.length} target(s) — counts must match (add ${targets.length - crates.length} crate(s) or remove extra targets)` };
  }

  const tileAt = (x: number, y: number): Tile => (x < 0 || y < 0 || x >= w || y >= h ? 'wall' : tiles[y][x]);
  const isWall = (x: number, y: number) => tileAt(x, y) === 'wall';
  const isIce = (x: number, y: number) => {
    const t = tileAt(x, y);
    return t === 'ice' || t === 'ice-target';
  };
  const isTarget = (x: number, y: number) => {
    const t = tileAt(x, y);
    return t === 'target' || t === 'ice-target';
  };

  // Static reachability & immediate corner-deadlock checks before running BFS.
  const startPos: GridPos = { c: px, r: py };
  for (const cr of crates) {
    if (!astarGrid(grid, startPos, { c: cr.x, r: cr.y })) {
      return { solvable: false, error: `${label}crate at (${cr.x},${cr.y}) is unreachable from spawn (${px},${py})` };
    }
    if (!isTarget(cr.x, cr.y)) {
      const hBlocked = isWall(cr.x - 1, cr.y) || isWall(cr.x + 1, cr.y);
      const vBlocked = isWall(cr.x, cr.y - 1) || isWall(cr.x, cr.y + 1);
      if (hBlocked && vBlocked) {
        return { solvable: false, error: `${label}crate at (${cr.x},${cr.y}) starts wedged in a non-target wall corner (deadlock)` };
      }
    }
  }
  for (const tg of targets) {
    if (!astarGrid(grid, startPos, { c: tg.x, r: tg.y })) {
      return { solvable: false, error: `${label}target at (${tg.x},${tg.y}) is unreachable from spawn (${px},${py})` };
    }
  }

  const crateAt = (list: Array<{ x: number; y: number }>, x: number, y: number) =>
    list.findIndex((c) => c.x === x && c.y === y);

  const isCornerDeadlock = (x: number, y: number): boolean => {
    if (isTarget(x, y)) return false;
    const hBlocked = isWall(x - 1, y) || isWall(x + 1, y);
    const vBlocked = isWall(x, y - 1) || isWall(x, y + 1);
    return hBlocked && vBlocked;
  };

  const stateKey = (s: SokoState): string => {
    const cStr = s.crates
      .map((c) => `${c.x},${c.y}`)
      .sort()
      .join(';');
    return `${s.px},${s.py}|${cStr}`;
  };

  const isSolved = (s: SokoState): boolean => {
    if (targets.length === crates.length) return s.crates.every((c) => isTarget(c.x, c.y));
    return targets.every((t) => crateAt(s.crates, t.x, t.y) >= 0);
  };

  try {
    const moves = solveBfs<SokoState, Dir>({
      label: opts.label,
      start: { px, py, crates: crates.map((c) => ({ ...c })) },
      moves: DIRS,
      maxStates: opts.maxStates ?? 120_000,
      isGoal: isSolved,
      key: stateKey,
      next: (s, dir) => {
        const { dx, dy } = DELTA[dir];
        const nx = s.px + dx;
        const ny = s.py + dy;
        if (isWall(nx, ny)) return null;

        const nextCrates = s.crates.map((c) => ({ ...c }));
        const cIdx = crateAt(nextCrates, nx, ny);
        if (cIdx >= 0) {
          const tx = nx + dx;
          const ty = ny + dy;
          if (isWall(tx, ty) || crateAt(nextCrates, tx, ty) >= 0) return null;

          // Push crate: step to (tx, ty), then keep sliding while on ice.
          let cx = tx;
          let cy = ty;
          while (isIce(cx, cy)) {
            const nnx = cx + dx;
            const nny = cy + dy;
            if (isWall(nnx, nny)) break;
            // Note: pushed crate already left (nx, ny), and other crates haven't moved.
            if (crateAt(nextCrates, nnx, nny) >= 0) break;
            cx = nnx;
            cy = nny;
          }
          if (isCornerDeadlock(cx, cy)) return null;
          nextCrates[cIdx] = { x: cx, y: cy };
        }

        // Player steps onto (nx, ny), then slides while on ice (stopped by walls or updated crates).
        let npx = nx;
        let npy = ny;
        while (isIce(npx, npy)) {
          const nnx = npx + dx;
          const nny = npy + dy;
          if (isWall(nnx, nny) || crateAt(nextCrates, nnx, nny) >= 0) break;
          npx = nnx;
          npy = nny;
        }

        return { px: npx, py: npy, crates: nextCrates };
      },
    });
    return { solvable: true, moves };
  } catch (e) {
    const msg = (e as Error).message;
    const targetsDesc = targets.map((t) => `(${t.x},${t.y})`).join(', ');
    const cratesDesc = crates.map((c) => `(${c.x},${c.y})`).join(', ');
    const wallHints: string[] = [];
    for (const cr of crates) {
      if (isTarget(cr.x, cr.y)) continue;
      // Check if crate is trapped on a 1-wide horizontal wall rail (cannot be pushed off row cr.y).
      for (const wallDy of [-1, 1] as const) {
        if (!isWall(cr.x, cr.y + wallDy)) continue;
        let minX = cr.x;
        let maxX = cr.x;
        while (!isWall(minX - 1, cr.y) && isWall(minX - 1, cr.y + wallDy)) minX--;
        while (!isWall(maxX + 1, cr.y) && isWall(maxX + 1, cr.y + wallDy)) maxX++;
        if (isWall(minX - 1, cr.y) && isWall(maxX + 1, cr.y)) {
          const segCrates = crates.filter((c) => c.y === cr.y && c.x >= minX && c.x <= maxX).length;
          const segTargets = targets.filter((t) => t.y === cr.y && t.x >= minX && t.x <= maxX).length;
          if (segCrates > segTargets) {
            wallHints.push(`crate (${cr.x},${cr.y}) sits against horizontal '#' wall (y=${cr.y + wallDy}) and can NEVER be pushed off row ${cr.y} — move crates inward (>=2 cells from outer '#' walls) unless its target is on row ${cr.y}`);
            break;
          }
        }
      }
      // Check if crate is trapped on a 1-wide vertical wall rail (cannot be pushed off col cr.x).
      for (const wallDx of [-1, 1] as const) {
        if (!isWall(cr.x + wallDx, cr.y)) continue;
        let minY = cr.y;
        let maxY = cr.y;
        while (!isWall(cr.x, minY - 1) && isWall(cr.x + wallDx, minY - 1)) minY--;
        while (!isWall(cr.x, maxY + 1) && isWall(cr.x + wallDx, maxY + 1)) maxY++;
        if (isWall(cr.x, minY - 1) && isWall(cr.x, maxY + 1)) {
          const segCrates = crates.filter((c) => c.x === cr.x && c.y >= minY && c.y <= maxY).length;
          const segTargets = targets.filter((t) => t.x === cr.x && t.y >= minY && t.y <= maxY).length;
          if (segCrates > segTargets) {
            wallHints.push(`crate (${cr.x},${cr.y}) sits against vertical '#' wall (x=${cr.x + wallDx}) and can NEVER be pushed off col ${cr.x} — move crates inward (>=2 cells from outer '#' walls) unless its target is on col ${cr.x}`);
            break;
          }
        }
      }
    }
    const hintSuffix = wallHints.length ? ` ${wallHints.slice(0, 2).join('; ')}.` : '';
    return {
      solvable: false,
      error: `${msg} — crates at ${cratesDesc}, targets at ${targetsDesc}.${hintSuffix} Check ice slide stops (walls '#' or non-ice '.'/'T' tiles aligned to target rows/cols so crates and player can stop and change direction).`,
    };
  }
}

/** True when a grid-style plan defines crate-on-target puzzle mechanics (Sokoban / ice-push). */
export function isCrateTargetPuzzlePlan(plan: GamePlan): boolean {
  if (plan.config.style !== 'grid') return false;
  const levels = plan.design.content.levels;
  const anyGridHasCrates = levels.some((l) => l.grid && /[Cc$*&]/.test(l.grid.join('')));
  const anyGridHasTargets = levels.some((l) => l.grid && /[TtJ*&]/.test(l.grid.join('')));
  if (anyGridHasCrates && anyGridHasTargets) return true;
  if (anyGridHasCrates && /\b(crate|box|block|sokoban|push|slide)s?\b/i.test(plan.design.coreLoop) && /\b(target|goal|pad|switch)s?\b/i.test(plan.design.coreLoop)) {
    return true;
  }
  return /\b(crate|box|sokoban)\b/i.test(plan.design.coreLoop) && /\btargets?\b/i.test(plan.design.coreLoop);
}

/** Validate all levels of a Sokoban/ice-sliding plan at plan time (before codegen). */
export function validatePlanSokobanBoards(plan: GamePlan): string[] {
  if (!isCrateTargetPuzzlePlan(plan)) return [];
  const errs: string[] = [];
  for (const l of plan.design.content.levels) {
    if (!l.grid?.length) continue;
    const m = gridMarkers(l.grid, 'Cc$*&TtJ');
    const hasIce = /[IiJt&]/.test(l.grid.join(''));
    const hasCrates = ((m.C?.length ?? 0) + (m.c?.length ?? 0) + (m.$?.length ?? 0) + (m['*']?.length ?? 0) + (m['&']?.length ?? 0)) > 0;
    const hasTargets = ((m.T?.length ?? 0) + (m.t?.length ?? 0) + (m.J?.length ?? 0) + (m['*']?.length ?? 0) + (m['&']?.length ?? 0)) > 0;
    if (!hasCrates && !hasTargets) continue;

    // Standard rule: 'C' is on floor unless '$' distinguishes floor-crates from ice-crates.
    // If coreLoop explicitly states crates start on ice (or no '.' exists around 'C'), check crateStartsOnIce if needed,
    // preferring floor-crate solvability unless '$' is present so generated Board.ts and plan agree.
    const coreSaysCrateOnIce = /\bcrate[s]?\s+(?:start|placed|sit)\s+on\s+ice\b/i.test(plan.design.coreLoop);
    const res = solveSokobanPlanGrid(l.grid, {
      label: `level ${l.n} ("${l.name}")${hasIce ? ' [ice-sokoban]' : ' [sokoban]'}`,
      crateStartsOnIce: coreSaysCrateOnIce,
    });
    if (!res.solvable && res.error) errs.push(res.error);
  }
  return errs;
}
