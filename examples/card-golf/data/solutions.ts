/**
 * Level solution, replayed by __GAME_DEBUG__.replay (pnpm replay / the generator playtest).
 * The deal is seeded (replaySeed) so it is the same every time; this tap sequence clears it. Found by a
 * depth-first search over the real deal read from the running scene (plays before draws).
 * Each tap = pointer down + up at the card (or stock) in world coordinates; the deal animation ends ~1.9 s in.
 */
import type { SolutionStep } from '@/game/core/types';

export const replaySeed = 'replay';

const START_MS = 2600;
const TAP_MS = 330;
const TAPS: Array<[number, number]> = [[168,438],[360,438],[264,438],[72,438],[210,1010],[648,438],[72,394],[264,394],[210,1010],[456,438],[552,438],[210,1010],[72,350],[168,394],[648,394],[210,1010],[456,394],[360,394],[456,350],[210,1010],[456,306],[210,1010],[360,350],[210,1010],[456,262],[72,306],[552,394],[264,350],[360,306],[648,350],[360,262],[210,1010],[210,1010],[72,262],[264,306],[168,350],[648,306],[552,350],[210,1010],[552,306],[210,1010],[168,306],[168,262],[264,262],[552,262],[648,262]];

export const solutions: Record<number, SolutionStep[]> = {
  1: TAPS.flatMap(([x, y], i) => {
    const at = START_MS + i * TAP_MS;
    return [{ at, pointer: { x, y, kind: 'down' as const } }, { at: at + 40, pointer: { x, y, kind: 'up' as const } }];
  }),
};
