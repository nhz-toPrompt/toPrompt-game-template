import * as Phaser from 'phaser';
import type { BaseScene } from '@/game/core/BaseScene';
import { TUNING } from '../data/tuning';

/** Patrolling enemy: walks until a wall or a ledge, then turns around. Stompable. */
export class Slime {
  readonly sprite: Phaser.Physics.Arcade.Sprite;
  private dir = -1;
  private frameTimer = 0;
  alive = true;

  constructor(private scene: BaseScene, x: number, y: number, private isSolidAt: (x: number, y: number) => boolean) {
    this.sprite = scene.physics.add.sprite(x, y, 'slime', 0);
    this.sprite.setOrigin(0.5, 1).setDepth(8);
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    body.setSize(TUNING.enemy.body.width, TUNING.enemy.body.height);
    body.setOffset((this.sprite.width - TUNING.enemy.body.width) / 2, this.sprite.height - TUNING.enemy.body.height);
    this.sprite.setData('slime', this);
  }

  update(dt: number): void {
    if (!this.alive) return;
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    if (body.blocked.left) this.dir = 1;
    else if (body.blocked.right) this.dir = -1;
    else if (body.blocked.down) {
      const aheadX = this.sprite.x + this.dir * (TUNING.enemy.body.width / 2 + 4);
      if (!this.isSolidAt(aheadX, this.sprite.y + 4)) this.dir *= -1;
    }
    body.setVelocityX(this.dir * TUNING.enemy.speed);
    this.sprite.setFlipX(this.dir > 0);
    this.frameTimer += dt;
    this.sprite.setFrame(Math.floor(this.frameTimer / TUNING.anim.slimeFrameMs) % 2);
  }

  squish(): void {
    this.alive = false;
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    body.enable = false;
    this.scene.tweens.add({
      targets: this.sprite, scaleY: 0.2, scaleX: 1.5, alpha: 0, duration: TUNING.feel.squishMs, ease: 'Quad.easeOut',
      onComplete: () => this.sprite.setVisible(false),
    });
  }
}
