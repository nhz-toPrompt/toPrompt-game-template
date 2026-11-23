import { defineGame } from '@/game/core/configSchema';
import { LEVELS } from './data/levels';
import { TUNING } from './data/tuning';

export const gameConfig = defineGame({
  id: 'dune-rider',
  title: 'Dune Rider',
  tagline: 'Throttle, lean and flip your dirt bike across the desert to the finish gate.',
  style: 'physics',
  orientation: 'landscape',
  pixelArt: false,
  physics: { engine: 'matter', gravityY: TUNING.gravity },
  controls: {
    scheme: 'dpad',
    hint: '→ gas · ← brake · ↑ lean back · ↓ lean forward',
    touchHint: '▶ gas · ◀ brake · ▲▼ lean',
  },
  hud: [
    { key: 'score', label: 'Score', format: 'number' },
    { key: 'time', label: 'Time', format: 'time' },
    { key: 'flips', label: 'Flips', format: 'number' },
    { key: 'hearts', label: 'Lives', format: 'hearts', max: TUNING.hearts },
  ],
  startScene: 'Ride',
  levels: LEVELS.length,
  theme: { background: '#3d8fd6', primary: '#ff7a1a', accent: '#16a5a0', text: '#ffffff', font: 'rounded' },
  features: { localLeaderboard: true, dailyChallenge: false },
});
