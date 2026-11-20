/**
 * "Feel" helpers, bound per scene as `this.fx`. LOCKED.
 *
 * - Work on WebGL and Canvas. Colour comes from pre-coloured generated textures (never setTint).
 * - Respect quality: 'low' halves bursts and disables trails/glow.
 * - Respect Settings → Reduced motion: shake, flash and hitStop become no-ops.
 * - Nothing allocates per frame: emitters, halos and pop-texts are pooled.
 *   (Tweens are created per *event*, never per frame.)
 */
import * as Phaser from 'phaser';
import { ensureDot, ensureHalo, renderScaleOf, hexString } from './art';
import { settings } from './settings';
import type { Quality } from './types';

export interface BurstOptions { color?: number; count?: number; speed?: [number, number]; lifespan?: number; size?: number }
export interface TrailOptions { color?: number; length?: number; size?: number }
export interface GlowOptions { color?: number; strength?: number }
export interface PopTextOptions { color?: string; size?: number; duration?: number }
export interface Handle { stop(): void }

type GlowTarget = Phaser.GameObjects.GameObject & Phaser.GameObjects.Components.Transform & Partial<Phaser.GameObjects.Components.Visible>;

const FX_DEPTH = 10_000;
const POP_POOL = 16;
const NOOP: Handle = { stop() {} };

export class Fx {
  /** True while a hitStop is active (BaseScene skips onUpdate). */
  frozen = false;

  private emitters = new Map<number, Phaser.GameObjects.Particles.ParticleEmitter>();
  private pops: Phaser.GameObjects.Text[] = [];
  private popIndex = 0;
  private halos: Array<{ img: Phaser.GameObjects.Image; target: GlowTarget | null }> = [];
  private trails = new Set<Phaser.GameObjects.Particles.ParticleEmitter>();
  private squashes = new WeakMap<object, { tween: Phaser.Tweens.Tween; sx: number; sy: number }>();
  private pulses = new WeakMap<object, { tween: Phaser.Tweens.Tween; sx: number; sy: number }>();
  private freezeUntil = 0;
  private freezeTimer: Phaser.Time.TimerEvent | null = null;
  private pausedTweens = false;

  constructor(private scene: Phaser.Scene) {
    scene.events.on(Phaser.Scenes.Events.POST_UPDATE, this.followHalos, this);
    scene.registry.events.on('changedata-quality', this.onQuality, this);
  }

  private get quality(): Quality {
    return (this.scene.registry.get('quality') as Quality) ?? 'high';
  }
  private get isWebGL(): boolean {
    return this.scene.game.renderer.type === Phaser.WEBGL;
  }
  private get reduced(): boolean {
    return settings.get().reducedMotion;
  }

  // ── particles ──────────────────────────────────────────────────────────
  private emitterFor(color: number): Phaser.GameObjects.Particles.ParticleEmitter {
    let e = this.emitters.get(color);
    if (!e) {
      e = this.scene.add.particles(0, 0, ensureDot(this.scene, color), {
        emitting: false,
        angle: { min: 0, max: 360 },
        speed: { min: 80, max: 260 },
        lifespan: 500,
        scale: { start: 6 / 16, end: 0 },
        alpha: { start: 1, end: 0 },
        maxParticles: 0,
      });
      e.setDepth(FX_DEPTH);
      this.emitters.set(color, e);
    }
    return e;
  }

  /** Particle explosion at (x, y). */
  burst(x: number, y: number, o: BurstOptions = {}): void {
    const color = o.color ?? 0xffffff;
    let count = o.count ?? 16;
    if (this.quality === 'low') count = Math.max(1, Math.ceil(count / 2));
    const [min, max] = o.speed ?? [80, 260];
    const size = o.size ?? 6;
    const e = this.emitterFor(color);
    e.setParticleSpeed(min, max);
    e.setParticleLifespan(o.lifespan ?? 500);
    e.setParticleScale(size / 16, 0);
    e.explode(count, x, y);
  }

  /** Particle trail following `obj`. Off on low quality. Returns a handle to stop it. */
  trail(obj: Phaser.GameObjects.GameObject & Phaser.GameObjects.Components.Transform, o: TrailOptions = {}): Handle {
    if (this.quality === 'low') return NOOP;
    const color = o.color ?? 0xffffff;
    const length = o.length ?? 12;
    const size = o.size ?? 8;
    const e = this.scene.add.particles(0, 0, ensureDot(this.scene, color), {
      follow: obj,
      frequency: 16,
      lifespan: length * 22,
      scale: { start: size / 16, end: 0 },
      alpha: { start: 0.7, end: 0 },
      speed: 0,
    });
    e.setDepth(((obj as unknown as { depth?: number }).depth ?? 0) - 1);
    this.trails.add(e);
    return { stop: () => { if (this.trails.delete(e)) { e.stop(); this.scene.time.delayedCall(length * 22 + 50, () => e.destroy()); } } };
  }

