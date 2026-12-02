/**
 * Deterministic proof-of-play:
 *  - Continuous top-down (velocity): solveTopDownGrid from grids + speed
 *  - Tile-step / Board games: solveBfs + keySteps (never continuous holds)
 * Never apply the continuous solver to a Board/tweenMs game — that was the Astro Quest timeout cause.
 */
import { gridMarkers, solveTopDownGrid, solveTopDownLose } from '../../src/game/core/solver';
import type { SolutionStep } from '../../src/game/core/types';
import type { RunContext } from '../context';
import {
  extractGridsFromLevelsSource,
  extractTuningNav,
  isContinuousTopDownPlan,
  isTileStepPlan,
  levelsLookTopDownNav,
  workspaceIsTileStep,
} from '../level-geometry';
import type { CheckError, GamePlan } from '../schemas';

const GAME = 'src/game/';
const SOLUTIONS = 'data/solutions.ts';
const LEVELS = 'data/levels.ts';
const TUNING = 'data/tuning.ts';
const BOARD = 'entities/Board.ts';

export interface SolutionsGenOutput {
  applied: boolean;
  reason: string;
  errors: CheckError[];
  levels: number;
  mode?: 'continuous' | 'board-bfs';
}

function hasLivesHud(plan: GamePlan): boolean {
  const LIVES = /\b(lives?|hearts?|shields?|health|hp)\b/i;
  return plan.config.hud.some((h) => h.format === 'hearts' || LIVES.test(h.key) || LIVES.test(h.label));
}

/** Choose objective order from grid markers + plan goal text. */
export function inferTopDownObjectives(grid: string[], goalText: string): {
  objectiveChars: string[];
  interactChars: string;
} {
  const m = gridMarkers(grid);
  const hasN = (m.N?.length ?? 0) > 0;
  const hasP = (m.P?.length ?? 0) > 0;
  const hasC = (m.C?.length ?? 0) > 0;
  const hasG = (m.G?.length ?? 0) > 0;
  const crystalGate = hasC && hasP && /crystal|collect|resource|pickup/i.test(goalText);
  // Pressure plates then exit portal (tile adventure pattern).
  if (hasP && hasG) return { objectiveChars: ['P', 'G'], interactChars: '' };
  if (hasN && hasP) return { objectiveChars: ['N', 'P'], interactChars: 'N' };
  if (crystalGate) return { objectiveChars: ['C', 'P'], interactChars: '' };
  if (hasG) return { objectiveChars: ['G'], interactChars: '' };
  if (hasP) return { objectiveChars: ['P'], interactChars: '' };
  if (hasN) return { objectiveChars: ['N'], interactChars: 'N' };
  return { objectiveChars: ['P'], interactChars: '' };
}

