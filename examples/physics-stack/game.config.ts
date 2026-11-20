import { defineGame } from '@/game/core/configSchema';
import { LEVELS } from './data/levels';
import { TUNING } from './data/tuning';

export const gameConfig = defineGame({
  id: 'idol-toppler',
  title: 'Idol Toppler',
  tagline: 'Grab a stone, fling it, and knock every golden idol over.',
  style: 'physics',
  orientation: 'landscape',
  physics: { engine: 'matter', gravityY: TUNING.gravity },
  controls: {
    scheme: 'pointer',
    hint: 'Drag the stone and release to throw — the faster the drag, the harder the throw',
    touchHint: 'Drag the stone and let go to throw',
  },
  hud: [
    { key: 'level', label: 'Level', format: 'number' },
    { key: 'stones', label: 'Stones', format: 'number' },
    { key: 'idols', label: 'Idols', format: 'text' },
    { key: 'score', label: 'Score', format: 'number' },
  ],
  startScene: 'Stack',
  levels: LEVELS.length,
  theme: { background: '#1d2b44', primary: '#f2c14e', accent: '#e63946', text: '#ffffff', font: 'rounded' },
});
