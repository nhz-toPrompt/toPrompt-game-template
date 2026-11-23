/**
 * Level solution, replayed by __GAME_DEBUG__.replay (pnpm replay / the generator playtest).
 * The path to the best ending ("end_best"): oil from Maro, the tinderbox, the Moth's lens tip.
 * One step per dialog in story order: a choice id, or '' to continue a dialog without choices.
 * A choice step waits for its dialog to open, so travel fades between locations don't break it.
 */
import type { SolutionStep } from '@/game/core/types';

const PATH = [
  '',          // start
  'yes',       // ilse: "I'll do it."
  '',          // ilse_yes
  'help',      // square: help Maro tie down his boat
  '',          // maro_help
  '',          // maro_gift (oil)
  '',          // harbor_leave → Forest
  'fireflies', // forest
  'take',      // hollow (tinderbox)
  '',          // tinder
  'cave',      // fork → Cave
  '',          // cave
  'brave',     // moth (lens tip)
  '',          // moth_brave
  '',          // cave_exit → Lighthouse
  '',          // arrive
  '',          // lantern
  '',          // light_full
  '',          // end_best → gameOver({ won: true })
];

export const solutions: Record<number, SolutionStep[]> = {
  1: PATH.map((choice, i) => ({ at: 400 + i * 250, choice })),
};
