import { BaseScene } from '@/game/core/BaseScene';
import { makeTiles } from '../art/tiles';

export class BootScene extends BaseScene {
  constructor() {
    super('Boot');
  }

  protected onPreload(): void {
    makeTiles(this);
  }

  protected onCreate(): void {}
}
