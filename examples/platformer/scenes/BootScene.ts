import { BaseScene } from '@/game/core/BaseScene';
import * as art from '@/game/core/art';
import { BRICK_TILE, COIN_FRAMES, PALETTE, PLAYER_FRAMES, SLIME_FRAMES, TILE_PALETTE, groundTile } from '../art/sprites';
import { TUNING } from '../data/tuning';

/** Generates every texture, then idles. The shell shows the start screen. */
export class BootScene extends BaseScene {
  constructor() {
    super('Boot');
  }

  protected onPreload(): void {
    const px = TUNING.tile / 12;
    art.spritesheetFromPixels(this, 'player', PLAYER_FRAMES, PALETTE, 4);
    art.spritesheetFromPixels(this, 'slime', SLIME_FRAMES, PALETTE, 4);
    art.spritesheetFromPixels(this, 'coin', COIN_FRAMES, PALETTE, 4);
    art.fromPixels(this, 'tile-grass', groundTile(true), TILE_PALETTE, px);
    art.fromPixels(this, 'tile-dirt', groundTile(false), TILE_PALETTE, px);
    art.fromPixels(this, 'tile-brick', BRICK_TILE, TILE_PALETTE, px);

    const t = TUNING.tile;
    art.fromGraphics(this, 'spikes', t, t / 2, (g) => {
      g.fillStyle(0xcfd8dc);
      for (let i = 0; i < 3; i++) g.fillTriangle(i * 16, t / 2, i * 16 + 8, 0, i * 16 + 16, t / 2);
      g.fillStyle(0x90a4ae);
      for (let i = 0; i < 3; i++) g.fillTriangle(i * 16 + 8, t / 2, i * 16 + 8, 0, i * 16 + 16, t / 2);
    });
    art.fromGraphics(this, 'flag', 40, t * 3, (g) => {
      g.fillStyle(0xeceff1).fillRect(4, 0, 5, t * 3);
      g.fillStyle(0xffd166).fillCircle(6.5, 4, 6);
      g.fillStyle(0xe94560).fillTriangle(9, 10, 40, 22, 9, 34);
    });
    art.gradientTexture(this, 'sky', this.W, this.H, ['#5ec8ff', '#b8ecff', '#e9fbff']);
    art.fromGraphics(this, 'hills', 1280, 260, (g) => {
      g.fillStyle(0x8fd694);
      g.fillEllipse(220, 260, 640, 320);
      g.fillEllipse(820, 260, 760, 380);
      g.fillStyle(0x6cc070);
      g.fillEllipse(560, 260, 520, 220);
      g.fillEllipse(1180, 260, 480, 260);
    });
    art.fromGraphics(this, 'cloud', 160, 64, (g) => {
      g.fillStyle(0xffffff, 1);
      g.fillCircle(40, 40, 24).fillCircle(78, 30, 30).fillCircle(116, 40, 24).fillRect(40, 40, 76, 24);
    });
  }

  protected onCreate(): void {
    this.anims.create({ key: 'coin-spin', frames: this.anims.generateFrameNumbers('coin', { start: 0, end: 3 }), frameRate: TUNING.anim.coinFps, repeat: -1 });
  }
}