function writeBoardBfsSolutions(ctx: RunContext, plan: GamePlan, tweenMs: number): SolutionsGenOutput {
  const gapMs = Math.max(tweenMs + 80, 180);
  const startMs = 800;
  const lives = hasLivesHud(plan);
  const content = `/**
 * Proof-of-play — solveBfs over entities/Board (tile-step). Do not replace with continuous key holds.
 * Player input must use controls.justDown(dir) (one tile per tap); axis buffering double-moves and breaks this.
 */
import { keySteps, solveBfs } from '@/game/core/solver';
import type { ${lives ? 'LoseSpec, ' : ''}SolutionStep } from '@/game/core/types';
import { Board, type Dir } from '../entities/Board';
import { LEVELS } from './levels';
import { TUNING } from './tuning';

const DIRS: readonly Dir[] = ['left', 'right', 'up', 'down'];
const GAP_MS = (() => {
  const t = TUNING as { player?: { tweenMs?: number }; moveMs?: number };
  const step = t.player?.tweenMs ?? t.moveMs ?? ${tweenMs};
  return step + 80;
})();
const START_MS = ${startMs};

function gridOf(level: (typeof LEVELS)[number]): string[] {
  const g = (level as { grid?: string[]; rows?: string[] }).grid
    ?? (level as { rows?: string[] }).rows;
  if (!g?.length) throw new Error('level missing grid/rows');
  return g;
}

function solveLevel(n: number): SolutionStep[] {
  const level = LEVELS[n - 1];
  if (!level) throw new Error(\`no LEVELS[\${n - 1}]\`);
  const moves = solveBfs({
    label: \`level \${n}\`,
    start: new Board(gridOf(level)),
    moves: DIRS,
    next: (b, dir) => {
      const c = b.clone();
      const dyn = c as unknown as {
        canMove?: (d: Dir) => boolean;
        move: (d: Dir) => { moved?: boolean } | boolean | void;
      };
      // Prefer canMove + move (tile-adventure style) or move().moved (sokoban style).
      if (typeof dyn.canMove === 'function') {
        if (!dyn.canMove(dir)) return null;
        dyn.move(dir);
        return c;
      }
      const r = dyn.move(dir);
      return (typeof r === 'boolean' ? r : !!r?.moved) ? c : null;
    },
    isGoal: (b) => !!(b as { solved: boolean }).solved,
    key: (b) => (b as { key: () => string }).key(),
  });
  return keySteps(moves, { startMs: START_MS, gapMs: GAP_MS });
}

export const solutions: Record<number, SolutionStep[]> = Object.fromEntries(
  LEVELS.map((_, i) => [i + 1, solveLevel(i + 1)]),
);

export const replaySeed = 'replay';
${lives ? `
/** Walk toward the nearest threat; scene must deal contact damage until game over. */
export const lose: LoseSpec = {
  steps: keySteps(['right', 'right', 'down', 'down', 'down', 'down'] as Dir[], { startMs: START_MS, gapMs: GAP_MS }),
  withinMs: 45_000,
};
` : ''}`;

  // Prove each level is solvable before writing (fail checks, no fake success).
  const errors: CheckError[] = [];
  try {
    // Dynamic import isn't available for workspace TS; write then let R14 import check.
    // Pre-validate by requiring Board to look like a rules class.
    const boardSrc = ctx.workspace.read(GAME + BOARD) ?? '';
    if (!/class Board/.test(boardSrc) || !/\bsolved\b/.test(boardSrc) || !/\bclone\s*\(/.test(boardSrc)) {
      errors.push({
        file: GAME + BOARD,
        line: 1,
        rule: 'R16',
        message: 'tile-step games need entities/Board with clone(), key(), solved, and move() for solveBfs solutions',
      });
      return { applied: false, reason: 'Board API incomplete for solveBfs', errors, levels: 0, mode: 'board-bfs' };
    }
  } catch (e) {
    errors.push({ file: GAME + BOARD, line: 1, rule: 'R16', message: (e as Error).message });
  }

  ctx.workspace.write(GAME + SOLUTIONS, content, 'solutions-gen');
  ctx.emit('fileGenerated', { path: GAME + SOLUTIONS, bytes: Buffer.byteLength(content), step: 'solutions-gen' });
  ctx.emit('nodeProgress', { step: 'solutions-gen', status: 'done', mode: 'board-bfs', gapMs, applied: true });
  return { applied: true, reason: `wrote Board solveBfs solutions (gapMs=${gapMs})`, errors, levels: plan.config.levels, mode: 'board-bfs' };
}

function writeContinuousSolutions(ctx: RunContext, plan: GamePlan): SolutionsGenOutput {
  const levelsSrc = ctx.workspace.read(GAME + LEVELS)!;
  const tuningSrc = ctx.workspace.read(GAME + TUNING)!;
  if (!levelsLookTopDownNav(levelsSrc)) {
    return { applied: false, reason: 'levels.ts grids are not top-down S+(N|P|G) layouts', errors: [], levels: 0 };
  }
  const tuning = extractTuningNav(tuningSrc);
  if (!tuning) {
    return {
      applied: false,
      reason: 'could not read tileSize/speed from tuning.ts',
      errors: [{ file: GAME + TUNING, line: 1, rule: 'R16', message: 'continuous top-down solutions need TUNING.world.tileSize and player.speed' }],
      levels: 0,
    };
  }
  if (tuning.tweenMs) {
    return {
      applied: false,
      reason: 'tuning has tweenMs — this is tile-step, not continuous',
      errors: [{ file: GAME + TUNING, line: 1, rule: 'R16', message: 'tweenMs means tile-step movement: use Board + solveBfs, not solveTopDownGrid holds' }],
      levels: 0,
    };
  }

  ctx.emit('nodeProgress', { step: 'solutions-gen', status: 'start', mode: 'continuous', tileSize: tuning.tileSize, speed: tuning.speed });
  const grids = extractGridsFromLevelsSource(levelsSrc);
  const errors: CheckError[] = [];
  const ref: Array<{ n: number; steps: number; lastAt: number }> = [];
  const goalText = plan.design.content.levels.map((l) => l.goal).join(' ');

  for (const g of grids) {
    try {
      const { objectiveChars, interactChars } = inferTopDownObjectives(g.grid, goalText);
      const baseOpts = {
        label: `level ${g.n}`,
        grid: g.grid,
        tileSize: tuning.tileSize,
        speed: tuning.speed,
        diagonalFactor: tuning.diagonalFactor,
        objectiveChars,
        interactChars,
      };
      // Prefer routing around enemy/hazard tiles ('A','E','H') so open-loop replay doesn't walk into aliens.
      let steps: SolutionStep[];
      try {
        steps = solveTopDownGrid({ ...baseOpts, solidChars: '#AEH' });
      } catch {
        steps = solveTopDownGrid(baseOpts);
      }
      ref.push({ n: g.n, steps: steps.length, lastAt: steps.reduce((m, s) => Math.max(m, s.at), 0) });
    } catch (e) {
      errors.push({
        file: GAME + LEVELS,
        line: 1,
        rule: 'R16',
        message: `deterministic solution failed: ${(e as Error).message}`,
      });
    }
  }

  let canLose = false;
  if (hasLivesHud(plan) && grids[0]) {
    try {
      solveTopDownLose({
        label: 'lose',
        grid: grids[0].grid,
        tileSize: tuning.tileSize,
        speed: tuning.speed,
        diagonalFactor: tuning.diagonalFactor,
        hazardChars: 'AEH',
      });
      canLose = true;
    } catch (e) {
      errors.push({
        file: GAME + LEVELS,
        line: 1,
        rule: 'R15',
        message: `could not build a lose path from level 1 geometry: ${(e as Error).message}`,
      });
    }
  }

  if (errors.some((e) => e.rule === 'R16' && /deterministic solution failed/.test(e.message))) {
    ctx.emit('nodeProgress', { step: 'solutions-gen', status: 'failed', errors: errors.length });
    return { applied: false, reason: 'one or more levels unsolvable', errors, levels: grids.length, mode: 'continuous' };
  }

  const loseImport = canLose || hasLivesHud(plan) ? ', solveTopDownLose' : '';
  const loseType = hasLivesHud(plan) ? 'LoseSpec, ' : '';
  const parts: string[] = [
    '/**',
    ' * Proof-of-play — continuous top-down via solveTopDownGrid (path speed = speed * diagonalFactor * √2 when diagonal).',
    ' * Not for tile-step/Board games (those use solveBfs + justDown).',
    ' */',
    `import { solveTopDownGrid${loseImport} } from '@/game/core/solver';`,
    `import type { ${loseType}SolutionStep } from '@/game/core/types';`,
    `import { LEVELS } from './levels';`,
    `import { TUNING } from './tuning';`,
    '',
    'type L = (typeof LEVELS)[number] & { grid: string[] };',
    '',
    'function gridOf(level: (typeof LEVELS)[number]): string[] {',
    '  const g = (level as L).grid;',
    '  if (!g?.length) throw new Error("level is missing grid: string[]");',
    '  return g;',
    '}',
    '',
    'function nav() {',
    '  const t = TUNING as {',
    '    world?: { tileSize: number };',
    '    tileSize?: number;',
    '    player?: { speed: number; diagonalFactor?: number; tweenMs?: number };',
    '    speed?: number;',
    '  };',
    '  if (t.player?.tweenMs) throw new Error("tweenMs set: use Board solveBfs, not solveTopDownGrid");',
    '  const tileSize = t.world?.tileSize ?? t.tileSize;',
    '  const speed = t.player?.speed ?? t.speed;',
    '  if (tileSize == null || speed == null) throw new Error("TUNING must define world.tileSize and player.speed");',
    '  const diagonalFactor = t.player?.diagonalFactor ?? 1 / Math.SQRT2;',
    '  return { tileSize, speed, diagonalFactor };',
    '}',
    '',
    `const GOAL_TEXT = ${JSON.stringify(goalText)};`,
    '',
    'function objectives(grid: string[]) {',
    '  const join = grid.join("");',
    '  const has = (ch: string) => join.includes(ch);',
    '  const crystalGate = has("C") && has("P") && /crystal|collect|resource|pickup/i.test(GOAL_TEXT);',
    '  if (has("P") && has("G")) return { objectiveChars: ["P", "G"], interactChars: "" };',
    '  if (has("N") && has("P")) return { objectiveChars: ["N", "P"], interactChars: "N" };',
    '  if (crystalGate) return { objectiveChars: ["C", "P"], interactChars: "" };',
    '  if (has("G")) return { objectiveChars: ["G"], interactChars: "" };',
    '  if (has("P")) return { objectiveChars: ["P"], interactChars: "" };',
    '  if (has("N")) return { objectiveChars: ["N"], interactChars: "N" };',
    '  return { objectiveChars: ["P"], interactChars: "" };',
    '}',
    '',
    'function solveLevel(n: number): SolutionStep[] {',
    '  const level = LEVELS[n - 1];',
    '  if (!level) throw new Error(`no LEVELS[${n - 1}]`);',
    '  const { tileSize, speed, diagonalFactor } = nav();',
    '  const grid = gridOf(level);',
    '  const { objectiveChars, interactChars } = objectives(grid);',
    '  const base = { label: `level ${n}`, grid, tileSize, speed, diagonalFactor, objectiveChars, interactChars };',
    '  try { return solveTopDownGrid({ ...base, solidChars: "#AEH" }); }',
    '  catch { return solveTopDownGrid(base); }',
    '}',
    '',
    'export const solutions: Record<number, SolutionStep[]> = Object.fromEntries(',
    '  LEVELS.map((_, i) => [i + 1, solveLevel(i + 1)]),',
    ');',
    '',
    "export const replaySeed = 'replay';",
    '',
    `/* reference at generation: ${ref.map((r) => `L${r.n}:${r.steps}steps/${r.lastAt}ms`).join(', ')} speed=${tuning.speed} */`,
    '',
  ];

  if (canLose) {
    parts.push(
      'export const lose: LoseSpec = {',
      '  steps: (() => {',
      '    const { tileSize, speed, diagonalFactor } = nav();',
      "    const approach = solveTopDownLose({ label: 'lose', grid: gridOf(LEVELS[0]), tileSize, speed, diagonalFactor, hazardChars: 'AEH' });",
      '    // Re-engage after invincibility frames expire so multi-heart games actually reach gameOver.',
      '    const lastMove = [...approach].reverse().find((s): s is Extract<SolutionStep, { action: string }> => "action" in s && s.down);',
      '    const dir = lastMove?.action ?? "right";',
      '    const opp = dir === "left" ? "right" : dir === "right" ? "left" : dir === "up" ? "down" : "up";',
      '    let t = (approach[approach.length - 1]?.at ?? 800) + 1600;',
      '    const extra: SolutionStep[] = [];',
      '    for (let i = 0; i < 6; i++) {',
      '      const a = i % 2 === 0 ? dir : opp;',
      '      extra.push({ at: t, action: a, down: true }, { at: t + 450, action: a, down: false });',
      '      t += 1900;',
      '    }',
      '    return [...approach, ...extra];',
      '  })(),',
      '  withinMs: 45_000,',
      '};',
      '',
    );
  } else if (hasLivesHud(plan)) {
    parts.push(
      'export const lose: LoseSpec = { steps: [], withinMs: 45_000 };',
      '',
    );
  }

  const content = parts.join('\n');
  ctx.workspace.write(GAME + SOLUTIONS, content, 'solutions-gen');
  ctx.emit('fileGenerated', { path: GAME + SOLUTIONS, bytes: Buffer.byteLength(content), step: 'solutions-gen' });
  ctx.emit('nodeProgress', { step: 'solutions-gen', status: 'done', levels: grids.length, applied: true, mode: 'continuous' });
  return { applied: true, reason: 'wrote solveTopDownGrid solutions', errors, levels: grids.length, mode: 'continuous' };
}

/**
 * Pick the right deterministic solver for the game that was actually generated.
 */
export async function step(input: { plan: GamePlan }, ctx: RunContext): Promise<SolutionsGenOutput> {
  const { plan } = input;
  const read = (rel: string) => ctx.workspace.read(rel.startsWith('src/') ? rel : GAME + rel);

  // Workspace wins over plan: if code grew a Board/tweenMs, never emit continuous holds.
  if (workspaceIsTileStep((p) => ctx.workspace.read(p))) {
    const tuning = extractTuningNav(read(TUNING) ?? '') ;
    const tweenMs = tuning?.tweenMs ?? 90;
    ctx.emit('nodeProgress', { step: 'solutions-gen', status: 'start', mode: 'board-bfs', tweenMs });
    return writeBoardBfsSolutions(ctx, plan, tweenMs);
  }

  if (isTileStepPlan(plan)) {
    // Plan says tile-step but Board not written yet — leave for LLM / later regen.
    return { applied: false, reason: 'tile-step plan but Board/tweenMs not in workspace yet', errors: [], levels: 0 };
  }

  if (!isContinuousTopDownPlan(plan)) {
    return { applied: false, reason: 'not a continuous top-down nav game', errors: [], levels: 0 };
  }

  if (!read(LEVELS) || !read(TUNING)) {
    return { applied: false, reason: 'levels.ts or tuning.ts missing', errors: [], levels: 0 };
  }

  return writeContinuousSolutions(ctx, plan);
}

/** Whether the code step should skip the LLM solutions call (pipeline writes them). */
export function solutionsHandledByPipeline(plan: GamePlan): boolean {
  return isContinuousTopDownPlan(plan) || isTileStepPlan(plan);
}
