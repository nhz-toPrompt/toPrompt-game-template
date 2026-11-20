import { BaseScene } from '../core/BaseScene';
import * as art from '../core/art';

export class BootScene extends BaseScene {
  constructor() { super('Boot'); }
  protected onPreload() {
    art.fromGraphics(this, 'ball', 48, 48, (g) => g.fillStyle(0x7c9cff).fillCircle(24, 24, 22));
  }
  protected onCreate() {}
}
