import { defineGame } from '@/game/core/configSchema';
import { TUNING } from './data/tuning';

export const gameConfig = defineGame({
  id: 'sunny-hop',
  title: 'Sunny Hop',
  tagline: 'Run, stomp and collect your way to the flag.',
  style: 'action',
  orientation: 'landscape',
  pixelArt: false,
  physics: { engine: 'arcade', gravityY: TUNING.gravity },
  controls: {
    scheme: 'dpad+1',
    hint: '← → or A D to move · Space / ↑ to jump',
    touchHint: '◀ ▶ to move · Ⓐ to jump',
  },
  hud: [
    { key: 'score', label: 'Score', format: 'number' },
    { key: 'coins', label: 'Coins', format: 'text' },
    { key: 'hearts', label: 'Lives', format: 'hearts', max: TUNING.player.hearts },
  ],
  startScene: 'Game',
  levels: 2,
  theme: { background: '#10162f', primary: '#e94560', accent: '#ffd166', text: '#ffffff', font: 'rounded' },
  features: { localLeaderboard: true, dailyChallenge: false },
});
