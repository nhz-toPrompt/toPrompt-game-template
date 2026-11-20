import type * as Phaser from 'phaser';
import { TUNING } from '../data/tuning';
import { LocationScene } from './LocationScene';

export class ForestScene extends LocationScene {
  protected readonly location = 'Forest' as const;
  protected readonly melody = [294, 349, 440, 0, 392, 349, 294, 0];
  private flies: Phaser.GameObjects.Image[] = [];
  private seeds: number[] = [];
  private t = 0;

  constructor() {
    super('Forest');
  }

  protected drawScenery(): void {
    this.add.image(0, 0, 'sky-forest').setOrigin(0);
    for (let i = 0; i < 7; i++) this.add.image(i * 200 - 40, 640, 'pine').setOrigin(0.5, 1).setScale(0.7 + (i % 3) * 0.12).setAlpha(0.55);
    this.add.image(300, 650, 'oak').setOrigin(0.5, 1);
    this.add.image(1020, 640, 'hut').setOrigin(0.5, 1);
    for (let i = 0; i < 4; i++) this.add.image(140 + i * 330, 700, 'pine').setOrigin(0.5, 1);
    this.actor('Brannock', this.add.image(1150, 600, 'brannock'));
    this.actor('Wren', this.add.image(600, 610, 'wren'));
    const n = this.quality === 'high' ? TUNING.ambient.fireflyCount : TUNING.ambient.fireflyCount / 2;
    this.flies = [];
    this.seeds = [];
    for (let i = 0; i < n; i++) {
      this.flies.push(this.add.image(this.rng.float(0, this.W), this.rng.float(200, 620), 'firefly').setBlendMode('ADD'));
      this.seeds.push(this.rng.float(0, Math.PI * 2));
    }
  }

  protected ambient(dt: number): void {
    this.t += dt / 1000;
    for (let i = 0; i < this.flies.length; i++) {
      const f = this.flies[i];
      const s = this.seeds[i];
      f.x += Math.cos(this.t * 0.7 + s) * 0.4;
      f.y += Math.sin(this.t * 0.9 + s * 2) * 0.3;
      f.alpha = 0.4 + 0.6 * Math.abs(Math.sin(this.t * 1.7 + s));
    }
  }
}
