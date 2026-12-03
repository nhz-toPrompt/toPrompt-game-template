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
import {
  createTopDownSteerController,
  gridMarkers,
  tileCenter,
  type TopDownEntitySnapshot,
  type TopDownLiveTelemetry,
  type TopDownSteerController,
} from './solver';
import type { Action, SolutionStep, TopDownSteerSpec } from './types';

export interface ReplayOptions {
  /** Seed for this.rng (deterministic deals/boards). Default 'replay'. */
  seed?: string;
  /** Game-time limit. Default: last step + 15 s. */
  timeoutMs?: number;
  /** What completes the replay (see the file header). Default 'level'. */
  until?: 'level' | 'lose' | 'any' | { stat: string; min: number };
  /** Minimum game-time ms before `{ stat, min }` (demo) is allowed to pass (prevents instant passive-tick passes). */
  minActiveMs?: number;
  /** Require all scripted steps to be fed before `{ stat, min }` can complete. */
  requireAllSteps?: boolean;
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

const HEALTH_STAT = /^(health|hearts?|lives?|hp|shields?)$/i;
const WALL_OR_BG_TEX = /(^|[-_])(wall|floor|tile|tiles|bg|sky|star|stars|nebula|far|mid|ground|parallax|backdrop|space[-_]?bg|flora|mountain|mountains|silhouette|planet|horizon|cloud|clouds|mist|fog|haze|canopy)/i;
const ENEMY_TEX = /(alien|enemy|crawler|floater|spitter|slime|bat|goblin|guard|drone|turret|boss|monster|zombie|bot|hazard|stalker|beetle|wasp|bug|robot|sentinel|probe|orbiter|viper)/i;
const HOSTILE_PROJ_TEX = /(acid|alien[-_]?bullet|enemy[-_]?bullet|enemy[-_]?shot|spit|poison|venom|fireball|dark[-_]?orb|projectile)/i;
const PLAYER_PROJ_TEX = /^(player[-_]?bullet|bullet|laser|shot|bolt|arrow|slash)$/i;
const OBJECTIVE_TEX = /(crystal|coin|gem|orb|pickup|node|pad|plate|switch|power|key|star|relic|portal|exit|goal|door|flag|chest|beacon|terminal|artifact)/i;

interface SteerRuntime {
  spec: TopDownSteerSpec;
  ctrl: TopDownSteerController;
  held: Set<Action>;
  playerObj: object | null;
  playerBulletRefs: WeakSet<object>;
  knownEnemyRefs: WeakSet<object>;
  lastFireAt: number;
  lastSnapAt: number;
  lastTarget: string;
  spawnWorld: { x: number; y: number } | null;
  hazardCoords: Array<{ x: number; y: number }>;
  objCoords: Array<{ x: number; y: number }>;
}

function initSteerRuntime(spec: TopDownSteerSpec): SteerRuntime {
  const markers = gridMarkers(spec.grid, 'SNPACGEXTHQMFKR');
  const s = markers.S?.[0];
  const hazardCoords: Array<{ x: number; y: number }> = [];
  for (const ch of spec.hazardChars ?? 'AEHQ') {
    for (const p of markers[ch] ?? []) hazardCoords.push(tileCenter(p, spec.tileSize));
  }
  const objCoords: Array<{ x: number; y: number }> = [];
  for (const ch of spec.objectiveChars ?? ['N', 'P']) {
    for (const p of markers[ch] ?? []) objCoords.push(tileCenter(p, spec.tileSize));
  }
  return {
    spec,
    ctrl: createTopDownSteerController(spec),
    held: new Set<Action>(),
    playerObj: null,
    playerBulletRefs: new WeakSet<object>(),
    knownEnemyRefs: new WeakSet<object>(),
    lastFireAt: -9999,
    lastSnapAt: -9999,
    lastTarget: '',
    spawnWorld: s ? tileCenter(s, spec.tileSize) : null,
    hazardCoords,
    objCoords,
  };
}

function extractTopDownTelemetry(
  scene: Phaser.Scene | undefined,
  rt: SteerRuntime,
  elapsedMs: number,
  justDamaged: boolean,
): TopDownLiveTelemetry {
  if (!scene) return { player: null, enemies: [], projectiles: [], objectives: [], justDamaged };
  const T = rt.spec.tileSize;
  const solid = rt.spec.solidChars ?? '#';
  const isWallTile = (wx: number, wy: number) => {
    const c = Math.floor(wx / T);
    const r = Math.floor(wy / T);
    return r >= 0 && r < rt.spec.grid.length && c >= 0 && c < (rt.spec.grid[r]?.length ?? 0) && solid.includes(rt.spec.grid[r][c]);
  };

  type ObjLike = Phaser.GameObjects.GameObject & {
    active?: boolean;
    visible?: boolean;
    alpha?: number;
    width?: number;
    height?: number;
    x?: number;
    y?: number;
    list?: Phaser.GameObjects.GameObject[];
    texture?: Phaser.Textures.Texture;
    text?: string;
    getData?: (k: string) => unknown;
    getWorldTransformMatrix?: () => Phaser.GameObjects.Components.TransformMatrix;
    body?: Phaser.Physics.Arcade.Body | Phaser.Physics.Arcade.StaticBody | null;
  };

  // Resolve player sprite once and reuse while active.
  const scenePlayer = (scene as unknown as { player?: { sprite?: ObjLike } }).player?.sprite;
  if (scenePlayer && scenePlayer.active !== false && scenePlayer.visible !== false) {
    rt.playerObj = scenePlayer;
  }

  const all: ObjLike[] = [];
  const seen = new Set<object>();
  const collect = (list: Phaser.GameObjects.GameObject[]) => {
    for (const o of list) {
      const g = o as ObjLike;
      if (g.active === false || g.visible === false || g.alpha === 0) continue;
      if (o instanceof Phaser.GameObjects.Particles.ParticleEmitter) continue;
      if (Array.isArray(g.list)) { collect(g.list); continue; }
      if (typeof g.text === 'string') continue;
      if (!seen.has(o)) { seen.add(o); all.push(g); }
    }
  };
  collect(scene.children.list);

  // Also include physics world bodies in case a game keeps sprites inside custom containers/pools.
  const physBodies = (scene.physics as unknown as { world?: { bodies?: { entries?: Phaser.Physics.Arcade.Body[] } } })?.world?.bodies?.entries ?? [];
  for (const b of physBodies) {
    const g = b.gameObject as ObjLike | null;
    if (!g || g.active === false || g.visible === false || g.alpha === 0) continue;
    if (!seen.has(g)) { seen.add(g); all.push(g); }
  }

  const posOf = (g: ObjLike): { x: number; y: number; vx: number; vy: number; hasDynamicBody: boolean } => {
    const b = g.body as Phaser.Physics.Arcade.Body | undefined;
    const isDyn = !!b && b.enable !== false && 'velocity' in b && !(b as unknown as { isStatic?: boolean }).isStatic && (b as unknown as { physicsType?: number }).physicsType !== 1;
    if (b && b.center) {
      return { x: b.center.x, y: b.center.y, vx: isDyn ? b.velocity.x : 0, vy: isDyn ? b.velocity.y : 0, hasDynamicBody: isDyn };
    }
    const m = g.getWorldTransformMatrix?.();
    return { x: m ? m.tx : (g.x ?? 0), y: m ? m.ty : (g.y ?? 0), vx: 0, vy: 0, hasDynamicBody: false };
  };

  if (!rt.playerObj) {
    for (const g of all) {
      const k = g.texture?.key ?? '';
      if (PLAYER_TEX.test(k)) { rt.playerObj = g; break; }
    }
    if (!rt.playerObj && rt.spawnWorld) {
      let bestD = T * 1.2;
      for (const g of all) {
        const p = posOf(g);
        if (!p.hasDynamicBody) continue;
        const d = Math.hypot(p.x - rt.spawnWorld.x, p.y - rt.spawnWorld.y);
        if (d < bestD) { bestD = d; rt.playerObj = g; }
      }
    }
  }

  let player: { x: number; y: number; vx?: number; vy?: number } | null = null;
  if (rt.playerObj) {
    const g = rt.playerObj as ObjLike;
    if (g.active !== false && g.visible !== false) {
      const p = posOf(g);
      player = { x: p.x, y: p.y, vx: p.vx, vy: p.vy };
    }
  }

  const enemies: TopDownEntitySnapshot[] = [];
  const projectiles: TopDownEntitySnapshot[] = [];
  const objectives: TopDownEntitySnapshot[] = [];

  for (const g of all) {
    if (g === rt.playerObj) continue;
    const tex = g.texture?.key ?? '';
    if (!tex || tex === '__DEFAULT' || tex === '__WHITE' || /^__(dot|halo)_/.test(tex)) continue;
    const sfX = (g as { scrollFactorX?: number }).scrollFactorX;
    const sfY = (g as { scrollFactorY?: number }).scrollFactorY;
    if (!g.body && ((typeof sfX === 'number' && sfX !== 1) || (typeof sfY === 'number' && sfY !== 1))) continue;
    if (g.getData?.('wall') === true || WALL_OR_BG_TEX.test(tex)) continue;
    const p = posOf(g);
    const spd = Math.hypot(p.vx, p.vy);

    // Filter static walls even if texture wasn't named wall/tile.
    if (!p.hasDynamicBody && spd < 1 && isWallTile(p.x, p.y)) continue;

    // Identify player's own fired projectiles so we neither dodge nor shoot at them.
    if (rt.playerBulletRefs.has(g)) continue;
    if (PLAYER_PROJ_TEX.test(tex) && !HOSTILE_PROJ_TEX.test(tex)) {
      rt.playerBulletRefs.add(g);
      continue;
    }
    if (player && spd > rt.spec.speed * 0.9 && !HOSTILE_PROJ_TEX.test(tex) && !ENEMY_TEX.test(tex)) {
      const dPl = Math.hypot(p.x - player.x, p.y - player.y);
      const movingAway = (p.x - player.x) * p.vx + (p.y - player.y) * p.vy > 0;
      if (dPl < T * 1.1 && movingAway && elapsedMs - rt.lastFireAt <= 320) {
        rt.playerBulletRefs.add(g);
        continue;
      }
    }

    // Hostile projectiles.
    if (HOSTILE_PROJ_TEX.test(tex) || (p.hasDynamicBody && spd > rt.spec.speed * 0.95 && (g.width ?? T) <= T * 0.6 && !ENEMY_TEX.test(tex))) {
      projectiles.push({ x: p.x, y: p.y, vx: p.vx, vy: p.vy, tex });
      continue;
    }

    // Objectives (crystals, power nodes, portals, keys, flags).
    const nearObjTile = rt.objCoords.some((o) => Math.hypot(o.x - p.x, o.y - p.y) <= T * 0.65);
    const activated = Boolean(g.getData?.('activated'));
    if (OBJECTIVE_TEX.test(tex) || (!!g.body && nearObjTile && !ENEMY_TEX.test(tex))) {
      objectives.push({ x: p.x, y: p.y, tex, activated });
      continue;
    }

    // Enemies (dynamic actors or stationary turrets).
    const nearHazardSpawn = rt.hazardCoords.some((h) => Math.hypot(h.x - p.x, h.y - p.y) <= T * 0.75);
    if (ENEMY_TEX.test(tex) || rt.knownEnemyRefs.has(g) || Boolean(g.getData?.('alien')) || (nearHazardSpawn && p.hasDynamicBody) || (p.hasDynamicBody && spd > 8)) {
      rt.knownEnemyRefs.add(g);
      enemies.push({ x: p.x, y: p.y, vx: p.vx, vy: p.vy, tex });
    }
  }

  return { player, enemies, projectiles, objectives, justDamaged };
}

function stepBudgetAt(st: SolutionStep): number {
  return 'steer' in st ? st.at + (st.steer.timeoutMs ?? 45_000) : st.at;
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
    const maxBudgetAt = ordered.length ? Math.max(...ordered.map(stepBudgetAt)) : 0;
    const minActiveMs = typeof opts.until === 'object' ? (opts.minActiveMs ?? 0) : 0;
    const limit = opts.timeoutMs ?? Math.max(maxBudgetAt, minActiveMs) + 15_000;

    return new Promise<ReplayResult>((resolve) => {
      let elapsed = 0;
      let next = 0;
      let started = false;
      let pendingDialog: string | null = null;
      const held = new Set<Action>();
      let steerRt: SteerRuntime | null = null;
      let justDamaged = false;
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
      const canFinishDemo = () => {
        if (typeof until !== 'object') return false;
        const val = Number(stats[until.stat]);
        if (!Number.isFinite(val) || val < until.min) return false;
        if (opts.requireAllSteps && next < ordered.length) return false;
        if (elapsed < minActiveMs) return false;
        return true;
      };
      offs.push(EventBus.on('stat', ({ key, value }) => {
        const prev = Number(stats[key]);
        if (HEALTH_STAT.test(key) && Number.isFinite(prev) && Number(value) < prev) {
          justDamaged = true;
        }
        stats[key] = value;
        if (OBJECTIVE_STAT.test(key) || HEALTH_STAT.test(key)) events.push(`stat:${key}=${value}@${Math.round(elapsed)}`);
        if (started && typeof until === 'object' && key === until.stat && canFinishDemo()) finish(true, `${key} reached ${value}`);
      }));
      offs.push(EventBus.on('dialog', (d) => { pendingDialog = d.id; events.push(`dialog:${d.id}`); }));
      offs.push(EventBus.on('dialog-choice', ({ id }) => { if (id === pendingDialog) pendingDialog = null; }));
      offs.push(EventBus.on('level-complete', (p) => {
        events.push(`level-complete:${p.level}`);
        if (started && (until === 'level' || until === 'any') && p.level === n) finish(true, 'level-complete');
      }));
      offs.push(EventBus.on('game-over', (p) => {
        events.push(`game-over:${p.won ? 'won' : 'lost'}`);
        if (!started) return;
        if (until === 'level') finish(p.won, p.won ? 'game-over (won)' : 'game-over (lost)');
        else if (until === 'lose') finish(!p.won, p.won ? 'game-over (won) — expected a loss' : 'game-over (lost)');
        else if (until === 'any') finish(true, p.won ? 'game-over (won)' : 'game-over (lost)');
        else finish(false, `game over before ${until.stat} reached ${until.min} (it was ${stats[until.stat] ?? 'never updated'})`);
      }));

      function tick(_time: number, delta: number) {
        lastFrameWall = performance.now();
        if (!started) return;
        elapsed += delta;
        while (next < ordered.length && ordered[next].at <= elapsed) {
          const s = ordered[next];
          // Trace: the state just before each new input (= the result of the inputs so far).
          const label = 'choice' in s
            ? `choice ${s.choice || '(continue)'}`
            : 'action' in s
              ? (s.down ? s.action : null)
              : 'pointer' in s
                ? (s.pointer.kind === 'down' ? `tap ${Math.round(s.pointer.x)},${Math.round(s.pointer.y)}` : null)
                : `steer(${s.steer.mode})`;
          if (label && !('choice' in s && !pendingDialog)) { if (fed.length) snap(); fed.push(label); }
          if ('choice' in s) {
            if (!pendingDialog) break; // wait for the dialog to open
            const id = pendingDialog;
            pendingDialog = null;
            EventBus.emit('dialog-choice', { id, choiceId: s.choice === '' ? undefined : s.choice });
          } else if ('action' in s) {
            if (s.down) held.add(s.action); else held.delete(s.action);
            EventBus.emit('touch-input', { action: s.action, down: s.down });
          } else if ('pointer' in s) {
            pointerEvent(s.pointer.kind, s.pointer.x, s.pointer.y);
          } else if ('steer' in s) {
            steerRt = initSteerRuntime(s.steer);
          }
          next++;
        }
        if (steerRt) {
          const tel = extractTopDownTelemetry(activeScene(), steerRt, elapsed, justDamaged);
          justDamaged = false;
          const decision = steerRt.ctrl.step(elapsed, delta, tel);
          const fireAction = steerRt.spec.fireAction ?? 'action1';
          for (const a of [...steerRt.held]) {
            if (!decision.actions.has(a)) {
              steerRt.held.delete(a);
              held.delete(a);
              EventBus.emit('touch-input', { action: a, down: false });
            }
          }
          for (const a of decision.actions) {
            if (!steerRt.held.has(a)) {
              steerRt.held.add(a);
              held.add(a);
              if (a === fireAction) steerRt.lastFireAt = elapsed;
              EventBus.emit('touch-input', { action: a, down: true });
            }
          }
          if (decision.targetLabel !== steerRt.lastTarget || elapsed - steerRt.lastSnapAt >= 1500) {
            steerRt.lastTarget = decision.targetLabel;
            steerRt.lastSnapAt = elapsed;
            fed.push(`→${decision.targetLabel}`);
            snap();
          }
        }
        if (typeof until === 'object' && canFinishDemo()) {
          finish(true, `${until.stat} reached ${stats[until.stat]}`);
          return;
        }
        if (elapsed > limit) {
          const fedStr = `${next}/${ordered.length} steps fed`;
          if (until === 'lose') finish(false, `no game over within ${Math.round(elapsed)} ms game time (${fedStr}): the game could not be lost`);
          else if (typeof until === 'object') finish(false, `timeout after ${Math.round(elapsed)} ms game time (${fedStr}): ${until.stat} stayed at ${stats[until.stat] ?? 'never updated'}, needed ≥ ${until.min}`);
          else finish(false, `timeout after ${Math.round(elapsed)} ms game time (${fedStr})`);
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
