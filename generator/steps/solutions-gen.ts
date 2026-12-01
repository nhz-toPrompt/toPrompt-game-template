/**
 * Deterministic proof-of-play for top-down grid action games.
 * Replaces LLM-guessed hold durations with A* paths + speed/diagonalFactor math from core/solver.
 * Skipped for platformers, physics, turn-based Board puzzles, pointer/story.
 */
import { gridMarkers, solveTopDownGrid, solveTopDownLose } from '../../src/game/core/solver';
import type { SolutionStep } from '../../src/game/core/types';
import type { RunContext } from '../context';
import {
  extractGridsFromLevelsSource,
  extractTuningNav,
  isTopDownNavPlan,
  levelsLookTopDownNav,
} from '../level-geometry';
import type { CheckError, GamePlan } from '../schemas';

const GAME = 'src/game/';
const SOLUTIONS = 'data/solutions.ts';
const LEVELS = 'data/levels.ts';
const TUNING = 'data/tuning.ts';

export interface SolutionsGenOutput {
  applied: boolean;
  reason: string;
  errors: CheckError[];
  levels: number;
}

function hasLivesHud(plan: GamePlan): boolean {
  const LIVES = /\b(lives?|hearts?|shields?|health|hp)\b/i;
  return plan.config.hud.some((h) => h.format === 'hearts' || LIVES.test(h.key) || LIVES.test(h.label));
}

/** Choose objective order from grid markers + plan goal text (nodes vs crystal-gated portals). */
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
  if (hasN && hasP) return { objectiveChars: ['N', 'P'], interactChars: 'N' };
  if (crystalGate) return { objectiveChars: ['C', 'P'], interactChars: '' }; // overlap pickups
  if (hasG) return { objectiveChars: ['G'], interactChars: '' };
  if (hasP) return { objectiveChars: ['P'], interactChars: '' };
  if (hasN) return { objectiveChars: ['N'], interactChars: 'N' };
  return { objectiveChars: ['P'], interactChars: '' };
}

/**
 * When applicable, overwrite data/solutions.ts with solver-computed scripts.
 * Returns errors (unsolvable levels) that must fail checks — never a fake success.
 */
