import { BaseScene } from '@/game/core/BaseScene';
import { makeTextures } from '../art/textures';

export class BootScene extends BaseScene {
  constructor() {
    super('Boot');
  }

  protected onPreload(): void {
    makeTextures(this, this.W, this.H);
  }

  protected onCreate(): void {}
}
