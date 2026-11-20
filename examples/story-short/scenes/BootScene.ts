import { BaseScene } from '@/game/core/BaseScene';
import { makeScenery } from '../art/scenery';

export class BootScene extends BaseScene {
  constructor() {
    super('Boot');
  }

  protected onPreload(): void {
    makeScenery(this, this.W, this.H);
  }

  protected onCreate(): void {}
}
