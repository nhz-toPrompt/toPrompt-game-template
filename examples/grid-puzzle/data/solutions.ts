/**
 * Level solutions, replayed by __GAME_DEBUG__.replay (pnpm replay / the generator playtest).
 * Optimal move sequences from a BFS solver: one key press per move, 170 ms of game time apart
 * (a move tweens for TUNING.moveMs = 90 ms).
 */
import type { SolutionStep } from '@/game/core/types';

const START_MS = 600;
const STEP_MS = 170;

function moves(dirs: string): SolutionStep[] {
  return dirs.split(' ').flatMap((d, i) => {
    const action = d as 'left' | 'right' | 'up' | 'down';
    const at = START_MS + i * STEP_MS;
    return [{ at, action, down: true }, { at: at + 50, action, down: false }];
  });
}

export const solutions: Record<number, SolutionStep[]> = {
  1: moves('right right'),
  2: moves('right up down right right'),
  3: moves('up right right down down right down left up up up up right down down down left up up left left up left left down right right'),
};
