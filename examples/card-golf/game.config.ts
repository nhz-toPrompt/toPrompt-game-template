import { defineGame } from '@/game/core/configSchema';

export const gameConfig = defineGame({
  id: 'golf-solitaire',
  title: 'Golf Solitaire',
  tagline: 'Clear the table one rank up or down. Build streaks for big scores.',
  style: 'pointer',
  orientation: 'portrait',
  physics: { engine: 'none' },
  controls: {
    scheme: 'pointer',
    hint: 'Click a card one rank above or below the pile · click the stock to draw',
    touchHint: 'Tap a card one rank above or below the pile · tap the stock to draw',
  },
  hud: [
    { key: 'cards', label: 'Cards left', format: 'number' },
    { key: 'streak', label: 'Streak', format: 'number' },
  ],
  startScene: 'Golf',
  theme: { background: '#0b2a1e', primary: '#ffd166', accent: '#ff8fab', text: '#f2fff8', font: 'sans' },
  features: { localLeaderboard: true, dailyChallenge: true },
});
