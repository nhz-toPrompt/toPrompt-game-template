import type * as Phaser from 'phaser';
import { TUNING } from '../data/tuning';
import { LocationScene } from './LocationScene';

export class HarborScene extends LocationScene {
  protected readonly location = 'Harbor' as const;
  protected readonly melody = [392, 440, 523, 0, 440, 392, 330, 0];
  private waves: Phaser.GameObjects.Image[] = [];
  private t = 0;

  constructor() {
    super('Harbor');
  }

  protected drawScenery(): void {
    this.add.image(0, 0, 'sky-harbor').setOrigin(0);
    this.add.image(1120, 470, 'distant-light').setOrigin(0.5, 1).setAlpha(0.8);
    this.add.image(0, 470, 'sea').setOrigin(0);
    this.waves = [];
    for (let i = 0; i < 9; i++) this.waves.push(this.add.image(i * 160, 500 + (i % 3) * 40, 'wave').setOrigin(0, 0.5));
    const boat = this.add.image(820, 500, 'boat');
    this.tweens.add({ targets: boat, y: 512, angle: 3, duration: TUNING.ambient.bobMs, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    this.add.image(120, 490, 'house').setOrigin(0, 1);
    this.add.image(380, 470, 'pier').setOrigin(0, 0);
    this.actor('Ilse', this.add.image(230, 400, 'ilse').setScale(0.9));
    this.actor('Maro', this.add.image(720, 420, 'maro'));
    this.actor('Wren', this.add.image(520, 410, 'wren'));
    const rain = this.add.particles(0, -20, 'raindrop', {
      x: { min: 0, max: this.W }, speedY: { min: 700, max: 900 }, speedX: TUNING.ambient.harborRain.driftSpeed, lifespan: TUNING.ambient.harborRain.lifespanMs,
      quantity: this.quality === 'high' ? TUNING.ambient.rainHigh : TUNING.ambient.rainLow, frequency: 40, alpha: 0.5,
    });
    rain.setDepth(5);
  }

  protected ambient(dt: number): void {
    this.t += dt / 1000;
    for (let i = 0; i < this.waves.length; i++) {
      const w = this.waves[i];
      w.x -= (TUNING.ambient.waveSpeed * dt) / 1000;
      if (w.x < -160) w.x += 160 * this.waves.length;
      w.y = 500 + (i % 3) * 40 + Math.sin(this.t * 2 + i) * TUNING.ambient.waveAmp;
    }
  }
}
