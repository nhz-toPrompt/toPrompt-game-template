/**
 * Dev/test-only level replay: __GAME_DEBUG__.startLevel(n) and __GAME_DEBUG__.replay(n, steps). LOCKED.
 *
 * Steps are fed on the GAME clock (sum of frame deltas, the same deltas physics sees), not wall-clock time:
 *  - action  → EventBus 'touch-input' (the exact path the on-screen touch controls use)
 *  - pointer → a real mouse event on the canvas at the screen position of the logical WORLD point
 *  - choice  → 'dialog-choice' for the next open dialog ('' = continue a dialog without choices)
 * Resolves { completed, ms, reason }. What counts as completed depends on `until`:
 *  - 'level' (default): that level's levelComplete or a winning gameOver (a losing gameOver fails)
 *  - { stat, min }: the numeric HUD stat reaches min (a game over first fails) — the demo of an endless game
 *  - 'lose': a LOST gameOver (a won one fails) — proves the game can be lost A failed replay also returns a trace: the game state before each new input and at the
 * end (HUD stats + the visible sprites by texture with world positions, or the scene's own debugState() if it
 * has one), so a fixer can see where the game diverged from the solution.
 */
import * as Phaser from 'phaser';
import { EventBus } from './EventBus';
import type { Action, SolutionStep } from './types';

export interface ReplayOptions {
  /** Seed for this.rng (deterministic deals/boards). Default 'replay'. */
  seed?: string;
  /** Game-time limit. Default: last step + 15 s. */
  timeoutMs?: number;
  /** What completes the replay (see the file header). Default 'level'. */
  until?: 'level' | 'lose' | { stat: string; min: number };
}
export interface TraceEntry {
  /** Inputs fed so far (the last few), e.g. "up, up, left". */
  after: string;
  /** Game time (ms). */
  t: number;
  state: unknown;
}
export interface ReplayResult { completed: boolean; ms: number; reason: string; trace?: TraceEntry[] }

export interface SceneState { key: string; status: number; level?: number; ended?: boolean; frozen?: boolean; objects: number }

export interface ReplayApi {
  startLevel(n: number, opts?: { seed?: string }): void;
  /** Active (non-Boot) scenes and their BaseScene flags — attached to playtest failure reports. */
  inspect(): SceneState[];
  /** Press/release an action through the touch-controls path (for solution-recording bots). */
  input(action: Action, down: boolean): void;
  /** The active gameplay scene (dev tooling only). */
  scene(): Phaser.Scene | undefined;
  /** A mouse event at logical WORLD coordinates (same conversion as replay pointer steps). */
  pointer(kind: 'down' | 'move' | 'up', x: number, y: number): void;
  replay(n: number, steps: SolutionStep[], opts?: ReplayOptions): Promise<ReplayResult>;
}

const WALL_LIMIT_FACTOR = 4; // safety net if the game clock stalls (e.g. paused)
/** No frame for this long (wall clock) = the game loop stopped. An uncaught error in a game update stops
 *  Phaser's loop for good; the replay used to wait forever on a frozen game. */
const LOOP_STALL_MS = 5000;
/** The level's scene must be created within this long. */
const START_LIMIT_MS = 30_000;
const TRACE_MAX = 40;
const GROUP_MAX = 12;
const PLAYER_TEX = /^(player|astronaut|hero|rider|bike|cat|ship|craft|avatar)/i;
const OBJECTIVE_STAT = /\b(node|nodes|crystal|crystals|resource|resources|key|keys|gem|gems|collected|activated|power)\b/i;

