'use client';
/**
 * On-screen controls for touch devices. LOCKED.
 * dpad: 4 directions · dpad+1: + A · dpad+2: + A, B · pointer/swipe/none: nothing.
 * Pointer Events + setPointerCapture → true multi-touch (move and jump at once). Emits 'touch-input'.
 */
import { useEffect, useRef } from 'react';
import { EventBus } from '@/game/core/EventBus';
import type { GameConfig } from '@/game/core/configSchema';
import type { Action } from '@/game/core/types';

type Dir = 'left' | 'right' | 'up' | 'down';
const DIRS: Dir[] = ['left', 'right', 'up', 'down'];

function setDown(held: Set<Action>, action: Action, down: boolean) {
  if (down === held.has(action)) return;
  if (down) held.add(action); else held.delete(action);
  EventBus.emit('touch-input', { action, down });
}

const noMenu = (e: React.SyntheticEvent) => e.preventDefault();

/** Analog-feeling d-pad: one captured pointer, direction from the finger position (slides and diagonals work). */
function DPad({ held }: { held: React.RefObject<Set<Action>> }) {
  const root = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);

  const update = (clientX: number, clientY: number) => {
    const el = root.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const dx = (clientX - (r.left + r.width / 2)) / (r.width / 2);
    const dy = (clientY - (r.top + r.height / 2)) / (r.height / 2);
    const dead = 0.28;
    const want: Record<Dir, boolean> = {
      left: dx < -dead && Math.abs(dx) > Math.abs(dy) * 0.45,
      right: dx > dead && Math.abs(dx) > Math.abs(dy) * 0.45,
      up: dy < -dead && Math.abs(dy) > Math.abs(dx) * 0.45,
      down: dy > dead && Math.abs(dy) > Math.abs(dx) * 0.45,
    };
    DIRS.forEach((d) => {
      setDown(held.current, d, want[d]);
      el.querySelector(`[data-dir="${d}"]`)?.setAttribute('data-pressed', String(want[d]));
    });
  };
  const release = () => {
    pointer.current = null;
    DIRS.forEach((d) => {
      setDown(held.current, d, false);
      root.current?.querySelector(`[data-dir="${d}"]`)?.setAttribute('data-pressed', 'false');
    });
  };

  return (
    <div
      ref={root}
      className="touch-btn pointer-events-auto relative size-44 select-none"
      onPointerDown={(e) => {
        if (pointer.current !== null) return;
        pointer.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        update(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => { if (e.pointerId === pointer.current) update(e.clientX, e.clientY); }}
      onPointerUp={(e) => { if (e.pointerId === pointer.current) release(); }}
      onPointerCancel={(e) => { if (e.pointerId === pointer.current) release(); }}
      onLostPointerCapture={(e) => { if (e.pointerId === pointer.current) release(); }}
      onContextMenu={noMenu}
    >
      {([
        ['up', 'left-1/2 top-0 -translate-x-1/2', '▲'],
        ['down', 'left-1/2 bottom-0 -translate-x-1/2', '▼'],
        ['left', 'top-1/2 left-0 -translate-y-1/2', '◀'],
        ['right', 'top-1/2 right-0 -translate-y-1/2', '▶'],
      ] as const).map(([d, pos, glyph]) => (
        <div
          key={d}
          data-dir={d}
          data-pressed="false"
          className={`touch-btn absolute ${pos} flex size-16 items-center justify-center rounded-2xl border border-white/25 bg-white/15 text-xl text-white/85 shadow-lg backdrop-blur-sm transition-transform duration-75`}
        >
          {glyph}
        </div>
      ))}
    </div>
  );
}

function ActionButton({ action, label, held, big }: { action: Action; label: string; held: React.RefObject<Set<Action>>; big?: boolean }) {
  const pointer = useRef<number | null>(null);
  const press = (el: HTMLElement, down: boolean) => {
    el.setAttribute('data-pressed', String(down));
    setDown(held.current, action, down);
  };
  return (
    <div
      role="button"
      aria-label={label}
      data-pressed="false"
      className={`touch-btn pointer-events-auto flex items-center justify-center rounded-full border border-white/25 bg-white/15 font-bold text-white/90 shadow-lg backdrop-blur-sm transition-transform duration-75 ${big ? 'size-20 text-2xl' : 'size-16 text-xl'}`}
      onPointerDown={(e) => {
        if (pointer.current !== null) return;
        pointer.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        press(e.currentTarget, true);
      }}
      onPointerUp={(e) => { if (e.pointerId === pointer.current) { pointer.current = null; press(e.currentTarget, false); } }}
      onPointerCancel={(e) => { if (e.pointerId === pointer.current) { pointer.current = null; press(e.currentTarget, false); } }}
      onLostPointerCapture={(e) => { if (e.pointerId === pointer.current) { pointer.current = null; press(e.currentTarget, false); } }}
      onContextMenu={noMenu}
    >
      {label}
    </div>
  );
}

export function TouchControls({ scheme }: { scheme: GameConfig['controls']['scheme'] }) {
  const held = useRef<Set<Action>>(new Set());
  // Release everything when hidden (pause, game over, unmount) so nothing stays stuck down.
  useEffect(() => {
    const h = held.current;
    return () => { [...h].forEach((a) => setDown(h, a, false)); };
  }, []);

  if (scheme !== 'dpad' && scheme !== 'dpad+1' && scheme !== 'dpad+2') return null;
  const actions = scheme === 'dpad+2' ? 2 : scheme === 'dpad+1' ? 1 : 0;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-10 flex items-end justify-between"
      style={{
        paddingLeft: 'max(1rem, env(safe-area-inset-left))',
        paddingRight: 'max(1rem, env(safe-area-inset-right))',
        paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
      }}
      onContextMenu={noMenu}
    >
      <DPad held={held} />
      {actions > 0 && (
        <div className="flex items-end gap-3 pb-2">
          {actions === 2 && <ActionButton action="action2" label="B" held={held} />}
          <ActionButton action="action1" label="A" held={held} big />
        </div>
      )}
    </div>
  );
}
