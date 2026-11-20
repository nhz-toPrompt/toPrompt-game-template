import type * as Phaser from 'phaser';
import { TUNING } from '../data/tuning';
import { LocationScene } from './LocationScene';

export class CaveScene extends LocationScene {
  protected readonly location = 'Cave' as const;
  protected readonly melody = [262, 0, 311, 0, 392, 0, 349, 0];
  private moth!: Phaser.GameObjects.Image;
  private drips: Phaser.GameObjects.Image[] = [];
  private t = 0;

  constructor() {
    super('Cave');
  }

  protected drawScenery(): void {
    this.add.image(0, 0, 'sky-cave').setOrigin(0);
    [[220, 600], [330, 610], [960, 600], [1080, 615], [640, 620]].forEach(([x, y], i) => {
      const c = this.add.image(x, y, 'crystal').setOrigin(0.5, 1).setScale(0.6 + (i % 3) * 0.25).setBlendMode('ADD');
      this.tweens.add({ targets: c, alpha: 0.45, duration: TUNING.ambient.crystalPulseMs + i * 170, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    });
    this.add.image(0, 0, 'cave-rock').setOrigin(0);
    this.actor('Wren', this.add.image(420, 560, 'wren'));
    this.moth = this.actor('The Moth', this.add.image(780, 330, 'moth').setBlendMode('ADD'));
    this.drips = [];
    for (let i = 0; i < 6; i++) this.drips.push(this.add.image(200 + i * 170, this.rng.float(0, 500), 'drip').setAlpha(0.7));
  }

  protected ambient(dt: number): void {
    this.t += dt / 1000;
    this.moth.x = 780 + Math.sin(this.t * 1.3) * 60;
    this.moth.y = 330 + Math.sin(this.t * 2.6) * 24;
    this.moth.scaleX = 0.8 + 0.2 * Math.abs(Math.sin(this.t * 9));
    for (const d of this.drips) {
      d.y += (220 * dt) / 1000;
      if (d.y > 600) d.y = 0;
    }
  }
}