/** Compact, JSON-safe state of a scene for replay traces. */
function describeScene(
  scene: Phaser.Scene | undefined,
  stats: Record<string, string | number>,
  events: string[],
): unknown {
  if (!scene) return { scene: null, stats, events: events.slice(-8) };
  const custom = (scene as unknown as { debugState?: () => unknown }).debugState;
  if (typeof custom === 'function') {
    try {
      return {
        scene: scene.scene.key, stats, events: events.slice(-8),
        state: JSON.parse(JSON.stringify(custom.call(scene) ?? null)),
      };
    } catch (e) {
      return { scene: scene.scene.key, stats, events: events.slice(-8), debugStateError: String(e) };
    }
  }
  const groups: Record<string, string[]> = {};
  const texts: string[] = [];
  const visit = (list: Phaser.GameObjects.GameObject[]) => {
    for (const o of list) {
      const g = o as Phaser.GameObjects.GameObject & { visible?: boolean; alpha?: number; list?: Phaser.GameObjects.GameObject[]; texture?: Phaser.Textures.Texture; text?: string; getWorldTransformMatrix?: () => Phaser.GameObjects.Components.TransformMatrix; x?: number; y?: number };
      if (g.visible === false || g.alpha === 0) continue;
      if (o instanceof Phaser.GameObjects.Particles.ParticleEmitter) continue;
      if (Array.isArray(g.list)) { visit(g.list); continue; } // containers
      if (typeof g.text === 'string') { if (texts.length < 8 && g.text.trim()) texts.push(g.text.slice(0, 40)); continue; }
      if (!g.texture || g.texture.key === '__DEFAULT' || g.texture.key === '__WHITE') continue;
      const m = g.getWorldTransformMatrix?.();
      const x = Math.round(m ? m.tx : g.x ?? 0);
      const y = Math.round(m ? m.ty : g.y ?? 0);
      (groups[g.texture.key] ??= []).push(`${x},${y}`);
    }
  };
  visit(scene.children.list);
  let player: string | undefined;
  for (const [k, v] of Object.entries(groups)) {
    if (PLAYER_TEX.test(k) && v.length === 1) { player = v[0]; break; }
  }
  const objectives: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(stats)) if (OBJECTIVE_STAT.test(k)) objectives[k] = v;
  const sprites: Record<string, string[] | string> = {};
  // Smallest groups first: the player, enemies and crates come before tiles and decoration.
  for (const [k, v] of Object.entries(groups).sort((a, b) => a[1].length - b[1].length)) sprites[k] = v.length > GROUP_MAX ? `×${v.length}` : v;
  return { scene: scene.scene.key, player, stats, objectives, events: events.slice(-8), sprites, texts };
}

