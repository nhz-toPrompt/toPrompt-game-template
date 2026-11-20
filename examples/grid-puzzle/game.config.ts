import { defineGame } from '@/game/core/configSchema';
import { LEVELS } from './data/levels';

export const gameConfig = defineGame({
  id: 'crate-shift',
  title: 'Crate Shift',
  tagline: 'Push every crate onto a target. Think before you shove.',
  style: 'grid',
  orientation: 'portrait',
  physics: { engine: 'none' },
  controls: {
    scheme: 'swipe',
    hint: 'Arrows / WASD move · Z undo · X restart level',
    touchHint: 'Swipe to move · ↶ undo · ⟲ restart level',
  },
  hud: [
    { key: 'level', label: 'Level', format: 'number' },
    { key: 'moves', label: 'Moves', format: 'number' },
  ],
  startScene: 'Puzzle',
  levels: LEVELS.length,
  theme: { background: '#141c33', primary: '#7cc6fe', accent: '#ffd166', text: '#f4f7ff', font: 'rounded' },
  features: { localLeaderboard: true, dailyChallenge: false },
});
