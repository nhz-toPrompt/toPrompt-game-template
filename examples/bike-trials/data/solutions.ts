/**
 * Level solutions and the lose script, replayed by __GAME_DEBUG__.replay (pnpm replay / the generator playtest).
 * Worked out from the tracks and checked with open-loop replays: holding the gas clears every track (10–16 s; the
 * kickers and rocks are tuned so the bike lands on its wheels without leaning). Matter physics varies slightly
 * between runs, so the playtest gives physics games 3 attempts.
 * Lose: gas + lean back from the start loops the bike over backwards (the helmet hits the sand) after each respawn,
 * three crashes in about 8 s.
 */
import type { SolutionStep } from '@/game/core/types';

type Action = 'right' | 'left' | 'up' | 'down';
const hold = (action: Action, from: number, to: number): SolutionStep[] => [
  { at: from, action, down: true },
  { at: to, action, down: false },
];

export const solutions: Record<number, SolutionStep[]> = {
  1: hold('right', 500, 20000),
  2: hold('right', 500, 24000),
  3: hold('right', 500, 26000),
};

export const lose: { steps: SolutionStep[]; withinMs: number } = {
  steps: [{ at: 500, action: 'right', down: true }, { at: 600, action: 'up', down: true }, { at: 9000, action: 'right', down: false }, { at: 9000, action: 'up', down: false }],
  withinMs: 20000,
};
