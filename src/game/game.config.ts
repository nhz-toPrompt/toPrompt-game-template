import { defineGame } from './core/configSchema';

export const gameConfig = defineGame({
  id: 'starter',
  title: 'Starter',
  style: 'action',
  orientation: 'landscape',
  physics: { engine: 'none' },
  controls: { scheme: 'none', hint: '' },
  hud: [],
  startScene: 'Main',
  theme: { background: '#0b1020', primary: '#7c9cff', accent: '#ffd166', text: '#ffffff' },
});