  /** Glow around `obj`. WebGL: preFX glow. Canvas: pooled soft halo image. Off on low quality. */
  glow(obj: GlowTarget, o: GlowOptions = {}): Handle {
    if (this.quality === 'low') return NOOP;
    const color = o.color ?? 0xffffff;
    const strength = o.strength ?? 4;
    const pre = (obj as unknown as { preFX?: Phaser.GameObjects.Components.FX | null }).preFX;
    if (this.isWebGL && pre) {
      pre.setPadding(Math.ceil(strength * 4));
      const fx = pre.addGlow(color, strength, 0, false, 0.1, 12);
      return { stop: () => pre.remove(fx) };
    }
    const key = ensureHalo(this.scene, color);
    let slot = this.halos.find((h) => h.target === null);
    if (!slot) {
      slot = { img: this.scene.add.image(0, 0, key), target: null };
      this.halos.push(slot);
    }
    slot.img.setTexture(key).setVisible(true).setBlendMode(Phaser.BlendModes.ADD);
    const b = (obj as unknown as { displayWidth?: number }).displayWidth ?? 32;
    slot.img.setDisplaySize(b * (1.4 + strength * 0.15), b * (1.4 + strength * 0.15));
    slot.img.setDepth(((obj as unknown as { depth?: number }).depth ?? 0) - 1);
    slot.target = obj;
    const s = slot;
    return { stop: () => { s.target = null; s.img.setVisible(false); } };
  }

  private followHalos(): void {
    for (const h of this.halos) {
      if (!h.target) continue;
      if (!h.target.active) { h.target = null; h.img.setVisible(false); continue; }
      h.img.setPosition(h.target.x, h.target.y);
      h.img.setVisible(h.target.visible !== false);
    }
  }

  private onQuality(_parent: unknown, value: Quality): void {
    if (value !== 'low') return;
    this.trails.forEach((e) => e.stop());
    this.halos.forEach((h) => { h.target = null; h.img.setVisible(false); });
  }

  // ── camera ─────────────────────────────────────────────────────────────
  shake(intensity = 0.006, ms = 120): void {
    if (this.reduced) return;
    this.scene.cameras.main.shake(ms, intensity, true); // hi-DPI cameras rescale intensity (core/camera.ts)
  }

