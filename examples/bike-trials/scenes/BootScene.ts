import { BaseScene } from '@/game/core/BaseScene';
import { makeTextures } from '../art/textures';

/** Generates every texture, then idles. The shell shows the start screen. */
export class BootScene extends BaseScene {
  constructor() {
    super('Boot');
  }

  protected onPreload(): void {
    makeTextures(this, { w: this.W, h: this.H });
  }

  protected onCreate(): void {
    // Nothing to set up: the shell starts the Ride scene.
  }
}
