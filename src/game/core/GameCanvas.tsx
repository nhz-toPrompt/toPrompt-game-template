'use client';
/**
 * The Phaser host element. LOCKED.
 * Loaded lazily by components/game/PhaserGame.tsx (next/dynamic → never in the server or initial bundle).
 *
 * This module imports startGame statically, so it is the React Refresh boundary for every game file:
 * editing a scene/entity/data/art file re-evaluates main.ts → `startGame` is a new function → the effect
 * re-runs → the old game is destroyed and a fresh one boots in the same element (still one canvas).
 */
import { useEffect, useRef } from 'react';
import { startGame } from './main';

export function GameCanvas() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const { destroy } = startGame(host.current);
    return destroy;
  }, [host, startGame]); // eslint-disable-line react-hooks/exhaustive-deps -- startGame identity changes on hot reload
  return <div ref={host} className="game-canvas-host absolute inset-0" />;
}
