'use client';
import { useEffect, useRef } from 'react';

export default function SpikeClient() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | undefined;
    import('./spikeGame').then(({ start }) => {
      if (cancelled || !host.current) return;
      destroy = start(host.current);
    });
    return () => { cancelled = true; destroy?.(); };
  }, []);
  return <div ref={host} style={{ position: 'fixed', inset: 0, background: '#111' }} />;
}
