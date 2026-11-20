/**
 * Seeded PRNG for daily challenges and repeatable levels. LOCKED. No Phaser import.
 * Game code uses `this.rng` (BaseScene), never Math.random().
 */

/** FNV-1a 32-bit hash of a string. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface Rng {
  readonly seed: number;
  /** Float in [0, 1). */
  next(): number;
  /** Float in [min, max). */
  float(min: number, max: number): number;
  /** Integer in [min, max] (inclusive). */
  int(min: number, max: number): number;
  pick<T>(arr: readonly T[]): T;
  /** true with probability p (0..1). */
  chance(p: number): boolean;
  /** Shuffled copy (Fisher–Yates). */
  shuffle<T>(arr: readonly T[]): T[];
}

/** mulberry32 generator. */
export function createRng(seed: number | string): Rng {
  const s = typeof seed === 'string' ? hashString(seed) : seed >>> 0;
  let a = s;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng: Rng = {
    seed: s,
    next,
    float: (min, max) => min + next() * (max - min),
    int: (min, max) => {
      const lo = Math.ceil(Math.min(min, max));
      const hi = Math.floor(Math.max(min, max));
      return lo + Math.floor(next() * (hi - lo + 1));
    },
    pick: (arr) => {
      if (arr.length === 0) throw new Error('[rng] pick() on an empty array');
      return arr[Math.floor(next() * arr.length)];
    },
    chance: (p) => next() < p,
    shuffle: (arr) => {
      const out = arr.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
      }
      return out;
    },
  };
  return rng;
}

/** UTC `YYYY-MM-DD` — the daily-challenge seed. */
export function dailySeed(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

/** A fresh non-deterministic seed (the only sanctioned use of Math.random). */
export function randomSeed(): number {
  const buf = new Uint32Array(1);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(buf);
    return buf[0];
  }
  return (Math.random() * 0xffffffff) >>> 0;
}
