/**
 * Unified input: keyboard + on-screen touch controls (+ swipe). LOCKED.
 *
 *   left/right/up/down : arrows and WASD
 *   action1            : Space / Z / J
 *   action2            : X / K / Shift
 *   pause              : P / Esc (the shell toggles pause itself; games normally ignore this action)
 *
 * Edges (justDown/justUp) are latched from key events, so a tap shorter than one frame is never lost.
 * With scheme 'swipe', a swipe sets `swipe` for one frame and also counts as justDown(<direction>).
 */
import * as Phaser from 'phaser';
import { EventBus } from './EventBus';
import type { Action } from './types';
import type { GameConfig } from './configSchema';

export const ACTIONS: readonly Action[] = ['left', 'right', 'up', 'down', 'action1', 'action2', 'pause'];
export type SwipeDir = 'left' | 'right' | 'up' | 'down';

const K = Phaser.Input.Keyboard.KeyCodes;
const KEYMAP: Record<Action, number[]> = {
  left: [K.LEFT, K.A],
  right: [K.RIGHT, K.D],
  up: [K.UP, K.W],
  down: [K.DOWN, K.S],
  action1: [K.SPACE, K.Z, K.J],
  action2: [K.X, K.K, K.SHIFT],
  pause: [K.P, K.ESC],
};

/** Minimum swipe length in logical units, and maximum duration. */
const SWIPE_MIN = 28;
const SWIPE_MAX_MS = 700;

type Flags = Record<Action, boolean>;
const flags = (): Flags => ({ left: false, right: false, up: false, down: false, action1: false, action2: false, pause: false });

export class Controls {
  /** Swipe direction for exactly one frame (scheme 'swipe' only). */
  swipe: SwipeDir | null = null;

  private keys = new Map<Action, Phaser.Input.Keyboard.Key[]>();
  private touch = flags();
  private down = flags();
  private pressed = flags();   // latched down-edges since last update
  private released = flags();  // latched up-edges since last update
  private just = flags();
  private justUpFlags = flags();
  private pendingSwipe: SwipeDir | null = null;
  private swipeStart = { x: 0, y: 0, t: 0, active: false };
  private tmp = new Phaser.Math.Vector2();
  private offs: Array<() => void> = [];

  constructor(private scene: Phaser.Scene, readonly scheme: GameConfig['controls']['scheme']) {
    const kb = scene.input.keyboard;
    if (kb) {
      for (const a of ACTIONS) {
        const list = KEYMAP[a].map((code) => {
          const key = kb.addKey(code, true, false);
          const onDown = () => { this.pressed[a] = true; };
          const onUp = () => { this.released[a] = true; };
          key.on('down', onDown);
          key.on('up', onUp);
          this.offs.push(() => { key.off('down', onDown); key.off('up', onUp); });
          return key;
        });
        this.keys.set(a, list);
      }
    }

    this.offs.push(EventBus.on('touch-input', ({ action, down }) => {
      if (down && !this.touch[action]) this.pressed[action] = true;
      if (!down && this.touch[action]) this.released[action] = true;
      this.touch[action] = down;
    }));

    if (scheme === 'swipe') {
      const onDown = (p: Phaser.Input.Pointer) => {
        const w = p.positionToCamera(scene.cameras.main, this.tmp) as Phaser.Math.Vector2;
        this.swipeStart.x = w.x; this.swipeStart.y = w.y; this.swipeStart.t = scene.time.now; this.swipeStart.active = true;
      };
      const onUp = (p: Phaser.Input.Pointer) => {
        if (!this.swipeStart.active) return;
        this.swipeStart.active = false;
        const w = p.positionToCamera(scene.cameras.main, this.tmp) as Phaser.Math.Vector2;
        const dx = w.x - this.swipeStart.x;
        const dy = w.y - this.swipeStart.y;
        if (scene.time.now - this.swipeStart.t > SWIPE_MAX_MS) return;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_MIN) return;
        this.pendingSwipe = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
      };
      // Also react the moment the finger has travelled far enough (no waiting for pointerup).
      const onMove = (p: Phaser.Input.Pointer) => {
        if (!this.swipeStart.active || !p.isDown) return;
        const w = p.positionToCamera(scene.cameras.main, this.tmp) as Phaser.Math.Vector2;
        const dx = w.x - this.swipeStart.x;
        const dy = w.y - this.swipeStart.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) >= SWIPE_MIN * 1.6) {
          this.swipeStart.active = false;
          this.pendingSwipe = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
        }
      };
      scene.input.on('pointerdown', onDown);
      scene.input.on('pointerup', onUp);
      scene.input.on('pointermove', onMove);
      this.offs.push(() => {
        scene.input.off('pointerdown', onDown);
        scene.input.off('pointerup', onUp);
        scene.input.off('pointermove', onMove);
      });
    }
  }

  /** Called once per frame by BaseScene before onUpdate. */
  update(): void {
    for (const a of ACTIONS) {
      const kbDown = this.keys.get(a)?.some((k) => k.isDown) ?? false;
      const now = kbDown || this.touch[a];
      this.just[a] = this.pressed[a] || (now && !this.down[a]);
      this.justUpFlags[a] = this.released[a] || (!now && this.down[a]);
      this.down[a] = now;
      this.pressed[a] = false;
      this.released[a] = false;
    }
    this.swipe = this.pendingSwipe;
    this.pendingSwipe = null;
    if (this.swipe) this.just[this.swipe] = true;
  }

  isDown(a: Action): boolean { return this.down[a]; }
  justDown(a: Action): boolean { return this.just[a]; }
  justUp(a: Action): boolean { return this.justUpFlags[a]; }

  /** -1/0/1 per axis from the held directions. */
  axis(): { x: -1 | 0 | 1; y: -1 | 0 | 1 } {
    const x = (this.down.right ? 1 : 0) - (this.down.left ? 1 : 0);
    const y = (this.down.down ? 1 : 0) - (this.down.up ? 1 : 0);
    return { x: x as -1 | 0 | 1, y: y as -1 | 0 | 1 };
  }

  /** Forget all held state (after pause/resume or blur). */
  reset(): void {
    this.scene.input.keyboard?.resetKeys();
    this.touch = flags();
    this.down = flags();
    this.pressed = flags();
    this.released = flags();
    this.just = flags();
    this.justUpFlags = flags();
    this.swipe = null;
    this.pendingSwipe = null;
    this.swipeStart.active = false;
  }

  destroy(): void {
    this.offs.forEach((f) => f());
    this.offs = [];
    const kb = this.scene.input.keyboard;
    if (kb) this.keys.forEach((list) => list.forEach((k) => kb.removeKey(k, false, false)));
    this.keys.clear();
  }
}
