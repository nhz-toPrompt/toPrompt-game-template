/**
 * Structured level geometry: parse grids from plan / levels.ts, compare plan↔code, and decide when
 * deterministic top-down solutions apply. Shared by validate-plan, solutions-gen, and the fixer context.
 */
import { astarGrid, gridMarkers, type GridPos } from '../src/game/core/solver';
import type { GamePlan } from './schemas';

export interface ParsedLevelGrid {
  index: number; // 0-based
  n: number;     // 1-based level number when known
  grid: string[];
  cols: number;
  rows: number;
  markers: Record<string, GridPos[]>;
}

export interface TuningNav {
  tileSize: number;
  speed: number;
  diagonalFactor: number;
  /** Present when movement is one-tile tweens (not continuous velocity). */
  tweenMs?: number;
}

const GRID_ARRAY_RE = /grid\s*:\s*\[([\s\S]*?)\]/g;

export interface ExtractGridsResult {
  grids: ParsedLevelGrid[];
  malformed: Array<{ index: number; message: string }>;
}

export function extractGridsFromLevelsSource(src: string): ParsedLevelGrid[] {
  return extractGridsDetailed(src).grids;
}

export function extractGridsDetailed(src: string): ExtractGridsResult {
  const grids: ParsedLevelGrid[] = [];
  const malformed: Array<{ index: number; message: string }> = [];
  let m: RegExpExecArray | null;
  const re = new RegExp(GRID_ARRAY_RE.source, 'g');
  let seen = 0;
  while ((m = re.exec(src))) {
    const body = m[1];
    // Ignore empty arrays, nested 2D arrays (`grid: [['R', ...]]`), and non-string arrays (`grid: [1, 2]`).
    if (/^\s*\[/.test(body) || !/['"`]/.test(body)) continue;
    const index = seen++;
    const rows: string[] = [];
    for (const sm of body.matchAll(/(['"`])([^\n]*?)\1/g)) {
      const row = sm[2];
      if (row.length) rows.push(row);
    }
    if (!rows.length) {
      malformed.push({ index, message: `grid #${index + 1}: no string rows` });
      continue;
    }
    const cols = rows[0].length;
    const bad = rows.findIndex((r) => r.length !== cols);
    if (bad >= 0) {
      malformed.push({
        index,
        message: `grid #${index + 1}: ragged rows — row 0 has ${cols} cols, row ${bad} has ${rows[bad].length}`,
      });
      continue;
    }
    grids.push({
      index,
      n: grids.length + 1,
      grid: rows,
      cols,
      rows: rows.length,
      markers: gridMarkers(rows, 'SNPACGEXTHQMFKR'),
    });
  }
  return { grids, malformed };
}

/** Evaluate a simple numeric expression used in tuning (e.g. `64_000 / 90`). */
function evalNumberish(raw: string): number | null {
  const cleaned = raw.replace(/_/g, '').trim();
  if (/^\d+(\.\d+)?$/.test(cleaned)) return Number(cleaned);
  if (/^\d+(\.\d+)?\s*\/\s*\d+(\.\d+)?$/.test(cleaned)) {
    const [a, b] = cleaned.split('/').map((x) => Number(x.trim()));
    if (b) return a / b;
  }
  return null;
}

/** Pull tileSize / player speed / diagonalFactor / tweenMs from tuning.ts source. */
export function extractTuningNav(src: string): TuningNav | null {
  const worldTile = src.match(/world\s*:\s*\{[\s\S]*?tileSize\s*:\s*([\d_]+(?:\.\d+)?)/);
  const tileRaw = worldTile?.[1] ?? src.match(/tileSize\s*:\s*([\d_]+(?:\.\d+)?)/)?.[1];
  const playerBlock = src.match(/player\s*:\s*\{([\s\S]*?)\n\s*\},/);
  const block = playerBlock?.[1] ?? '';
  const speedRaw = block.match(/\bspeed\s*:\s*([^,\n]+)/)?.[1]
    ?? src.match(/\bspeed\s*:\s*([^,\n]+)/)?.[1];
  const diagRaw = block.match(/diagonalFactor\s*:\s*([\d_]+(?:\.\d+)?)/)?.[1]
    ?? src.match(/diagonalFactor\s*:\s*([\d_]+(?:\.\d+)?)/)?.[1];
  const tweenRaw = block.match(/tweenMs\s*:\s*([\d_]+(?:\.\d+)?)/)?.[1]
    ?? src.match(/tweenMs\s*:\s*([\d_]+(?:\.\d+)?)/)?.[1];
  const tile = tileRaw ? evalNumberish(tileRaw) : null;
  const speed = speedRaw ? evalNumberish(speedRaw) : null;
  if (tile == null) return null;
  const tweenMs = tweenRaw ? evalNumberish(tweenRaw) ?? undefined : undefined;
  // Tile-tween games may omit continuous speed; derive from tileSize/tweenMs when needed.
  const resolvedSpeed = speed ?? (tweenMs && tweenMs > 0 ? (tile / tweenMs) * 1000 : null);
  if (resolvedSpeed == null) return null;
  return {
    tileSize: tile,
    speed: resolvedSpeed,
    diagonalFactor: diagRaw ? evalNumberish(diagRaw) ?? 1 / Math.SQRT2 : 1 / Math.SQRT2,
    tweenMs: tweenMs ?? undefined,
  };
}

export function planHasStructuredGrids(plan: GamePlan): boolean {
  return plan.design.content.levels.some((l) => Array.isArray(l.grid) && l.grid.length > 0);
}

export function planHasBoard(plan: GamePlan): boolean {
  return plan.files.some((f) => /(^|\/)Board\.ts$/i.test(f.path));
}

const TILE_STEP_RE = /tile[- ]?(?:step|based|move|tween)|one.?tile|grid.?move|turn[- ]?based|tweenMs|smooth \d+\s*ms tween/i;
const NON_STEP_GRID_RE = /\b(snake|2048|merge|match-?3|gem|swap|mine|sweeper|treasure[- ]?hunt|tactics|turn-?based combat)\b/i;
const PUSH_SLIDE_RE = /\b(crate|box|sokoban|push|ice[- ]?slide)\b/i;
const TOP_DOWN_GRID_RE = /\b(tile[- ]?(?:grid|map)|char[- ]?grid|maze|labyrinth|dungeon|rooms?|corridors?|walls?|portals?|power\s*nodes?|pressure\s*plates?|guards?|stealth|ruins)\b/i;
const OPEN_ARENA_SHOOTER_RE = /\b(space\s*shooter|wave\s*shooter|waves?\s+of\s+enemies|bullet\s*hell|shoot[- ]?em[- ]?up|shmup|orbit|black\s*hole)\b/i;

/** Plan asks for directional one-tile / Board movement (solveBfs over DIRS), not pointer boards or continuous velocity. */
export function isTileStepPlan(plan: GamePlan): boolean {
  if (!plan.solutionsRequired) return false;
  const scheme = plan.config.controls.scheme;
  if (scheme === 'pointer' || scheme === 'none') return false;
  const text = `${plan.design.coreLoop} ${plan.design.content.levels.map((l) => `${l.layout} ${l.goal}`).join(' ')}`;
  if (NON_STEP_GRID_RE.test(text) && !PUSH_SLIDE_RE.test(text)) return false;
  if (planHasBoard(plan)) return true;
  if (TILE_STEP_RE.test(text)) return true;
  if (plan.config.style === 'grid') return true;
  return false;
}

/**
 * Continuous velocity top-down (Zelda-like free move over a char-grid map): gravity 0, no Board/tile-step.
 * Open-arena wave shooters (space-waves, orbital games) return false and use LLM/wave demo/level scripts.
 */
export function isContinuousTopDownPlan(plan: GamePlan): boolean {
  if (plan.config.style === 'grid' || plan.config.style === 'story' || plan.config.style === 'pointer') return false;
  if (plan.config.style === 'physics') return false;
  if (isTileStepPlan(plan)) return false;
  const phys = plan.config.physics;
  if (phys.engine === 'matter') return false;
  if (phys.engine === 'arcade' && phys.gravityY !== 0) return false;
  if (!(plan.config.levels >= 1 && plan.solutionsRequired)) return false;
  if (planHasStructuredGrids(plan)) return true;
  const text = `${plan.design.coreLoop} ${plan.design.content.levels.map((l) => `${l.layout} ${l.goal}`).join(' ')}`;
  if (OPEN_ARENA_SHOOTER_RE.test(text) && !/\b(tile[- ]?(?:grid|map)|char[- ]?grid|maze|labyrinth|dungeon)\b/i.test(text)) {
    return false;
  }
  if (TOP_DOWN_GRID_RE.test(text)) return true;
  return plan.design.content.levels.some((l) => /\d+\s*[×x]\s*\d+\s*tile/i.test(l.layout));
}

/** @deprecated use isContinuousTopDownPlan */
export const isTopDownNavPlan = isContinuousTopDownPlan;

/** True when the plan is expected to represent levels as character grids (`grid: string[]`). */
export function planNeedsCharGrid(plan: GamePlan): boolean {
  return planHasStructuredGrids(plan) || isContinuousTopDownPlan(plan) || isTileStepPlan(plan);
}

/** Workspace looks like a directional tile-tween Board game (never use continuous holds). */
export function workspaceIsTileStep(wsRead: (path: string) => string | undefined): boolean {
  const solutions = wsRead('src/game/data/solutions.ts') ?? '';
  if (/\bsolveBfs\s*\(/.test(solutions)) return true;
  const board = wsRead('src/game/entities/Board.ts') ?? '';
  const levels = wsRead('src/game/data/levels.ts') ?? '';
  const tuning = wsRead('src/game/data/tuning.ts') ?? '';
  const hasGrids = extractGridsFromLevelsSource(levels).length > 0;
  const directionalBoard = !!board && /\bexport\s+type\s+Dir\b/.test(board) && /\bsolved\b/.test(board) && /\bclone\s*\(/.test(board);
  if (directionalBoard && hasGrids) return true;
  if (/tweenMs\s*:/.test(tuning) && hasGrids && !!board) return true;
  return false;
}

/** True when workspace levels look like top-down char grids with S + (N|P|G|E|X). */
export function levelsLookTopDownNav(levelsSrc: string): boolean {
  const grids = extractGridsFromLevelsSource(levelsSrc);
  if (!grids.length) return false;
  return grids.every((g) => {
    const s = g.markers['S']?.length ?? 0;
    const goals = (g.markers['N']?.length ?? 0) + (g.markers['P']?.length ?? 0) + (g.markers['G']?.length ?? 0) + (g.markers['E']?.length ?? 0) + (g.markers['X']?.length ?? 0);
    return s === 1 && goals >= 1;
  });
}

export interface PlanConsistencyIssue {
  rule: 'R16';
  file: string;
  line: number;
  message: string;
}

function countInLayout(layout: string, re: RegExp): number | null {
  const m = layout.match(re);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

/**
 * Compare approved plan geometry to data/levels.ts.
 * Prefer exact structured grids when the plan has them; otherwise check counts from prose + marker presence.
 * Never suggests rewriting the plan — only the code.
 */
export function validatePlanAgainstLevels(plan: GamePlan, levelsSrc: string | undefined): PlanConsistencyIssue[] {
  const issues: PlanConsistencyIssue[] = [];
  const file = 'src/game/data/levels.ts';
  const planned = plan.design.content.levels;
  if (plan.config.levels > 1 && planned.length !== plan.config.levels) {
    issues.push({ rule: 'R16', file: 'plan', line: 0, message: `plan config.levels is ${plan.config.levels} but design.content.levels has ${planned.length} — fix the plan before coding (this check ran after code)` });
  }
  const expectsCharGrid = planNeedsCharGrid(plan);
  if (!levelsSrc) {
    if (expectsCharGrid && planned.length) {
      issues.push({ rule: 'R16', file, line: 1, message: 'data/levels.ts is missing but the plan defines hand-made char-grid levels' });
    }
    return issues;
  }
  const { grids, malformed } = extractGridsDetailed(levelsSrc);
  for (const m of malformed) {
    issues.push({ rule: 'R16', file, line: 1, message: m.message });
  }
  if (!expectsCharGrid) {
    // Non-char-grid games (platformers, physics castles, match-3, cards, story, open-arena shooters)
    // represent levels via coordinates, entity lists, wave tables, or story nodes rather than `grid: string[]`.
    return issues;
  }
  if (planned.length && !grids.length) {
    issues.push({ rule: 'R16', file, line: 1, message: 'plan has hand-made char-grid levels but data/levels.ts has no parseable grid: string[] arrays — use a char grid as the single source of truth' });
    return issues;
  }
  if (planned.length && grids.length !== planned.length) {
    issues.push({
      rule: 'R16', file, line: 1,
      message: `plan has ${planned.length} levels but levels.ts has ${grids.length} valid grid(s)${malformed.length ? ` (${malformed.length} malformed)` : ''} — keep the approved plan; fix levels.ts`,
    });
  }

  const n = Math.min(planned.length, grids.length);
  for (let i = 0; i < n; i++) {
    const pl = planned[i];
    const g = grids[i];
    const tag = `level ${pl.n ?? i + 1}`;

    if (pl.grid && pl.grid.length) {
      if (pl.grid.length !== g.rows || pl.grid.some((row, r) => row !== g.grid[r])) {
        issues.push({
          rule: 'R16', file, line: 1,
          message: `${tag}: levels.ts grid does not match the approved plan.grid — restore the plan's grid (do not change the plan to match bad code)`,
        });
      }
    } else {
      const dim = pl.layout.match(/(\d+)\s*[×x]\s*(\d+)\s*tile/i);
      if (dim) {
        const cols = Number(dim[1]);
        const rows = Number(dim[2]);
        if (g.cols !== cols || g.rows !== rows) {
          issues.push({ rule: 'R16', file, line: 1, message: `${tag}: plan layout says ${cols}×${rows} tiles but levels.ts is ${g.cols}×${g.rows}` });
        }
      }
      const nodeCount = countInLayout(pl.layout, /(\d+)\s*Power\s*Nodes?/i)
        ?? countInLayout(pl.layout, /(\d+)\s*nodes?/i);
      if (nodeCount != null && (g.markers['N']?.length ?? 0) !== nodeCount) {
        issues.push({ rule: 'R16', file, line: 1, message: `${tag}: plan calls for ${nodeCount} node(s) (N) but levels.ts has ${g.markers['N']?.length ?? 0}` });
      }
      const crystalCount = countInLayout(pl.layout, /(\d+)\s*(?:resource\s*)?crystals?/i);
      if (crystalCount != null && (g.markers['C']?.length ?? 0) !== crystalCount) {
        issues.push({ rule: 'R16', file, line: 1, message: `${tag}: plan calls for ${crystalCount} crystal(s) (C) but levels.ts has ${g.markers['C']?.length ?? 0}` });
      }
      const alienCount = countInLayout(pl.layout, /(\d+)\s*alien/i);
      if (alienCount != null && (g.markers['A']?.length ?? 0) !== alienCount) {
        issues.push({ rule: 'R16', file, line: 1, message: `${tag}: plan calls for ${alienCount} alien(s) (A) but levels.ts has ${g.markers['A']?.length ?? 0}` });
      }
    }

    const usesPlayerSpawn =
      isContinuousTopDownPlan(plan)
      || (isTileStepPlan(plan) && !NON_STEP_GRID_RE.test(`${plan.design.coreLoop} ${pl.goal} ${pl.layout}`))
      || g.grid.some((r) => r.includes('S'))
      || (pl.grid?.some((r) => r.includes('S')) ?? false);
    if (usesPlayerSpawn && (g.markers['S']?.length ?? 0) !== 1) {
      issues.push({ rule: 'R16', file, line: 1, message: `${tag}: need exactly one 'S' spawn (found ${g.markers['S']?.length ?? 0})` });
    }
    if (usesPlayerSpawn && (g.markers['P']?.length ?? 0) < 1 && /portal|exit/i.test(pl.goal + pl.layout) && (g.markers['G']?.length ?? 0) < 1 && (g.markers['E']?.length ?? 0) < 1 && (g.markers['X']?.length ?? 0) < 1) {
      issues.push({ rule: 'R16', file, line: 1, message: `${tag}: plan mentions a portal/exit but levels.ts has no 'P', 'E', 'X', or 'G'` });
    }
    if (usesPlayerSpawn && (g.markers['S']?.length ?? 0) === 1) {
      const start = g.markers['S'][0];
      for (const ch of ['N', 'P', 'G', 'E', 'X', 'C', 'T']) {
        for (const p of g.markers[ch] ?? []) {
          if (!astarGrid(g.grid, start, p)) {
            issues.push({ rule: 'R16', file, line: 1, message: `${tag}: '${ch}' at (${p.c},${p.r}) is not reachable from S — level is unsolvable` });
          }
        }
      }
    }
  }
  return issues;
}

/** Human-readable geometry summary for the fixer. */
export function geometryFixerContext(plan: GamePlan, levelsSrc: string | undefined): string {
  const lines: string[] = [
    'Approved plan level geometry (preserve this — do not rewrite the plan to match bad code):',
    `Movement mode: ${isTileStepPlan(plan) ? 'TILE-STEP (Board + solveBfs + justDown; never continuous key holds)' : isContinuousTopDownPlan(plan) ? 'CONTINUOUS top-down (solveTopDownGrid)' : 'other'}`,
  ];
  for (const pl of plan.design.content.levels) {
    lines.push(`- Level ${pl.n} "${pl.name}": goal=${pl.goal}`);
    if (pl.grid?.length) {
      lines.push(`  plan.grid (${pl.grid[0]?.length ?? 0}×${pl.grid.length}, tileSize=${pl.tileSize ?? '?'}):`);
      for (const row of pl.grid) lines.push(`    ${row}`);
    } else {
      lines.push(`  layout: ${pl.layout}`);
    }
  }
  if (levelsSrc) {
    const grids = extractGridsFromLevelsSource(levelsSrc);
    lines.push('Current data/levels.ts grids:');
    for (const g of grids) {
      const m = g.markers;
      lines.push(`- level ${g.n}: ${g.cols}×${g.rows}; S=${fmt(m.S)} N=${fmt(m.N)} P=${fmt(m.P)} G=${fmt(m.G)} E=${fmt(m.E)} C×${m.C?.length ?? 0} A×${m.A?.length ?? 0} F×${m.F?.length ?? 0}`);
    }
  }
  return lines.join('\n');
}

function fmt(ps: GridPos[] | undefined): string {
  if (!ps?.length) return '∅';
  return ps.map((p) => `(${p.c},${p.r})`).join(',');
}
