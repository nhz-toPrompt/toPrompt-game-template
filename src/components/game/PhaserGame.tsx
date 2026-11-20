'use client';
import { useEffect, useRef } from 'react';

/** React ⇄ Phaser lifecycle. LOCKED. The only place React reaches Phaser (via dynamic import). */
export function PhaserGame() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | undefined;
    import('@/game/core/main').then(({ startGame }) => {
      if (cancelled || !host.current) return;          // React 19 Strict Mode: first mount is torn down
      destroy = startGame(host.current).destroy;
    }).catch((err) => console.error('[PhaserGame] failed to start', err));
    return () => { cancelled = true; destroy?.(); };
  }, []);
  return <div ref={host} className="game-canvas-host absolute inset-0" />;
}
