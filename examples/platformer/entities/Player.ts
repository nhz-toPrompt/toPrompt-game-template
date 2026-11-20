import * as Phaser from 'phaser';
import type { BaseScene } from '@/game/core/BaseScene';
import { TUNING } from '../data/tuning';

const P = TUNING.player;

/** Player with coyote time, jump buffering, variable jump height and squash/stretch. */
export class Player {
  readonly sprite: Phaser.Physics.Arcade.Sprite;
  private lastGroundAt = -Infinity;
  private lastJumpPressAt = -Infinity;
  private wasOnFloor = true;
  private peakFallSpeed = 0;
  private invulnUntil = 0;
  private runFrameTimer = 0;

  constructor(private scene: BaseScene, x: number, y: number) {
    this.sprite = scene.physics.add.sprite(x, y, 'player', 0);
    this.sprite.setOrigin(0.5, 1).setDepth(10).setCollideWorldBounds(true);
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    body.setSize(P.body.width, P.body.height);
    body.setOffset((this.sprite.width - P.body.width) / 2, this.sprite.height - P.body.height);
    body.setMaxVelocity(P.runSpeed * 2, P.maxFallSpeed);
  }

  get body(): Phaser.Physics.Arcade.Body {
    return this.sprite.body as Phaser.Physics.Arcade.Body;
  }

  get invulnerable(): boolean {
    return this.scene.time.now < this.invulnUntil;
  }

  update(time: number, dt: number): void {
    const c = this.scene.controls;
    const body = this.body;
    const onFloor = body.blocked.down;
    const s = dt / 1000;

    if (onFloor) this.lastGroundAt = time;
    if (c.justDown('action1') || c.justDown('up')) this.lastJumpPressAt = time;

    // Horizontal: accelerate towards the target speed (snappy but not instant).
    const target = c.axis().x * P.runSpeed;
    const accel = (onFloor ? P.groundAccel : P.airAccel) * s;
    const vx = body.velocity.x;
    body.setVelocityX(vx < target ? Math.min(vx + accel, target) : Math.max(vx - accel, target));
    if (target !== 0) this.sprite.setFlipX(target < 0);

    // Jump with coyote time + buffer.
    const canJump = time - this.lastGroundAt <= P.coyoteMs;
    const wantsJump = time - this.lastJumpPressAt <= P.jumpBufferMs;
    if (canJump && wantsJump) {
      body.setVelocityY(-P.jumpVelocity);
      this.lastGroundAt = -Infinity;
      this.lastJumpPressAt = -Infinity;
      this.scene.sfx.play('jump');
      this.scene.fx.squash(this.sprite, { x: 0.78, y: 1.22, ms: 120 });
    }
    // Variable jump height: releasing early cuts the rise.
    if ((c.justUp('action1') || c.justUp('up')) && body.velocity.y < 0) {
      body.setVelocityY(body.velocity.y * P.jumpCut);
    }

    // Landing feedback.
    if (!onFloor) this.peakFallSpeed = Math.max(this.peakFallSpeed, body.velocity.y);
    if (onFloor && !this.wasOnFloor) {
      if (this.peakFallSpeed > TUNING.feel.landSquashMinFall) {
        this.scene.fx.squash(this.sprite, { x: 1.25, y: 0.75, ms: 110 });
        this.scene.fx.burst(this.sprite.x, this.sprite.y, { color: 0xd9c7a3, count: 6, speed: [40, 120], lifespan: TUNING.feel.landDustLifespan, size: 5 });
      }
      this.peakFallSpeed = 0;
    }
    this.wasOnFloor = onFloor;

    // Animation frames (no anims needed for 4 frames).
    if (!onFloor) this.sprite.setFrame(3);
    else if (Math.abs(body.velocity.x) > 20) {
      this.runFrameTimer += dt;
      this.sprite.setFrame(Math.floor(this.runFrameTimer / TUNING.anim.runFrameMs) % 2 === 0 ? 1 : 2);
    } else {
      this.runFrameTimer = 0;
      this.sprite.setFrame(0);
    }
  }

  bounce(): void {
    this.body.setVelocityY(-TUNING.player.stompBounce);
    this.lastGroundAt = -Infinity;
  }

  hurt(fromX: number): void {
    this.invulnUntil = this.scene.time.now + P.invulnMs;
    const dir = this.sprite.x < fromX ? -1 : 1;
    this.body.setVelocity(dir * P.knockbackX, -P.knockbackY);
    this.scene.tweens.add({ targets: this.sprite, alpha: 0.25, duration: TUNING.feel.hurtBlinkMs, yoyo: true, repeat: Math.floor(P.invulnMs / (TUNING.feel.hurtBlinkMs * 2)) - 1, onComplete: () => this.sprite.setAlpha(1) });
  }

  respawn(x: number, y: number): void {
    this.sprite.setPosition(x, y);
    this.body.reset(x, y);
    this.peakFallSpeed = 0;
  }
}
