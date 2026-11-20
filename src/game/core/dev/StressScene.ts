/**
 * Dev-only stress harness (`/dev-harness/stress`, smoke profile `cpu6x`). LOCKED.
 * ~3000 live particles + 400 moving Arcade sprites. Reacts to the quality monitor: on 'low' the particle load
 * drops to ~600 and sprite spin stops, so the game recovers above 30 fps after the automatic downgrade.
 */
import * as Phaser from 'phaser';
import * as art from '../art';
import { EventBus } from '../EventBus';
import { createRng } from '../rng';
import type { Quality } from '../types';

const SPRITES = 400;
const EMITTERS = 6;
const LIFESPAN = 2000;
const HIGH = { quantity: 5, frequency: 20 };   // 6 × 5 × (2000 / 20) ≈ 3000 alive
const LOW = { quantity: 1, frequency: 20 };    // ≈ 600 alive
const COLORS = [0xff595e, 0xffca3a, 0x8ac926, 0x1982c4, 0x6a4c93, 0xff924c];

declare global {
  interface Window { __STRESS__?: { particles: () => number; sprites: number; quality: () => Quality } }
}

export class StressScene extends Phaser.Scene {
  private emitters: Phaser.GameObjects.Particles.ParticleEmitter[] = [];
  private sprites: Phaser.Physics.Arcade.Image[] = [];
  private spin = true;

  constructor() {
    super('Stress');
  }

  preload(): void {
    COLORS.forEach((c, i) => art.fromGraphics(this, `st-${i}`, 12, 12, (g) => g.fillStyle(c).fillCircle(6, 6, 6)));
    art.fromGraphics(this, 'st-box', 18, 18, (g) => g.fillStyle(0xffffff, 0.9).fillRoundedRect(0, 0, 18, 18, 4));
  }

  create(): void {
    const rng = createRng('stress');
    this.physics.world.setBounds(0, 0, 1280, 720);
    for (let i = 0; i < SPRITES; i++) {
      const s = this.physics.add.image(rng.float(20, 1260), rng.float(20, 700), 'st-box');
      s.setVelocity(rng.float(-240, 240), rng.float(-240, 240)).setBounce(1).setCollideWorldBounds(true);
      this.sprites.push(s);
    }
    for (let i = 0; i < EMITTERS; i++) {
      const e = this.add.particles(160 + i * 192, 360, `st-${i}`, {
        speed: { min: 60, max: 260 }, angle: { min: 0, max: 360 }, lifespan: LIFESPAN,
        scale: { start: 1, end: 0.2 }, alpha: { start: 1, end: 0 }, ...HIGH,
      });
      this.tweens.add({ targets: e, y: { from: 140, to: 580 }, duration: 1400 + i * 170, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
      this.emitters.push(e);
    }
    const apply = (q: Quality) => {
      const cfg = q === 'low' ? LOW : HIGH;
      this.emitters.forEach((e) => { e.quantity = cfg.quantity as unknown as typeof e.quantity; e.frequency = cfg.frequency; });
      this.spin = q !== 'low';
    };
    apply(this.registry.get('quality') as Quality);
    const onQ = (_p: unknown, q: Quality) => apply(q);
    this.registry.events.on('changedata-quality', onQ);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { this.registry.events.off('changedata-quality', onQ); delete window.__STRESS__; });

    window.__STRESS__ = {
      particles: () => this.emitters.reduce((a, e) => a + e.getAliveParticleCount(), 0),
      sprites: SPRITES,
      quality: () => this.registry.get('quality') as Quality,
    };
    EventBus.emit('ready', { renderer: this.registry.get('renderer') });
    EventBus.emit('status', 'playing');
  }

  update(_t: number, dt: number): void {
    if (!this.spin) return;
    const r = dt * 0.004;
    for (let i = 0; i < this.sprites.length; i++) this.sprites[i].rotation += r;
  }
}