export function createReplayApi(game: Phaser.Game): ReplayApi {
  let running: (() => void) | null = null;

  const startLevel = (n: number, opts: { seed?: string } = {}) => {
    EventBus.emit('start-level', { level: n, seed: opts.seed ?? null });
  };

  const activeScene = (): Phaser.Scene | undefined =>
    game.scene.getScenes(true).filter((s) => s.scene.key !== 'Boot').pop();

  /** World point → mouse event on the canvas (through the active scene's main camera). */
  const pointerEvent = (kind: 'down' | 'move' | 'up', x: number, y: number) => {
    const scene = activeScene();
    if (!scene) return;
    const cam = scene.cameras.main;
    const matrix = (cam as unknown as { matrix: Phaser.GameObjects.Components.TransformMatrix }).matrix;
    const p = matrix.transformPoint(x - cam.scrollX, y - cam.scrollY, { x: 0, y: 0 });
    const canvas = game.canvas;
    const r = canvas.getBoundingClientRect();
    const clientX = r.left + (p.x * r.width) / canvas.width;
    const clientY = r.top + (p.y * r.height) / canvas.height;
    const type = kind === 'down' ? 'mousedown' : kind === 'up' ? 'mouseup' : 'mousemove';
    const init: MouseEventInit = { clientX, clientY, button: 0, buttons: kind === 'up' ? 0 : 1, bubbles: true, cancelable: true, view: window };
    canvas.dispatchEvent(new MouseEvent(type, init));
    if (kind === 'up') window.dispatchEvent(new MouseEvent('mouseup', init));
  };

  const replay = (n: number, steps: SolutionStep[], opts: ReplayOptions = {}): Promise<ReplayResult> => {
    running?.();
    const ordered = [...steps].sort((a, b) => a.at - b.at);
    const lastAt = ordered.length ? ordered[ordered.length - 1].at : 0;
    const limit = opts.timeoutMs ?? lastAt + 15_000;

    return new Promise<ReplayResult>((resolve) => {
      let elapsed = 0;
      let next = 0;
      let started = false;
      let pendingDialog: string | null = null;
      const held = new Set<Action>();
      const wallStart = performance.now();
      let lastFrameWall = performance.now();
      let done = false;
      const offs: Array<() => void> = [];
      const stats: Record<string, string | number> = {};
      const events: string[] = [];
      const fed: string[] = [];
      const trace: TraceEntry[] = [];
      const snap = () => {
        if (trace.length >= TRACE_MAX) return;
        trace.push({ after: fed.slice(-6).join(', ') || '(nothing yet)', t: Math.round(elapsed), state: describeScene(activeScene(), { ...stats }, events) });
      };

      const finish = (completed: boolean, reason: string) => {
        if (done) return;
        done = true;
        // The scene may be broken (that can be why we are here): never let the trace throw.
        if (!completed && started) { try { if (trace.length >= TRACE_MAX) trace.pop(); snap(); } catch { /* broken scene */ } }
        window.clearInterval(watchdog);
        offs.forEach((f) => f());
        game.events.off(Phaser.Core.Events.PRE_STEP, tick);
        held.forEach((a) => EventBus.emit('touch-input', { action: a, down: false }));
        running = null;
        resolve({ completed, ms: Math.round(elapsed), reason, ...(completed ? {} : { trace }) });
      };
      running = () => finish(false, 'replaced by another replay');

      // Watchdog on a plain timer, independent of the game loop (which is what may have died).
      const watchdog = window.setInterval(() => {
        const now = performance.now();
        if (!started && now - wallStart > START_LIMIT_MS) finish(false, `the level never started (no ${String(game.registry.get('startSceneKey'))} scene created within ${START_LIMIT_MS / 1000} s)`);
        else if (started && now - lastFrameWall > LOOP_STALL_MS) {
          const err = (window as unknown as { __GAME_DEBUG__?: { lastError?: string | null } }).__GAME_DEBUG__?.lastError;
          finish(false, `the game loop stopped (no frame for ${LOOP_STALL_MS / 1000} s)${err ? `: ${err}` : ' — an uncaught error in the game usually does this'}`);
        } else if (now - wallStart > limit * WALL_LIMIT_FACTOR + START_LIMIT_MS) finish(false, 'wall-clock timeout (game clock stalled?)');
      }, 250);
      // An uncaught error in game code fails the replay at once, with the message.
      const onError = (ev: ErrorEvent) => finish(false, `game crashed: ${ev.message || String(ev.error)}`);
      const onRejection = (ev: PromiseRejectionEvent) => finish(false, `game crashed (unhandled promise rejection): ${String(ev.reason)}`);
      window.addEventListener('error', onError);
      window.addEventListener('unhandledrejection', onRejection);
      offs.push(() => { window.removeEventListener('error', onError); window.removeEventListener('unhandledrejection', onRejection); });

      const until = opts.until ?? 'level';
      offs.push(EventBus.on('stat', ({ key, value }) => {
        stats[key] = value;
        if (OBJECTIVE_STAT.test(key)) events.push(`stat:${key}=${value}@${Math.round(elapsed)}`);
        if (started && typeof until === 'object' && key === until.stat && Number(value) >= until.min) finish(true, `${key} reached ${value}`);
      }));
      offs.push(EventBus.on('dialog', (d) => { pendingDialog = d.id; events.push(`dialog:${d.id}`); }));
      offs.push(EventBus.on('dialog-choice', ({ id }) => { if (id === pendingDialog) pendingDialog = null; }));
      offs.push(EventBus.on('level-complete', (p) => {
        events.push(`level-complete:${p.level}`);
        if (started && until === 'level' && p.level === n) finish(true, 'level-complete');
      }));
      offs.push(EventBus.on('game-over', (p) => {
        events.push(`game-over:${p.won ? 'won' : 'lost'}`);
        if (!started) return;
        if (until === 'level') finish(p.won, p.won ? 'game-over (won)' : 'game-over (lost)');
        else if (until === 'lose') finish(!p.won, p.won ? 'game-over (won) — expected a loss' : 'game-over (lost)');
        else finish(false, `game over before ${until.stat} reached ${until.min} (it was ${stats[until.stat] ?? 'never updated'})`);
      }));

      function tick(_time: number, delta: number) {
        lastFrameWall = performance.now();
        if (!started) return;
        elapsed += delta;
        while (next < ordered.length && ordered[next].at <= elapsed) {
          const s = ordered[next];
          // Trace: the state just before each new input (= the result of the inputs so far).
          const label = 'choice' in s ? `choice ${s.choice || '(continue)'}` : 'action' in s ? (s.down ? s.action : null) : s.pointer.kind === 'down' ? `tap ${Math.round(s.pointer.x)},${Math.round(s.pointer.y)}` : null;
          if (label && !('choice' in s && !pendingDialog)) { if (fed.length) snap(); fed.push(label); }
          if ('choice' in s) {
            if (!pendingDialog) break; // wait for the dialog to open
            const id = pendingDialog;
            pendingDialog = null;
            EventBus.emit('dialog-choice', { id, choiceId: s.choice === '' ? undefined : s.choice });
          } else if ('action' in s) {
            if (s.down) held.add(s.action); else held.delete(s.action);
            EventBus.emit('touch-input', { action: s.action, down: s.down });
          } else {
            pointerEvent(s.pointer.kind, s.pointer.x, s.pointer.y);
          }
          next++;
        }
        if (elapsed > limit) {
          const fed = `${next}/${ordered.length} steps fed`;
          if (until === 'lose') finish(false, `no game over within ${Math.round(elapsed)} ms game time (${fed}): the game could not be lost`);
          else if (typeof until === 'object') finish(false, `timeout after ${Math.round(elapsed)} ms game time (${fed}): ${until.stat} stayed at ${stats[until.stat] ?? 'never updated'}, needed ≥ ${until.min}`);
          else finish(false, `timeout after ${Math.round(elapsed)} ms game time (${fed})`);
        }
      }
      game.events.on(Phaser.Core.Events.PRE_STEP, tick);

      // Start the clock when the level's scene has been created.
      const startScene = game.scene.getScenes(false).find((s) => s.scene.key !== 'Boot' && s.scene.key === (game.registry.get('startSceneKey') as string));
      const onCreate = () => { started = true; };
      if (startScene) {
        startScene.events.once(Phaser.Scenes.Events.CREATE, onCreate);
        offs.push(() => startScene.events.off(Phaser.Scenes.Events.CREATE, onCreate));
      } else {
        started = true;
      }
      startLevel(n, { seed: opts.seed ?? 'replay' });
    });
  };

  const inspect = (): SceneState[] =>
    game.scene.getScenes(false).filter((s) => s.scene.key !== 'Boot' && s.sys.settings.status > 0).map((s) => {
      const b = s as unknown as { level?: number; ended?: boolean; fx?: { frozen?: boolean } };
      return { key: s.scene.key, status: s.sys.settings.status, level: b.level, ended: b.ended, frozen: b.fx?.frozen, objects: s.children?.length ?? 0 };
    });

  const input = (action: Action, down: boolean) => EventBus.emit('touch-input', { action, down });

  return { startLevel, replay, inspect, input, scene: activeScene, pointer: pointerEvent };
}
