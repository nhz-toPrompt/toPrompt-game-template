import type * as Phaser from 'phaser';
import { TUNING } from '../data/tuning';
import { LocationScene } from './LocationScene';

export class LighthouseScene extends LocationScene {
  protected readonly location = 'Lighthouse' as const;
  protected readonly melody = [220, 262, 330, 0, 294, 262, 220, 0];
  private beam!: Phaser.GameObjects.Image;
  private lamp!: Phaser.GameObjects.Image;
  private ship!: Phaser.GameObjects.Image;
  private lit = false;
  private t = 0;

  constructor() {
    super('Lighthouse');
  }

  protected drawScenery(): void {
    this.lit = false;
    this.add.image(0, 0, 'sky-storm').setOrigin(0);
    this.add.image(0, 520, 'sea').setOrigin(0).setAlpha(0.8);
    this.add.image(900, 600, 'rock').setAlpha(0.9);
    this.ship = this.add.image(1000, 540, 'ship');
    this.tweens.add({ targets: this.ship, angle: 6, y: 548, duration: TUNING.ambient.bobMs * 0.6, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    this.add.image(260, 720, 'tower').setOrigin(0.5, 1);
    this.lamp = this.add.image(260, 252, 'lamp').setAlpha(0.15);
    this.beam = this.add.image(260, 252, 'beam').setOrigin(0, 0.5).setAlpha(0).setBlendMode('ADD');
    this.actor('Wren', this.add.image(420, 660, 'wren'));
    this.add.particles(0, -20, 'raindrop', {
      x: { min: 0, max: this.W }, speedY: { min: 800, max: 1000 }, speedX: TUNING.ambient.stormRain.driftSpeed, lifespan: TUNING.ambient.stormRain.lifespanMs,
      quantity: this.quality === 'high' ? TUNING.ambient.rainHigh + 2 : TUNING.ambient.rainLow, frequency: 30, alpha: 0.5,
    }).setDepth(5);
    this.time.addEvent({ delay: TUNING.ambient.thunderEveryMs, loop: true, callback: () => { if (!this.lit) { this.fx.flash(120, 0xdde6ff); this.sfx.noise({ duration: 0.35, filter: 'lowpass', freq: 300, volume: 0.2 }); } } });
  }

  protected onNode(id: string): void {
    if (id === 'light_full' || id === 'light_embers' || id === 'light_glow') {
      this.lit = true;
      this.fx.fadeIn(this.lamp, TUNING.fadeMs);
      this.tweens.add({ targets: this.beam, alpha: id === 'light_glow' ? 0.45 : 1, duration: TUNING.fadeMs * 2 });
      this.fx.burst(260, 252, { color: 0xfff1b8, count: 30, lifespan: TUNING.feel.lampBurstLifespan, size: 8 });
      this.sfx.play('powerUp');
    }
    if (id === 'end_best' || id === 'end_good' || id === 'light_glow') {
      this.tweens.add({ targets: this.ship, x: 1250, y: 470, duration: TUNING.ambient.shipSailMs, ease: 'Sine.easeInOut' });
    }
  }

  protected ambient(dt: number): void {
    this.t += dt;
    if (this.lit) this.beam.rotation = Math.sin(this.t * TUNING.ambient.beamSpeed) * 0.5;
  }
}
