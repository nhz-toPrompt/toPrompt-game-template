import { BaseScene } from '@/game/core/BaseScene';
import { makeTextures } from '../art/sprites';
import { TUNING } from '../data/tuning';

/** Generates every texture, then idles. The shell shows the start screen. */
export class BootScene extends BaseScene {
  constructor() {
    super('Boot');
  }

  protected onPreload(): void {
    makeTextures(this, { w: this.W, h: this.H });
  }

  protected onCreate(): void {
    this.anims.create({ key: 'coin-spin', frames: this.anims.generateFrameNumbers('coin', { start: 0, end: 3 }), frameRate: TUNING.anim.coinFps, repeat: -1 });
  }
}
