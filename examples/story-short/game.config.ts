import { defineGame } from '@/game/core/configSchema';
import { TUNING } from './data/tuning';

export const gameConfig = defineGame({
  id: 'lantern-keeper',
  title: 'The Lantern Keeper',
  tagline: 'A storm, a dark lighthouse, and one night to make it right. A five-minute branching tale.',
  style: 'story',
  orientation: 'landscape',
  physics: { engine: 'none' },
  controls: {
    scheme: 'none',
    hint: 'Read, then choose · Space or Enter to continue',
    touchHint: 'Read, then choose · tap to continue',
  },
  hud: [
    { key: 'place', label: 'Place', format: 'text' },
    { key: 'courage', label: 'Courage', format: 'bar', max: TUNING.courageMax },
    { key: 'items', label: 'Carrying', format: 'text' },
  ],
  startScene: 'Harbor',
  theme: { background: '#11131f', primary: '#f2c14e', accent: '#9cc4e4', text: '#f5f1e6', font: 'sans' },
  features: { localLeaderboard: true },
});
