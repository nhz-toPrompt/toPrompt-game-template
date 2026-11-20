'use client';
/** Dev-only harness host element. LOCKED. */
import { useEffect, useRef } from 'react';
import { startGame } from '../main';
import { CameraConformanceScene } from './CameraConformanceScene';
import { StressScene } from './StressScene';

const SCENES = { camera: CameraConformanceScene, stress: StressScene } as const;

export function HarnessCanvas({ name }: { name: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scene = SCENES[name as keyof typeof SCENES];
    if (!host.current || !scene) return;
    const { destroy } = startGame(host.current, {
      scenes: [scene],
      config: { orientation: 'landscape', pixelArt: false, physics: { engine: 'arcade', gravityY: 0 } },
    });
    return destroy;
  }, [name, startGame]); // eslint-disable-line react-hooks/exhaustive-deps -- startGame identity changes on hot reload
  return <div ref={host} className="game-canvas-host absolute inset-0" />;
}