  flash(ms = 80, color = 0xffffff): void {
    if (this.reduced) return;
    this.scene.cameras.main.flash(ms, (color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff, true);
  }

  /** Brief freeze on impact: physics + tweens + anims pause, onUpdate is skipped. */
  hitStop(ms = 60): void {
    if (this.reduced || ms <= 0) return;
    const now = this.scene.time.now;
    this.freezeUntil = Math.max(this.freezeUntil, now + ms);
    if (!this.frozen) {
      this.frozen = true;
      this.setWorldPaused(true);
    }
    this.freezeTimer?.remove(false);
    this.freezeTimer = this.scene.time.delayedCall(this.freezeUntil - now, () => this.unfreeze());
  }

  private unfreeze(): void {
    this.freezeTimer = null;
    if (!this.frozen) return;
    this.frozen = false;
    this.setWorldPaused(false);
  }

  private setWorldPaused(p: boolean): void {
    const sys = this.scene.sys as Phaser.Scenes.Systems & { arcadePhysics?: Phaser.Physics.Arcade.ArcadePhysics; matterPhysics?: Phaser.Physics.Matter.MatterPhysics };
    const arcade = sys.arcadePhysics?.world;
    const matter = sys.matterPhysics?.world;
    if (p) {
      arcade?.pause();
      matter?.pause();
      if (!this.scene.tweens.paused) { this.scene.tweens.pauseAll(); this.pausedTweens = true; }
      this.scene.anims.pauseAll();
    } else {
      arcade?.resume();
      matter?.resume();
      if (this.pausedTweens) { this.scene.tweens.resumeAll(); this.pausedTweens = false; }
      this.scene.anims.resumeAll();
    }
  }

  // ── text ───────────────────────────────────────────────────────────────
  /** Floating text that rises and fades (pooled). */
  popText(x: number, y: number, text: string, o: PopTextOptions = {}): void {
    if (this.pops.length < POP_POOL) {
      const t = this.scene.add.text(0, 0, '', {
        fontFamily: 'ui-rounded, system-ui, -apple-system, "Segoe UI", sans-serif',
        fontStyle: 'bold',
        stroke: '#000000',
        strokeThickness: 4,
      });
      t.setOrigin(0.5).setDepth(FX_DEPTH + 1).setResolution(renderScaleOf(this.scene)).setVisible(false);
      this.pops.push(t);
    }
    const t = this.pops[this.popIndex % this.pops.length];
    this.popIndex++;
    this.scene.tweens.killTweensOf(t);
    t.setText(text)
      .setFontSize(o.size ?? 26)
      .setColor(o.color ?? '#ffffff')
      .setPosition(x, y)
      .setAlpha(1)
      .setScale(0.6)
      .setVisible(true);
    const d = o.duration ?? 650;
    this.scene.tweens.add({ targets: t, scale: 1, duration: 110, ease: 'Back.easeOut' });
    this.scene.tweens.add({
      targets: t, y: y - 48, alpha: 0, duration: d, delay: 90, ease: 'Cubic.easeOut',
      onComplete: () => t.setVisible(false),
    });
  }

  // ── tweens ─────────────────────────────────────────────────────────────
  /** Squash-and-stretch relative to the object's resting scale (safe to call repeatedly). */
  squash(obj: Phaser.GameObjects.GameObject & Phaser.GameObjects.Components.Transform, o: { x?: number; y?: number; ms?: number } = {}): void {
    const prev = this.squashes.get(obj);
    let sx = obj.scaleX;
    let sy = obj.scaleY;
    if (prev) { prev.tween.stop(); sx = prev.sx; sy = prev.sy; obj.setScale(sx, sy); }
    const tween = this.scene.tweens.add({
      targets: obj,
      scaleX: sx * (o.x ?? 1.2),
      scaleY: sy * (o.y ?? 0.8),
      duration: (o.ms ?? 90) / 2,
      yoyo: true,
      ease: 'Quad.easeOut',
      onComplete: () => { obj.setScale(sx, sy); this.squashes.delete(obj); },
      onStop: () => { this.squashes.delete(obj); },
    });
    this.squashes.set(obj, { tween, sx, sy });
  }

  /** Scale pulse relative to the resting scale. Only replaces a previous pulse (other tweens keep running). */
  pulse(obj: Phaser.GameObjects.GameObject & Phaser.GameObjects.Components.Transform, amount = 1.12, ms = 140): Phaser.Tweens.Tween {
    const prev = this.pulses.get(obj);
    let sx = obj.scaleX;
    let sy = obj.scaleY;
    if (prev) { prev.tween.stop(); sx = prev.sx; sy = prev.sy; obj.setScale(sx, sy); }
    const tween = this.scene.tweens.add({
      targets: obj, scaleX: sx * amount, scaleY: sy * amount, duration: ms / 2, yoyo: true, ease: 'Sine.easeInOut',
      onComplete: () => { obj.setScale(sx, sy); this.pulses.delete(obj); },
      onStop: () => { this.pulses.delete(obj); },
    });
    this.pulses.set(obj, { tween, sx, sy });
    return tween;
  }

  fadeIn(obj: Phaser.GameObjects.GameObject & Phaser.GameObjects.Components.AlphaSingle, ms = 200): Phaser.Tweens.Tween {
    obj.setAlpha(0);
    return this.scene.tweens.add({ targets: obj, alpha: 1, duration: ms, ease: 'Cubic.easeOut' });
  }

  fadeOut(obj: Phaser.GameObjects.GameObject & Phaser.GameObjects.Components.AlphaSingle, ms = 200, destroy = false): Phaser.Tweens.Tween {
    return this.scene.tweens.add({
      targets: obj, alpha: 0, duration: ms, ease: 'Cubic.easeIn',
      onComplete: () => { if (destroy) obj.destroy(); },
    });
  }

  /** Called by BaseScene on shutdown. Game objects are destroyed by the scene itself. */
  destroy(): void {
    this.scene.events.off(Phaser.Scenes.Events.POST_UPDATE, this.followHalos, this);
    this.scene.registry.events.off('changedata-quality', this.onQuality, this);
    this.freezeTimer?.remove(false);
    if (this.frozen) this.unfreeze();
    this.emitters.clear();
    this.trails.clear();
    this.pops = [];
    this.halos = [];
  }
}

export { hexString };
