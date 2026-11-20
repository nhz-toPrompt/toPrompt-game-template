/**
 * Local persistence. LOCKED. No Phaser import.
 * Async API from day one: the cloud-save add-on will swap the implementation, not the call sites.
 * SSR-safe and never throws (private mode, quota, disabled storage all degrade to "nothing saved").
 */
import { gameConfig } from '../game.config';
import type { Stats } from './types';

export interface ScoreEntry { score: number; at: number; stats?: Stats }
export interface GameStorage {
  getBest(): Promise<number>;
  submitScore(entry: Omit<ScoreEntry, 'at'>): Promise<{ rank: number | null; isBest: boolean; at: number }>;
  getTop(n?: number): Promise<ScoreEntry[]>;        // local top N, default 5
  load<T>(slot: string): Promise<T | null>;
  save<T>(slot: string, data: T): Promise<void>;
  getSetting<T>(key: string, fallback: T): Promise<T>;
  setSetting<T>(key: string, value: T): Promise<void>;
  /** Remove every key of this game (scores, saves, settings). */
  clear(): Promise<void>;
}

const KEEP_TOP = 10;

function ls(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage ?? null;
  } catch {
    return null; // SecurityError when storage is disabled
  }
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = ls()?.getItem(key);
    if (raw == null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    ls()?.setItem(key, JSON.stringify(value));
  } catch {
    /* quota / private mode: ignore */
  }
}

export function createLocalStorage(gameId: string): GameStorage {
  const k = (s: string) => `tp:${gameId}:${s}`;
  // In-memory mirror so a run still has a best score/top list when localStorage is unavailable.
  let memScores: ScoreEntry[] | null = null;

  const scores = (): ScoreEntry[] => {
    const fromDisk = read<ScoreEntry[] | null>(k('scores'), null);
    if (Array.isArray(fromDisk)) return fromDisk.filter((e) => e && typeof e.score === 'number');
    return memScores ?? [];
  };

  return {
    async getBest() {
      const top = scores();
      return top.length ? top[0].score : 0;
    },
    async submitScore(entry) {
      const at = Date.now();
      const list = scores();
      const prevBest = list.length ? list[0].score : 0;
      const item: ScoreEntry = { score: entry.score, at, stats: entry.stats };
      const next = [...list, item].sort((a, b) => b.score - a.score || a.at - b.at).slice(0, KEEP_TOP);
      memScores = next;
      write(k('scores'), next);
      const idx = next.indexOf(item);
      return { rank: idx >= 0 ? idx + 1 : null, isBest: entry.score > 0 && entry.score > prevBest, at };
    },
    async getTop(n = 5) {
      return scores().slice(0, n);
    },
    async load<T>(slot: string) {
      return read<T | null>(k(`save:${slot}`), null);
    },
    async save<T>(slot: string, data: T) {
      write(k(`save:${slot}`), data);
    },
    async getSetting<T>(key: string, fallback: T) {
      return read<T>(k(`setting:${key}`), fallback);
    },
    async setSetting<T>(key: string, value: T) {
      write(k(`setting:${key}`), value);
    },
    async clear() {
      memScores = null;
      const store = ls();
      if (!store) return;
      try {
        const prefix = `tp:${gameId}:`;
        const keys: string[] = [];
        for (let i = 0; i < store.length; i++) {
          const key = store.key(i);
          if (key && key.startsWith(prefix)) keys.push(key);
        }
        keys.forEach((key) => store.removeItem(key));
      } catch {
        /* ignore */
      }
    },
  };
}

export const storage: GameStorage = createLocalStorage(gameConfig.id);
