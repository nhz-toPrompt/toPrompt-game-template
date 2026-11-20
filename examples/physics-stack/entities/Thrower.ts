import * as Phaser from 'phaser';
import type { BaseScene } from '@/game/core/BaseScene';
import { TUNING } from '../data/tuning';

const L = TUNING.launch;
const SAMPLES = 6;
/** Matter gravity per 1/60 s step², for the aim preview (gravity.y × gravity.scale × step²). */
const G_STEP = 0.001 * (1000 / 60) * (1000 / 60);

/** Grab the stone at the launch spot, drag inside the ring, release to throw with your drag velocity. */
export class Thrower {
  stone: Phaser.Physics.Matter.Image | null = null;
  dragging = false;
  private xs = new Float64Array(SAMPLES);
  private ys = new Float64Array(SAMPLES);
  private ts = new Float64Array(SAMPLES);
  private n = 0;
  private dots: Phaser.GameObjects.Image[] = [];
  private vx = 0;
  private vy = 0;

  constructor(private scene: BaseScene, private onThrow: (stone: Phaser.Physics.Matter.Image) => void) {
    for (let i = 0; i < 7; i++) this.dots.push(scene.add.image(0, 0, 'aim-dot').setVisible(false).setDepth(20).setAlpha(1 - i * 0.12));
    scene.input.on('pointerdown', this.down, this);
    scene.input.on('pointermove', this.move, this);
    scene.input.on('pointerup', this.up, this);
    scene.input.on('pointerupoutside', this.up, this);
  }

  /** Place a fresh stone at the launch spot (created dynamic, then frozen so it can be thrown later). */
  load(): void {
    const S = TUNING.stone;
    const s = this.scene.matter.add.image(L.x, L.y, 'stone', undefined, {
      shape: { type: 'circle', radius: S.radius }, density: S.density, friction: S.friction, restitution: S.restitution, label: 'stone',
    });
    s.setStatic(true).setDepth(15);
    this.stone = s;
    this.scene.fx.fadeIn(s, 160);
    this.scene.fx.pulse(s, 1.15, 180);
  }

  private down(p: Phaser.Input.Pointer): void {
    if (!this.stone || this.dragging || !this.stone.isStatic()) return;
    if (Phaser.Math.Distance.Between(p.worldX, p.worldY, this.stone.x, this.stone.y) > L.grabRadius) return;
    this.dragging = true;
    this.n = 0;
    this.scene.sfx.play('click');
    this.scene.fx.squash(this.stone, { x: 1.15, y: 0.88, ms: 90 });
    this.move(p);
  }

  private move(p: Phaser.Input.Pointer): void {
    if (!this.dragging || !this.stone) return;
    let x = p.worldX;
    let y = p.worldY;
    const d = Phaser.Math.Distance.Between(L.x, L.y, x, y);
    if (d > L.radius) { x = L.x + ((x - L.x) / d) * L.radius; y = L.y + ((y - L.y) / d) * L.radius; }
    this.stone.setPosition(x, y);
    const i = this.n % SAMPLES;
    this.xs[i] = x; this.ys[i] = y; this.ts[i] = this.scene.time.now;
    this.n++;
  }

  private up(): void {
    if (!this.dragging || !this.stone) return;
    this.dragging = false;
    this.dots.forEach((d) => d.setVisible(false));
    this.velocity();
    const speed = Math.hypot(this.vx, this.vy);
    if (speed < TUNING.minThrowSpeed) {
      // Too gentle: put it back.
      this.scene.tweens.add({ targets: this.stone, x: L.x, y: L.y, duration: TUNING.feel.returnMs, ease: 'Back.easeOut' });
      return;
    }
    const stone = this.stone;
    this.stone = null;
    stone.setStatic(false);
    stone.setVelocity(this.vx, this.vy);
    stone.setAngularVelocity(this.vx * 0.01);
    this.onThrow(stone);
  }

  /** Throw velocity (px per step) from the last drag samples. */
  private velocity(): void {
    const count = Math.min(this.n, SAMPLES);
    this.vx = 0; this.vy = 0;
    if (count < 2) return;
    const last = (this.n - 1) % SAMPLES;
    const first = (this.n - count) % SAMPLES;
    const dt = Math.max(1, this.ts[last] - this.ts[first]);
    let vx = ((this.xs[last] - this.xs[first]) / dt) * TUNING.throwPower;
    let vy = ((this.ys[last] - this.ys[first]) / dt) * TUNING.throwPower;
    const sp = Math.hypot(vx, vy);
    if (sp > TUNING.maxThrowSpeed) { vx *= TUNING.maxThrowSpeed / sp; vy *= TUNING.maxThrowSpeed / sp; }
    this.vx = vx; this.vy = vy;
  }

  /** Called every frame: aim preview while dragging (no allocation). */
  update(): void {
    if (!this.dragging || !this.stone) return;
    this.velocity();
    const show = Math.hypot(this.vx, this.vy) >= TUNING.minThrowSpeed;
    for (let i = 0; i < this.dots.length; i++) {
      const t = (i + 1) * 5;
      this.dots[i].setVisible(show).setPosition(this.stone.x + this.vx * t, this.stone.y + this.vy * t + 0.5 * G_STEP * TUNING.gravity * t * t);
    }
  }

  destroy(): void {
    const input = this.scene.input;
    if (!input) return;
    input.off('pointerdown', this.down, this);
    input.off('pointermove', this.move, this);
    input.off('pointerup', this.up, this);
    input.off('pointerupoutside', this.up, this);
  }
}
