import * as Phaser from 'phaser';
import type { BaseScene } from '@/game/core/BaseScene';
import { TUNING } from '../data/tuning';
import type { Terrain } from './Terrain';

type MBody = MatterJS.BodyType;
const B = TUNING.bike;

export interface BikeInput { gas: boolean; brake: boolean; leanBack: boolean; leanForward: boolean }

/**
 * A dirt bike in Matter: a chassis sprite (bike + rider, 3 lean frames) and two wheel images joined by springy
 * constraints (the suspension). The rear wheel drives; leaning spins the chassis (strongly in the air).
 * Wheel contacts come from collision events, so `airborne` also counts ramps and rocks.
 */
export class Bike {
  readonly frame: Phaser.Physics.Matter.Sprite;
  readonly rear: Phaser.Physics.Matter.Image;
  readonly front: Phaser.Physics.Matter.Image;
  private readonly wheels: Phaser.Physics.Matter.Image[];
  private readonly shadow: Phaser.GameObjects.Image;
  private readonly contacts = new Map<MBody, number>();
  private readonly head = { x: 0, y: 0 };
  private readonly exhaust = { x: 0, y: 0 };

  constructor(private scene: BaseScene, x: number, groundY: number) {
    const y = groundY - B.spawnLift;
    const group = scene.matter.world.nextGroup(true); // negative group: the bike's parts never collide with each other
    this.frame = scene.matter.add.sprite(x, y, 'bike', 0, {
      shape: { type: 'rectangle', width: B.chassis.w, height: B.chassis.h },
      density: B.chassis.density, friction: B.chassis.friction, collisionFilter: { group }, label: 'chassis',
    }).setDepth(20);
    const wheel = (dx: number) => scene.matter.add.image(x + dx, y + B.axleY, 'wheel', undefined, {
      shape: { type: 'circle', radius: B.wheel.r },
      density: B.wheel.density, friction: B.wheel.friction, frictionStatic: B.wheel.frictionStatic, restitution: B.wheel.restitution,
      collisionFilter: { group }, label: 'wheel',
    }).setDepth(21);
    this.rear = wheel(-B.axleX);
    this.front = wheel(B.axleX);
    this.wheels = [this.rear, this.front];
    for (const [w, dx] of [[this.rear, -B.axleX], [this.front, B.axleX]] as const) {
      scene.matter.add.constraint(this.frame.body as MBody, w.body as MBody, 0, B.suspension.stiffness, { pointA: { x: dx, y: B.axleY }, damping: B.suspension.damping });
    }
    this.contacts.set(this.rear.body as MBody, 0);
    this.contacts.set(this.front.body as MBody, 0);
    this.shadow = scene.add.image(x, groundY, 'shadow').setDepth(15);
    scene.matter.world.on('collisionstart', this.onContactStart, this);
    scene.matter.world.on('collisionend', this.onContactEnd, this);
  }

  get airborne(): boolean {
    return this.contacts.get(this.rear.body as MBody) === 0 && this.contacts.get(this.front.body as MBody) === 0;
  }

  /** Chassis speed in px per step. */
  get speed(): number {
    const v = (this.frame.body as MBody).velocity;
    return Math.hypot(v.x, v.y);
  }

  update(dt: number, inp: BikeInput, terrain: Terrain): void {
    const k = dt / (1000 / 60);
    const rb = this.rear.body as MBody;
    const D = B.drive;
    if (inp.gas) this.rear.setAngularVelocity(Math.min(rb.angularVelocity + D.accel * k, D.maxAngVel));
    else if (inp.brake) {
      this.rear.setAngularVelocity(rb.angularVelocity * D.brake);
      this.front.setAngularVelocity((this.front.body as MBody).angularVelocity * D.brake);
    }
    const lean = (inp.leanForward ? 1 : 0) - (inp.leanBack ? 1 : 0);
    if (lean !== 0) this.spin(lean * (this.airborne ? B.lean.air : B.lean.ground) * k);
    this.frame.setFrame(lean < 0 ? 1 : lean > 0 ? 2 : 0);
    this.updateShadow(terrain);
  }

  /**
   * Lean: turn the whole bike about the chassis centre. Spinning only the chassis does nothing — the wheel
   * constraints pull it straight back — so each wheel also gets the velocity of that rotation (ω × r).
   */
  private spin(dw: number): void {
    const cb = this.frame.body as MBody;
    const av = cb.angularVelocity;
    if (Math.abs(av + dw) > B.lean.max && Math.sign(dw) === Math.sign(av)) return;
    this.frame.setAngularVelocity(av + dw);
    for (const w of this.wheels) {
      const wb = w.body as MBody;
      const rx = wb.position.x - cb.position.x;
      const ry = wb.position.y - cb.position.y;
      w.setVelocity(wb.velocity.x - dw * ry, wb.velocity.y + dw * rx);
    }
  }

  /** The shadow stays on the ground under the bike and fades with height. */
  updateShadow(terrain: Terrain): void {
    const gy = terrain.heightAt(this.frame.x);
    const height = Math.max(0, gy - (this.frame.y + B.axleY + B.wheel.r));
    this.shadow.setPosition(this.frame.x, gy + 2).setAlpha(Phaser.Math.Clamp(1 - height / 260, 0.15, 1)).setScale(Phaser.Math.Clamp(1 - height / 600, 0.5, 1), 1);
  }

  /** World position of the rider's helmet (crash when it touches the ground). */
  headPoint(): { x: number; y: number } {
    return this.local(B.head.x, B.head.y, this.head);
  }

  /** World position of the silencer (exhaust puffs). */
  exhaustPoint(): { x: number; y: number } {
    return this.local(-53, -5, this.exhaust);
  }

  /** Put the bike upright and still at x, standing on the ground. */
  reset(x: number, groundY: number): void {
    const y = groundY - B.spawnLift;
    this.frame.setPosition(x, y).setRotation(0).setVelocity(0, 0).setAngularVelocity(0);
    this.rear.setPosition(x - B.axleX, y + B.axleY).setRotation(0).setVelocity(0, 0).setAngularVelocity(0);
    this.front.setPosition(x + B.axleX, y + B.axleY).setRotation(0).setVelocity(0, 0).setAngularVelocity(0);
    for (const key of this.contacts.keys()) this.contacts.set(key, 0);
  }

  destroy(): void {
    this.scene.matter.world?.off('collisionstart', this.onContactStart, this);
    this.scene.matter.world?.off('collisionend', this.onContactEnd, this);
  }

  private local(lx: number, ly: number, out: { x: number; y: number }): { x: number; y: number } {
    const c = Math.cos(this.frame.rotation);
    const s = Math.sin(this.frame.rotation);
    out.x = this.frame.x + lx * c - ly * s;
    out.y = this.frame.y + lx * s + ly * c;
    return out;
  }

  private onContactStart(event: Phaser.Physics.Matter.Events.CollisionStartEvent): void {
    for (const pair of event.pairs) this.count(pair.bodyA, pair.bodyB, 1);
  }

  private onContactEnd(event: Phaser.Physics.Matter.Events.CollisionEndEvent): void {
    for (const pair of event.pairs) this.count(pair.bodyA, pair.bodyB, -1);
  }

  private count(a: MBody, b: MBody, d: number): void {
    if (this.contacts.has(a) && b.isStatic) this.contacts.set(a, Math.max(0, this.contacts.get(a)! + d));
    if (this.contacts.has(b) && a.isStatic) this.contacts.set(b, Math.max(0, this.contacts.get(b)! + d));
  }
}
