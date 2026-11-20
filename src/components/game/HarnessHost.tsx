'use client';
import dynamic from 'next/dynamic';

/** Dev-only: hosts a foundation harness scene (Phaser via dynamic import, like PhaserGame). LOCKED. */
const HarnessCanvas = dynamic(() => import('@/game/core/dev/HarnessCanvas').then((m) => m.HarnessCanvas), { ssr: false });

export function HarnessHost({ name }: { name: string }) {
  return (
    <div className="fixed inset-0 bg-black">
      <div className="relative mx-auto" style={{ width: 'min(100vw, calc(100dvh * 16 / 9))', aspectRatio: '16 / 9' }}>
        <HarnessCanvas name={name} />
      </div>
    </div>
  );
}
