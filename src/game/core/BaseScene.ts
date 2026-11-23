/**
 * Base class for every scene. LOCKED.
 *
 * AI scenes never override init/preload/create/update — they implement the hooks:
 *   onInit(data) · onPreload() · onCreate(data) · onUpdate(time, dt) · onShutdown()
 *
 * Coordinates: always logical units (this.W × this.H = 1280×720 or 720×1280). The canvas is rendered at
 * renderScale × that size; cameras are patched to behave exactly like stock Phaser at logical size. Read pointers with
 * pointer.worldX / pointer.worldY — never pointer.x / pointer.y (those are canvas pixels).
 */
import * as Phaser from 'phaser';
import { gameConfig } from '../game.config';
import { gameSize } from './configSchema';
import { Controls } from './controls';
import { EventBus } from './EventBus';
import { Fx } from './fx';
import { createRng, dailySeed, randomSeed, type Rng } from './rng';
import { sound } from './soundSynth';
import { storage } from './storage';
import type { DialogPayload, GameEvents, GameOverPayload, LevelCompletePayload, Quality } from './types';

const FONT_STACKS: Record<string, string> = {
  sans: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  rounded: 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", system-ui, sans-serif',
  pixel: '"Press Start 2P", Silkscreen, ui-monospace, Menlo, monospace',
};

/** Data every gameplay scene receives in onInit/onCreate (plus whatever you pass yourself). */
export interface SceneData { level?: number; score?: number; [k: string]: unknown }

let dialogCounter = 0;

export abstract class BaseScene extends Phaser.Scene {
  /** Logical width/height. */
  W!: number;
  H!: number;
  controls!: Controls;
  /** Seeded: the daily seed in Daily mode (features.dailyChallenge), otherwise random per run. */
  rng!: Rng;
  /** Current level (1-based), from scene data. */
  level = 1;
  protected ended = false;

  private _fx!: Fx;
  private _offs: Array<() => void> = [];
  private _stats = new Map<string, string | number>();
  private _completed: LevelCompletePayload | null = null;

  // ── hooks for AI scenes ──
  protected onInit(_data?: SceneData): void {}
  protected onPreload(): void {}
  protected abstract onCreate(data?: SceneData): void;
  /** dt in ms, clamped to 50. Not called after gameOver/levelComplete or during hitStop. */
  protected onUpdate(_time: number, _dt: number): void {}
  protected onShutdown(): void {}

  // ── lifecycle (sealed) ──
  init(data?: SceneData): void {
    const { width, height } = gameSize(gameConfig);
    this.W = width;
    this.H = height;
    this.ended = false;
    this._completed = null;
    this._stats.clear();
    this.level = typeof data?.level === 'number' ? data.level : 1;
    const daily = gameConfig.features.dailyChallenge && this.registry.get('mode') === 'daily';
    const override = this.registry.get('seedOverride') as string | null; // dev/test replays
    this.rng = createRng(
      override ? `${override}:${gameConfig.id}:${this.scene.key}:${this.level}`
        : daily ? `${dailySeed()}:${gameConfig.id}:${this.scene.key}:${this.level}` : randomSeed(),
    );
    this.onInit(data);
  }

  preload(): void {
    this.onPreload();
  }

  create(data?: SceneData): void {
    // The main camera is already hi-DPI (core/camera.ts patches every CameraManager.add).
    if (gameConfig.physics.engine === 'arcade' && this.physics?.world) {
      this.physics.world.setBounds(0, 0, this.W, this.H);
      const hz = this.registry.get('refreshRate') as number | undefined;
      if (hz) this.physics.world.setFPS(hz);
    }

    this.controls = new Controls(this, gameConfig.controls.scheme);
    this._fx = new Fx(this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this._cleanup, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, this._cleanup, this);

    this.listen('toggle-pause', (paused) => { if (!paused) this.controls.reset(); });
    this.listen('next-level', () => {
      if (!this._completed) return;
      const c = this._completed;
      this.scene.restart({ level: c.level + 1, score: c.score } satisfies SceneData);
    });

    this.onCreate(data);

    if (this.scene.key === 'Boot') EventBus.emit('ready', { renderer: this.registry.get('renderer') });
  }

