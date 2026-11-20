import { BaseScene } from '@/game/core/BaseScene';
import * as art from '@/game/core/art';
import { SUITS, cardBackSVG, cardKey, cardSVG, slotSVG } from '../art/cards';
import { TUNING } from '../data/tuning';

export class BootScene extends BaseScene {
  constructor() {
    super('Boot');
  }

  protected onPreload(): void {
    const { width: w, height: h } = TUNING.card;
    for (const s of SUITS) for (let r = 1; r <= 13; r++) art.fromSVG(this, cardKey(s, r), cardSVG(s, r, w, h), w, h);
    art.fromSVG(this, 'card-back', cardBackSVG(w, h), w, h);
    art.fromSVG(this, 'card-slot', slotSVG(w, h), w, h);
    art.fromGraphics(this, 'pile-glow', w + 24, h + 24, (g) => {
      g.lineStyle(6, 0xffd166, 0.5).strokeRoundedRect(4, 4, w + 16, h + 16, 16);
      g.lineStyle(2, 0xfff3c4, 0.9).strokeRoundedRect(8, 8, w + 8, h + 8, 13);
    });
    art.gradientTexture(this, 'felt', this.W, this.H, ['#1f6b4a', '#134a33', '#0c3324']);
  }

  protected onCreate(): void {}
}
