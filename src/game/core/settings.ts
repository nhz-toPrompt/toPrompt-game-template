/**
 * Player settings (sound, music, quality, reduced motion). LOCKED. No Phaser import.
 * Single source of truth shared by the shell (Settings dialog, mute button) and the game
 * (soundSynth, quality monitor, fx). Persisted through storage.setSetting.
 */
import { storage } from './storage';

export type QualitySetting = 'auto' | 'high' | 'low';
export interface GameSettings {
  muted: boolean;          // "Sound" toggle (inverse)
  music: boolean;
  quality: QualitySetting;
  reducedMotion: boolean;  // disables shake, flash and hitStop
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

const defaults = (): GameSettings => ({ muted: false, music: true, quality: 'auto', reducedMotion: prefersReducedMotion() });

type Listener = (s: GameSettings, changed: keyof GameSettings | null) => void;

let current: GameSettings = defaults();
let loading: Promise<GameSettings> | null = null;
const listeners = new Set<Listener>();

function notify(changed: keyof GameSettings | null) {
  listeners.forEach((l) => {
    try { l(current, changed); } catch (err) { console.error('[settings] listener failed', err); }
  });
}

export const settings = {
  /** Current values (defaults until load() resolves). */
  get(): GameSettings {
    return current;
  },
  /** Load persisted values once; later calls return the same promise. */
  load(): Promise<GameSettings> {
    if (!loading) {
      loading = (async () => {
        const d = defaults();
        const next: GameSettings = {
          muted: await storage.getSetting('muted', d.muted),
          music: await storage.getSetting('music', d.music),
          quality: await storage.getSetting<QualitySetting>('quality', d.quality),
          reducedMotion: await storage.getSetting('reducedMotion', d.reducedMotion),
        };
        if (!['auto', 'high', 'low'].includes(next.quality)) next.quality = 'auto';
        current = next;
        notify(null);
        return current;
      })();
    }
    return loading;
  },
  set<K extends keyof GameSettings>(key: K, value: GameSettings[K]): void {
    if (current[key] === value) return;
    current = { ...current, [key]: value };
    void storage.setSetting(key, value);
    notify(key);
  },
  /** Subscribe to changes; returns an unsubscribe function. */
  subscribe(fn: Listener): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Back to defaults in memory (call after storage.clear()). */
  reset(): void {
    current = defaults();
    notify(null);
  },
};
