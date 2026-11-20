'use client';
import dynamic from 'next/dynamic';

/**
 * React ⇄ Phaser lifecycle. LOCKED.
 * The only way React reaches Phaser: a dynamic import (client only), so Phaser never enters the server or
 * initial bundle. GameCanvas creates exactly one game per mount (Strict Mode safe) and swaps it on hot reload.
 */
const GameCanvas = dynamic(() => import('@/game/core/GameCanvas').then((m) => m.GameCanvas), {
  ssr: false,
  loading: () => <div className="game-canvas-host absolute inset-0" />,
});

export function PhaserGame() {
  return <GameCanvas />;
}
