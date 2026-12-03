/**
 * Deterministic proof-of-play:
 *  - Continuous top-down (velocity): solveTopDownGrid from grids + speed
 *  - Tile-step / Board games: solveBfs + keySteps (never continuous holds)
 * Never apply the continuous solver to a Board/tweenMs game — that was the Astro Quest timeout cause.
 */
import { gridMarkers, solveTopDownSteer, solveTopDownSteerLose } from '../../src/game/core/solver';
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

/** Choose objective order & hazard chars from grid markers, plan goal text, and optional level/scene legend. */
export function inferTopDownObjectives(grid: string[], goalText: string, extraContext = ''): {
  objectiveChars: string[];
  interactChars: string;
  hazardChars: string;
} {
  const m = gridMarkers(grid, 'SNPACGEXTHQMFKR');
  const ctxText = `${goalText}\n${extraContext}`;
  const hasN = (m.N?.length ?? 0) > 0;
  const hasP = (m.P?.length ?? 0) > 0;
  const hasC = (m.C?.length ?? 0) > 0;
  const hasK = (m.K?.length ?? 0) > 0;
  const hasG = (m.G?.length ?? 0) > 0;
  const hasE = (m.E?.length ?? 0) > 0;
  const hasX = (m.X?.length ?? 0) > 0;
  const hasF = (m.F?.length ?? 0) > 0;
  const hasM = (m.M?.length ?? 0) > 0;

  const eIsExit = hasE && (
    /\bE\b[^\n]{0,40}\b(exit|portal|escape|warp|goal)\b/i.test(ctxText)
    || /ch\s*===?\s*['"]E['"][\s\S]{0,120}(?:portal|exit|levelComplete)/i.test(ctxText)
    || ((m.E?.length ?? 0) === 1 && !hasP && !hasG && !/\bE\b[^\n]{0,30}\b(enemy|enemies|alien|hazard|crawler|mob)\b/i.test(ctxText))
  );
  const xIsExit = hasX && !eIsExit && (
    /\bX\b[^\n]{0,40}\b(exit|portal|escape|warp|goal)\b/i.test(ctxText)
    || (!hasP && !hasG && (m.X?.length ?? 0) === 1)
  );
  const pIsPad = hasP && (
    eIsExit || xIsExit
    || /\bP\b[^\n]{0,40}\b(pad|plate|switch|button|beacon)\b/i.test(ctxText)
    || /pressure.?pad|padGroup|stepOnPad/i.test(ctxText)
  );
  const gIsGate = hasG && (eIsExit || xIsExit);

  const objectiveChars: string[] = [];
  if (hasC && !/\bC\b[^\n]{0,30}\b(crawler|enemy|alien|hazard)\b/i.test(ctxText)) objectiveChars.push('C');
  if (hasK && /\bK\b[^\n]{0,30}\bkey\b/i.test(ctxText)) objectiveChars.push('K');
  if (hasN) objectiveChars.push('N');
  if (pIsPad) objectiveChars.push('P');

  if (eIsExit) objectiveChars.push('E');
  else if (xIsExit) objectiveChars.push('X');
  else if (hasP) objectiveChars.push('P');
  else if (hasG && !gIsGate) objectiveChars.push('G');

  if (objectiveChars.length === 0 && hasG) objectiveChars.push('G');
  if (objectiveChars.length === 0) objectiveChars.push('P');

  let hazardChars = 'AHQ';
  if (!eIsExit) hazardChars += 'E';
  if (hasF && (/\bF\b[^\n]{0,40}\b(floater|enemy|alien|drone|creature|hazard|mob|slime)\b/i.test(ctxText) || !objectiveChars.includes('F'))) hazardChars += 'F';
  if (hasM && /\bM\b[^\n]{0,40}\b(monster|enemy|alien|mob|boss)\b/i.test(ctxText)) hazardChars += 'M';

  return { objectiveChars, interactChars: hasN ? 'N' : '', hazardChars };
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
  const goalText = plan.design.content.levels.map((l) => `${l.goal} ${l.layout}`).join(' ');
  const sceneText = ctx.workspace.list(GAME + 'scenes/').map((p) => ctx.workspace.read(p) ?? '').join('\n');
  const legendContext = `${plan.design.coreLoop}\n${levelsSrc}\n${sceneText}`;
  const inferred = grids.map((g) => inferTopDownObjectives(g.grid, goalText, legendContext));
  const loseHazards = inferred[0]?.hazardChars ?? 'AEHQ';

  for (let i = 0; i < grids.length; i++) {
    const g = grids[i]!;
    try {
      const { objectiveChars, interactChars, hazardChars } = inferred[i]!;
      const baseOpts = {
        label: `level ${g.n}`,
        grid: g.grid,
        tileSize: tuning.tileSize,
        speed: tuning.speed,
        diagonalFactor: tuning.diagonalFactor,
        objectiveChars,
        interactChars,
      };
      // Prefer routing around enemy/hazard tiles so static reachability checks respect guarded rooms,
      // falling back to '#' only if an enemy sits directly in a doorway (which closed-loop combat clears with action1).
      let steps: SolutionStep[];
      try {
        steps = solveTopDownSteer({ ...baseOpts, solidChars: `#${hazardChars}`, hazardChars });
      } catch {
        steps = solveTopDownSteer({ ...baseOpts, hazardChars });
      }
      const timeoutAt = steps[0] && 'steer' in steps[0] ? (steps[0].steer.timeoutMs ?? 30_000) : 30_000;
      ref.push({ n: g.n, steps: steps.length, lastAt: timeoutAt });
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
      solveTopDownSteerLose({
        label: 'lose',
        grid: grids[0].grid,
        tileSize: tuning.tileSize,
        speed: tuning.speed,
        diagonalFactor: tuning.diagonalFactor,
        hazardChars: loseHazards,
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

  const loseImport = canLose || hasLivesHud(plan) ? ', solveTopDownSteerLose' : '';
  const loseType = hasLivesHud(plan) ? 'LoseSpec, ' : '';
  const levelSpecsJson = JSON.stringify(inferred);
  const parts: string[] = [
    '/**',
    ' * Proof-of-play — closed-loop top-down navigation & live combat via solveTopDownSteer.',
    ' * Validates reachability in Node (R14) and steers dynamically from live scene telemetry during replay',
    ' * (handles knockback, patrols, chase aggro, projectile evasion, and action1 combat).',
    ' */',
    `import { solveTopDownSteer${loseImport} } from '@/game/core/solver';`,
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
    '  if (t.player?.tweenMs) throw new Error("tweenMs set: use Board solveBfs, not solveTopDownSteer");',
    '  const tileSize = t.world?.tileSize ?? t.tileSize;',
    '  const speed = t.player?.speed ?? t.speed;',
    '  if (tileSize == null || speed == null) throw new Error("TUNING must define world.tileSize and player.speed");',
    '  const diagonalFactor = t.player?.diagonalFactor ?? 1 / Math.SQRT2;',
    '  return { tileSize, speed, diagonalFactor };',
    '}',
    '',
    `const LEVEL_OBJECTIVES: Array<{ objectiveChars: string[]; interactChars: string; hazardChars: string }> = ${levelSpecsJson};`,
    '',
    'function solveLevel(n: number): SolutionStep[] {',
    '  const level = LEVELS[n - 1];',
    '  if (!level) throw new Error(`no LEVELS[${n - 1}]`);',
    '  const { tileSize, speed, diagonalFactor } = nav();',
    '  const grid = gridOf(level);',
    '  const spec = LEVEL_OBJECTIVES[n - 1] ?? LEVEL_OBJECTIVES[0] ?? { objectiveChars: ["P"], interactChars: "", hazardChars: "AEHQ" };',
    '  return solveTopDownSteer({ label: `level ${n}`, grid, tileSize, speed, diagonalFactor, ...spec });',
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
      `    return solveTopDownSteerLose({ label: 'lose', grid: gridOf(LEVELS[0]), tileSize, speed, diagonalFactor, hazardChars: ${JSON.stringify(loseHazards)} });`,
      '  })(),',
      '  withinMs: 60_000,',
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
  return { applied: true, reason: 'wrote solveTopDownSteer solutions', errors, levels: grids.length, mode: 'continuous' };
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
