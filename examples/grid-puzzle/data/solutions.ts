/**
 * Level solutions, replayed by __GAME_DEBUG__.replay (pnpm replay / the generator playtest).
 * Computed, never hand-worked: a breadth-first search over the game's own rules (entities/Board.ts) finds the
 * shortest move list for every level; keySteps turns it into one key press per move. If a level change makes
 * it unsolvable, importing this file throws and check:game (R14) reports which level.
 */
import { keySteps, solveBfs } from '@/game/core/solver';
import type { SolutionStep } from '@/game/core/types';
import { Board, type Dir } from '../entities/Board';
import { LEVELS } from './levels';
import { TUNING } from './tuning';

const DIRS: readonly Dir[] = ['left', 'right', 'up', 'down'];

function solve(level: number): SolutionStep[] {
  const moves = solveBfs({
    label: `level ${level}`,
    start: new Board(LEVELS[level - 1].rows),
    moves: DIRS,
    next: (b, dir) => {
      const c = b.clone();
      return c.move(dir).moved ? c : null;
    },
    isGoal: (b) => b.solved,
    key: (b) => b.key(),
  });
  // A move tweens for TUNING.moveMs; press every moveMs + 80 ms so each one finishes first.
  return keySteps(moves, { startMs: 600, gapMs: TUNING.moveMs + 80 });
}

export const solutions: Record<number, SolutionStep[]> = Object.fromEntries(LEVELS.map((_, i) => [i + 1, solve(i + 1)]));