  update(time: number, delta: number): void {
    if (this.ended || this._fx.frozen) return;
    this.controls.update();
    this.onUpdate(time, Math.min(delta, 50));
  }

  private _cleanup(): void {
    const offs = this._offs;
    this._offs = [];
    offs.forEach((f) => f());
    this.controls?.destroy();
    this._fx?.destroy();
    this.events.off(Phaser.Scenes.Events.SHUTDOWN, this._cleanup, this);
    this.events.off(Phaser.Scenes.Events.DESTROY, this._cleanup, this);
    // Physics/input plugins have already shut down here (they remove their own listeners).
    try { this.onShutdown(); } catch (err) { console.error(`[${this.scene.key}] onShutdown failed`, err); }
  }

  // ── helpers ──
  /** Listen on EventBus; auto-removed when the scene shuts down. */
  listen<K extends keyof GameEvents>(event: K, handler: (p: GameEvents[K]) => void): void {
    this._offs.push(EventBus.on(event, handler));
  }

  /** Update a HUD stat (only emits when the value changes, so calling it every frame is cheap). */
  stat(key: string, value: string | number): void {
    if (this._stats.get(key) === value) return;
    this._stats.set(key, value);
    EventBus.emit('stat', { key, value });
  }

  /** End the run: saves the score, plays a sound, emits 'game-over', freezes onUpdate. */
  gameOver(p: GameOverPayload): void {
    if (this.ended) return;
    this.ended = true;
    this.controls.reset();
    sound.play(p.won ? 'win' : 'gameOver');
    const score = Math.max(0, Math.round(p.score));
    storage.submitScore({ score, stats: p.stats })
      .then((r) => EventBus.emit('game-over', { ...p, score, rank: r.rank, isBest: r.isBest, at: r.at }))
      .catch(() => EventBus.emit('game-over', { ...p, score }));
  }

  /**
   * Level done: emits 'level-complete'; the shell shows the overlay and 'next-level' restarts this
   * scene with { level: level + 1, score }. On the last level (level >= gameConfig.levels) this
   * becomes gameOver({ won: true }).
   */
  levelComplete(p: LevelCompletePayload): void {
    if (this.ended) return;
    if (p.level >= gameConfig.levels) {
      this.gameOver({ score: p.score, won: true, stats: p.stats });
      return;
    }
    this.ended = true;
    this.controls.reset();
    this._completed = p;
    sound.play('levelUp');
    EventBus.emit('level-complete', p);
  }

  /** Show a dialog box in the shell and resolve with the chosen choice id (undefined = dismissed). */
  dialog(p: Omit<DialogPayload, 'id'>): Promise<string | undefined> {
    const id = `${this.scene.key}-${++dialogCounter}`;
    return new Promise((resolve) => {
      const off = EventBus.on('dialog-choice', (c) => {
        if (c.id !== id) return;
        off();
        resolve(c.choiceId);
      });
      this._offs.push(off);
      EventBus.emit('dialog', { ...p, id });
    });
  }

  /** Crisp text (resolution = renderScale, theme font and colour). Use instead of this.add.text. */
  text(x: number, y: number, str: string, style: Phaser.Types.GameObjects.Text.TextStyle = {}): Phaser.GameObjects.Text {
    const t = this.add.text(x, y, str, {
      fontFamily: FONT_STACKS[gameConfig.theme.font] ?? FONT_STACKS.sans,
      color: gameConfig.theme.text,
      fontSize: '24px',
      ...style,
    });
    t.setResolution((this.registry.get('renderScale') as number) || 1);
    return t;
  }

  get quality(): Quality {
    return (this.registry.get('quality') as Quality) ?? 'high';
  }

  get sfx(): typeof sound {
    return sound;
  }

  get fx(): Fx {
    return this._fx;
  }
}
