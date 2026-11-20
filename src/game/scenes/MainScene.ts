import { BaseScene } from '../core/BaseScene';

export class MainScene extends BaseScene {
  constructor() { super('Main'); }
  protected onCreate() {
    this.add.image(this.W / 2, this.H / 2, 'ball');
  }
}
