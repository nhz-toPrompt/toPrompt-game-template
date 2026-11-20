/**
 * Automatic quality control. LOCKED.
 * - Canvas renderer starts at 'low'.
 * - Every 500 ms read game.loop.actualFps; 4 samples in a row below 50 while 'high' → 'low' (never back up).
 * - The player's Settings → Quality (auto/high/low) overrides the automatic choice.
 */
import type * as Phaser from 'phaser';
import type { Quality } from './types';
import { EventBus } from './EventBus';
import { settings } from './settings';

const SAMPLE_MS = 500;
const LOW_FPS = 50;
const SAMPLES_TO_DROP = 4;
const WARMUP_SAMPLES = 4; // ignore the first 2 s (JIT, texture uploads)

export function startQualityMonitor(game: Phaser.Game): () => void {
  const renderer = game.registry.get('renderer') as string;
  let auto: Quality = renderer === 'canvas' ? 'low' : 'high';
  let lowCount = 0;
  let samples = 0;

  const apply = () => {
    const pref = settings.get().quality;
    const effective: Quality = pref === 'auto' ? auto : pref;
    if (game.registry.get('quality') !== effective) {
      game.registry.set('quality', effective);
      EventBus.emit('quality-changed', effective);
    }
  };
  apply();

  const timer = window.setInterval(() => {
    if (!game.loop.running || document.visibilityState !== 'visible') { lowCount = 0; return; }
    samples++;
    if (samples <= WARMUP_SAMPLES || auto === 'low') return;
    lowCount = game.loop.actualFps < LOW_FPS ? lowCount + 1 : 0;
    if (lowCount >= SAMPLES_TO_DROP) {
      auto = 'low';
      apply();
    }
  }, SAMPLE_MS);

  const unsub = settings.subscribe(apply);
  return () => { window.clearInterval(timer); unsub(); };
}
