'use client';
/** Small shell hooks. LOCKED. */
import { useEffect, useSyncExternalStore } from 'react';
import { settings, type GameSettings } from '@/game/core/settings';

function mediaStore(query: string) {
  return {
    subscribe(cb: () => void) {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', cb);
      return () => mql.removeEventListener('change', cb);
    },
    get: () => window.matchMedia(query).matches,
  };
}

const coarse = mediaStore('(pointer: coarse)');

/** True on touch-first devices. Drives touch controls and "Tap" wording. */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(coarse.subscribe, coarse.get, () => false);
}

/** Live player settings (sound, music, quality, reduced motion). */
export function useSettings(): GameSettings {
  useEffect(() => { void settings.load(); }, []);
  return useSyncExternalStore(
    (cb) => settings.subscribe(() => cb()),
    () => settings.get(),
    () => settings.get(),
  );
}

/** Pick touch or keyboard wording. */
export function useHint() {
  const isTouch = useCoarsePointer();
  return (keyboard: string, touch: string) => (isTouch ? touch : keyboard);
}

/** Readable foreground (near-black or white) for a hex background. */
export function readableOn(hex: string): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.45 ? '#0b0b0f' : '#ffffff';
}
