/**
 * window.__GAME_DEBUG__ — read by the smoke test and handy in the sandbox. LOCKED. Always on (cheap).
 */
import type * as Phaser from 'phaser';
import { EventBus } from './EventBus';
import type { GameStatus, Quality, RendererKind } from './types';
import { gameConfig } from '../game.config';
import { sound } from './soundSynth';
import { createReplayApi, type ReplayApi } from './replay';

export interface GameDebug {
  game: string;
  scheme: string;
  renderer: RendererKind;
  quality: Quality;
  renderScale: number;
  refreshRate: number;
  fps: number;
  status: GameStatus;
  stats: Record<string, string | number>;
  events: Record<string, number>;
  lastError: string | null;
  canvases: () => number;
  /** AudioContext state: 'none' until the first gesture, then 'running'. */
  audio: () => string;
  /** Dev/test builds only: start a level directly; replay a level solution on the game clock. */
  startLevel?: ReplayApi['startLevel'];
  replay?: ReplayApi['replay'];
  inspect?: ReplayApi['inspect'];
  input?: ReplayApi['input'];
  scene?: ReplayApi['scene'];
  pointer?: ReplayApi['pointer'];
}

declare global {
  interface Window { __GAME_DEBUG__?: GameDebug }
}

export function installDebug(game: Phaser.Game): () => void {
  const dbg: GameDebug = {
    game: gameConfig.id,
    scheme: gameConfig.controls.scheme,
    renderer: game.registry.get('renderer'),
    quality: game.registry.get('quality'),
    renderScale: game.registry.get('renderScale'),
    refreshRate: game.registry.get('refreshRate') ?? 60,
    fps: 0,
    status: 'loading',
    stats: {},
    events: {},
    lastError: null,
    canvases: () => document.querySelectorAll('canvas').length,
    audio: () => sound.state,
  };
  if (process.env.NODE_ENV !== 'production') Object.assign(dbg, createReplayApi(game));
  window.__GAME_DEBUG__ = dbg;

  // Count every EventBus event by name.
  const bus = EventBus as unknown as { emit: (event: string, ...args: unknown[]) => void };
  const hadOwn = Object.prototype.hasOwnProperty.call(bus, 'emit');
  const originalEmit = bus.emit;
  bus.emit = function (this: unknown, event: string, ...args: unknown[]) {
    dbg.events[event] = (dbg.events[event] ?? 0) + 1;
    if (event === 'status') dbg.status = args[0] as GameStatus;
    if (event === 'quality-changed') dbg.quality = args[0] as Quality;
    if (event === 'stat') {
      const p = args[0] as { key?: string; value?: string | number } | undefined;
      if (p?.key !== undefined) dbg.stats[p.key] = p.value!;
    }
    if (event === 'start-level' || event === 'start-game' || event === 'restart-game' || event === 'ready') dbg.stats = {};
    originalEmit.call(this, event, ...args);
  };

  const onRegistry = (_parent: unknown, key: string, value: unknown) => {
    if (key === 'quality') dbg.quality = value as Quality;
    if (key === 'refreshRate') dbg.refreshRate = value as number;
  };
  game.registry.events.on('changedata', onRegistry);
  game.registry.events.on('setdata', onRegistry);

  const timer = window.setInterval(() => { dbg.fps = Math.round(game.loop.actualFps * 10) / 10; }, 500);

  const onError = (e: ErrorEvent) => { dbg.lastError = e.message || String(e.error); };
  const onRejection = (e: PromiseRejectionEvent) => {
    const r = e.reason as { message?: string } | undefined;
    dbg.lastError = r?.message ?? String(e.reason);
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);

  return () => {
    window.clearInterval(timer);
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    game.registry.events.off('changedata', onRegistry);
    game.registry.events.off('setdata', onRegistry);
    if (hadOwn) bus.emit = originalEmit;
    else delete (bus as { emit?: unknown }).emit;
    if (window.__GAME_DEBUG__ === dbg) delete window.__GAME_DEBUG__;
  };
}