export async function step(input: { plan: GamePlan }, ctx: RunContext): Promise<SolutionsGenOutput> {
  const { plan } = input;
  if (!isTopDownNavPlan(plan)) {
    return { applied: false, reason: 'plan is not a zero-gravity top-down nav game', errors: [], levels: 0 };
  }
  const levelsSrc = ctx.workspace.read(GAME + LEVELS);
  const tuningSrc = ctx.workspace.read(GAME + TUNING);
  if (!levelsSrc || !tuningSrc) {
    return { applied: false, reason: 'levels.ts or tuning.ts missing', errors: [], levels: 0 };
  }
  // Tile-step / puzzle Board games must keep solveBfs solutions — never overwrite with continuous holds.
  if (ctx.workspace.read(GAME + 'entities/Board.ts')) {
    return { applied: false, reason: 'entities/Board.ts present — use solveBfs, not solveTopDownGrid', errors: [], levels: 0 };
  }
  if (!levelsLookTopDownNav(levelsSrc)) {
    return { applied: false, reason: 'levels.ts grids are not top-down S+(N|P|G) layouts', errors: [], levels: 0 };
  }
  const tuning = extractTuningNav(tuningSrc);
  if (!tuning) {
    return {
      applied: false,
      reason: 'could not read tileSize/speed from tuning.ts',
      errors: [{ file: GAME + TUNING, line: 1, rule: 'R16', message: 'top-down solutions need TUNING.world.tileSize (or tileSize) and player.speed' }],
      levels: 0,
    };
  }

  ctx.emit('nodeProgress', { step: 'solutions-gen', status: 'start', tileSize: tuning.tileSize, speed: tuning.speed });
  const grids = extractGridsFromLevelsSource(levelsSrc);
  const errors: CheckError[] = [];
  const ref: Array<{ n: number; steps: number; lastAt: number }> = [];
  const goalText = plan.design.content.levels.map((l) => `${l.goal} ${l.layout}`).join(' ') + ' ' + plan.design.coreLoop;
  const objectives = inferTopDownObjectives(grids[0]?.grid ?? [], goalText);

  for (const g of grids) {
    try {
      const steps = solveTopDownGrid({
        label: `level ${g.n}`,
        grid: g.grid,
        tileSize: tuning.tileSize,
        speed: tuning.speed,
        diagonalFactor: tuning.diagonalFactor,
        objectiveChars: objectives.objectiveChars,
        interactChars: objectives.interactChars,
      });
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
    return { applied: false, reason: 'one or more levels unsolvable', errors, levels: grids.length };
  }

  const loseImport = hasLivesHud(plan) ? ', solveTopDownLose' : '';
  const loseType = hasLivesHud(plan) ? 'LoseSpec, ' : '';
  const parts: string[] = [
    '/**',
    ' * Proof-of-play — pipeline-generated from LEVELS grids + TUNING via core/solver.solveTopDownGrid.',
    ' * Durations use path speed = speed (diagonal: speed * diagonalFactor * √2). Do not hand-time holds.',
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
    '    player?: { speed: number; diagonalFactor?: number };',
    '    speed?: number;',
    '  };',
    '  const tileSize = t.world?.tileSize ?? t.tileSize;',
    '  const speed = t.player?.speed ?? t.speed;',
    '  if (tileSize == null || speed == null) throw new Error("TUNING must define world.tileSize and player.speed");',
    '  const diagonalFactor = t.player?.diagonalFactor ?? 1 / Math.SQRT2;',
    '  return { tileSize, speed, diagonalFactor };',
    '}',
    '',
    `const OBJECTIVE_CHARS = ${JSON.stringify(objectives.objectiveChars)} as const;`,
    `const INTERACT_CHARS = ${JSON.stringify(objectives.interactChars)};`,
    '',
    'function solveLevel(n: number): SolutionStep[] {',
    '  const level = LEVELS[n - 1];',
    '  if (!level) throw new Error(`no LEVELS[${n - 1}]`);',
    '  const { tileSize, speed, diagonalFactor } = nav();',
    '  return solveTopDownGrid({',
    '    label: `level ${n}`,',
    '    grid: gridOf(level),',
    '    tileSize,',
    '    speed,',
    '    diagonalFactor,',
    '    objectiveChars: [...OBJECTIVE_CHARS],',
    '    interactChars: INTERACT_CHARS,',
    '  });',
    '}',
    '',
    'export const solutions: Record<number, SolutionStep[]> = Object.fromEntries(',
    '  LEVELS.map((_, i) => [i + 1, solveLevel(i + 1)]),',
    ');',
    '',
    "export const replaySeed = 'replay';",
    '',
    `/* reference at generation: objectives=${objectives.objectiveChars.join('→')} interact='${objectives.interactChars}' ${ref.map((r) => `L${r.n}:${r.steps}steps/${r.lastAt}ms`).join(', ')} */`,
    '',
  ];

  if (canLose) {
    parts.push(
      'export const lose: LoseSpec = {',
      '  steps: (() => {',
      '    const { tileSize, speed, diagonalFactor } = nav();',
      "    return solveTopDownLose({ label: 'lose', grid: gridOf(LEVELS[0]), tileSize, speed, diagonalFactor });",
      '  })(),',
      '  withinMs: 45_000,',
      '};',
      '',
    );
  } else if (hasLivesHud(plan)) {
    parts.push(
      '// No reachable hazard on level 1 for a lose path — fixer must place an enemy the player can walk into.',
      'export const lose: LoseSpec = { steps: [], withinMs: 45_000 };',
      '',
    );
  }

  const content = parts.join('\n');
  ctx.workspace.write(GAME + SOLUTIONS, content, 'solutions-gen');
  ctx.emit('fileGenerated', { path: GAME + SOLUTIONS, bytes: Buffer.byteLength(content), step: 'solutions-gen' });
  ctx.emit('nodeProgress', { step: 'solutions-gen', status: 'done', levels: grids.length, applied: true });
  return { applied: true, reason: 'wrote solveTopDownGrid solutions', errors, levels: grids.length };
}
