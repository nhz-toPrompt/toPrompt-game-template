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
}

const GRID_ARRAY_RE = /grid\s*:\s*\[([\s\S]*?)\]/g;

export interface ExtractGridsResult {
  grids: ParsedLevelGrid[];
  /** Grids that were present but had unequal row lengths or other structural problems. */
  malformed: Array<{ index: number; message: string }>;
}

/** Extract `grid: ['row', …]` string arrays from levels.ts source (order = level order). */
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
    const index = seen++;
    const rows: string[] = [];
    for (const sm of m[1].matchAll(/(['"`])([^\n]*?)\1/g)) {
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
      markers: gridMarkers(rows),
    });
  }
  return { grids, malformed };
}

/** Pull tileSize / player speed / diagonalFactor from tuning.ts source. */
export function extractTuningNav(src: string): TuningNav | null {
  const worldTile = src.match(/world\s*:\s*\{[\s\S]*?tileSize\s*:\s*(\d+(?:\.\d+)?)/);
  const tile = worldTile?.[1] ?? src.match(/tileSize\s*:\s*(\d+(?:\.\d+)?)/)?.[1];
  const playerBlock = src.match(/player\s*:\s*\{([\s\S]*?)\n\s*\},/);
  const speed = (playerBlock?.[1].match(/\bspeed\s*:\s*(\d+(?:\.\d+)?)/)?.[1])
    ?? src.match(/\bspeed\s*:\s*(\d+(?:\.\d+)?)/)?.[1];
  const diag = (playerBlock?.[1].match(/diagonalFactor\s*:\s*(\d+(?:\.\d+)?)/)?.[1])
    ?? src.match(/diagonalFactor\s*:\s*(\d+(?:\.\d+)?)/)?.[1];
  if (!tile || !speed) return null;
  return {
    tileSize: Number(tile),
    speed: Number(speed),
    diagonalFactor: diag ? Number(diag) : 1 / Math.SQRT2,
  };
}

export function planHasStructuredGrids(plan: GamePlan): boolean {
  return plan.design.content.levels.some((l) => Array.isArray(l.grid) && l.grid.length > 0);
}

/** True when this plan should get generator-written continuous top-down solutions (not LLM timings). */
export function isTopDownNavPlan(plan: GamePlan): boolean {
  if (plan.config.style === 'grid' || plan.config.style === 'story' || plan.config.style === 'pointer') return false;
  if (plan.config.style === 'physics') return false;
  const phys = plan.config.physics;
  if (phys.engine === 'matter') return false;
  if (phys.engine === 'arcade' && phys.gravityY !== 0) return false;
  // Turn-based / one-tile-tween games use entities/Board + solveBfs — not continuous holds.
  if (plan.files.some((f) => /Board\.ts$/i.test(f.path))) return false;
  if (/tile[- ]?step|one.?tile|grid.?move|turn[- ]?based|tweenMs|90\s*ms tween/i.test(plan.design.coreLoop)) return false;
  return plan.config.levels >= 1 && plan.solutionsRequired;
}

/** True when workspace levels look like top-down char grids with S + (N|P|G). */
export function levelsLookTopDownNav(levelsSrc: string): boolean {
  const grids = extractGridsFromLevelsSource(levelsSrc);
  if (!grids.length) return false;
  return grids.every((g) => {
    const s = g.markers['S']?.length ?? 0;
    const goals = (g.markers['N']?.length ?? 0) + (g.markers['P']?.length ?? 0) + (g.markers['G']?.length ?? 0);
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
  if (!levelsSrc) {
    if (planned.length) issues.push({ rule: 'R16', file, line: 1, message: 'data/levels.ts is missing but the plan defines hand-made levels' });
    return issues;
  }
  const { grids, malformed } = extractGridsDetailed(levelsSrc);
  for (const m of malformed) {
    issues.push({ rule: 'R16', file, line: 1, message: m.message });
  }
  if (planned.length && !grids.length) {
    issues.push({ rule: 'R16', file, line: 1, message: 'plan has hand-made levels but data/levels.ts has no parseable grid: string[] arrays — use a char grid as the single source of truth' });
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
        // Hint which rows differ so the fixer restores the plan, not invents a new layout.
        const diffs: number[] = [];
        for (let r = 0; r < Math.max(pl.grid.length, g.rows); r++) {
          if (pl.grid[r] !== g.grid[r]) diffs.push(r);
        }
        issues.push({
          rule: 'R16', file, line: 1,
          message: `${tag}: levels.ts grid does not match the approved plan.grid (rows ${diffs.slice(0, 8).join(', ')}${diffs.length > 8 ? '…' : ''} differ) — copy plan.grid verbatim; do not change the plan to match bad code`,
        });
      }
    } else {
      // Prose layout hints: dims and counts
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

    // Always: spawn, portal, walkable goals
    if ((g.markers['S']?.length ?? 0) !== 1) {
      issues.push({ rule: 'R16', file, line: 1, message: `${tag}: need exactly one 'S' spawn (found ${g.markers['S']?.length ?? 0})` });
    }
    if ((g.markers['P']?.length ?? 0) < 1 && /portal|exit/i.test(pl.goal + pl.layout)) {
      issues.push({ rule: 'R16', file, line: 1, message: `${tag}: plan mentions a portal/exit but levels.ts has no 'P'` });
    }
    // Walkability: every N and P reachable from S
    if ((g.markers['S']?.length ?? 0) === 1) {
      const start = g.markers['S'][0];
      for (const ch of ['N', 'P', 'G']) {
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
  const lines: string[] = ['Approved plan level geometry (preserve this — do not rewrite the plan to match bad code):'];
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
      lines.push(`- level ${g.n}: ${g.cols}×${g.rows}; S=${fmt(m.S)} N=${fmt(m.N)} P=${fmt(m.P)} C×${m.C?.length ?? 0} A×${m.A?.length ?? 0}`);
    }
  }
  return lines.join('\n');
}

function fmt(ps: GridPos[] | undefined): string {
  if (!ps?.length) return '∅';
  return ps.map((p) => `(${p.c},${p.r})`).join(',');
}
