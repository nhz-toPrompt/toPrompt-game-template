import * as Phaser from 'phaser';
import { BaseScene, type SceneData } from '@/game/core/BaseScene';
import { LEVELS, PIECE_SIZE } from '../data/levels';
import { TUNING } from '../data/tuning';
import { Thrower } from '../entities/Thrower';

type Phase = 'aim' | 'flying' | 'done';
const MATERIAL_PITCH = TUNING.impact.pitch;

/** Topple the tower: knock every golden idol over (or off the platform) with a limited pile of stones. */
export class StackScene extends BaseScene {
  private thrower!: Thrower;
  private idols: Phaser.Physics.Matter.Image[] = [];
  private toppled = new Set<Phaser.Physics.Matter.Image>();
  private dynamicBodies: Phaser.Physics.Matter.Image[] = [];
  private clouds: Phaser.GameObjects.Image[] = [];
  private stonesLeft = 0;
  private score = 0;
  private phase: Phase = 'aim';
  private stillMs = 0;
  private flyMs = 0;
  private soundWindowStart = 0;
  private soundsInWindow = 0;
  private graceUsed = false;

  constructor() {
    super('Stack');
  }

  protected onCreate(data?: SceneData): void {
    const def = LEVELS[(this.level - 1) % LEVELS.length];
    const P = TUNING.platform;
    this.score = data?.score ?? 0;
    this.stonesLeft = def.stones;
    this.idols = [];
    this.toppled = new Set();
    this.dynamicBodies = [];
    this.phase = 'aim';
    this.graceUsed = false;

    // Scenery.
    this.add.image(0, 0, 'sky').setOrigin(0);
    this.add.image(0, TUNING.groundTop + 20, 'mountains').setOrigin(0, 1).setAlpha(0.85);
    this.clouds = [0, 1, 2].map((i) => this.add.image(this.rng.float(0, this.W), 70 + i * 55, 'cloud').setAlpha(0.8 - i * 0.15).setScale(1 - i * 0.2));
    this.add.image(0, TUNING.groundTop, 'ground').setOrigin(0);
    this.add.image(P.x, P.top + P.height, 'plinth').setOrigin(0.5, 0);
    this.add.image(TUNING.launch.x, TUNING.launch.y, 'ring').setAlpha(0.8);
    const flag = this.add.image(TUNING.launch.x - 120, TUNING.groundTop, 'flag').setOrigin(0.1, 1);
    this.tweens.add({ targets: flag, scaleX: 0.85, duration: TUNING.ambient.flagWaveMs, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    this.text(this.W / 2, 120, `${this.level}. ${def.name}`, { fontSize: '30px', fontStyle: 'bold', stroke: '#1d2b44', strokeThickness: 5 }).setOrigin(0.5);

    // Static world: ground, walls, platform.
    this.matter.world.setBounds(0, -2000, this.W, this.H + 2000, 64, true, true, false, false);
    this.matter.add.rectangle(this.W / 2, TUNING.groundTop + (this.H - TUNING.groundTop) / 2, this.W, this.H - TUNING.groundTop, { isStatic: true, label: 'ground' });
    this.add.image(P.x, P.top + P.height / 2, 'platform');
    this.matter.add.rectangle(P.x, P.top + P.height / 2, P.width, P.height, { isStatic: true, label: 'platform' });

    // Tower.
    for (const piece of def.pieces) {
      const size = PIECE_SIZE[piece.kind];
      const opts = piece.kind === 'idol' ? TUNING.idol : TUNING.block;
      const img = this.matter.add.image(P.x + piece.x, P.top - piece.y - size.h / 2, piece.kind, undefined, {
        density: opts.density, friction: opts.friction, restitution: opts.restitution, label: piece.kind, chamfer: { radius: 3 },
      });
      img.setDepth(piece.kind === 'idol' ? 12 : 10);
      this.dynamicBodies.push(img);
      if (piece.kind === 'idol') this.idols.push(img);
    }

    this.thrower = new Thrower(this, (stone) => this.thrown(stone));
    this.thrower.load();

    this.matter.world.on('collisionstart', this.onCollide, this);

    this.stat('level', this.level);
    this.stat('stones', this.stonesLeft);
    this.stat('idols', `0/${this.idols.length}`);
    this.stat('score', this.score);
  }

  protected onUpdate(_time: number, dt: number): void {
    for (const c of this.clouds) {
      c.x += (TUNING.ambient.cloudSpeed * dt) / 1000;
      if (c.x > this.W + 120) c.x = -120;
    }
    this.thrower.update();
    this.checkIdols();
    if (this.phase !== 'flying') return;

    this.flyMs += dt;
    let moving = false;
    for (const b of this.dynamicBodies) {
      const body = b.body as MatterJS.BodyType;
      if (b.y < this.H + 100 && (body.speed > TUNING.settle.speed || body.angularSpeed > TUNING.settle.angularSpeed)) { moving = true; break; }
    }
    this.stillMs = moving ? 0 : this.stillMs + dt;
    if (this.stillMs >= TUNING.settle.holdMs || this.flyMs >= TUNING.settle.maxWaitMs) this.settled();
  }

  protected onShutdown(): void {
    // Matter and input plugins shut down before this hook and drop their own listeners; just be defensive.
    this.matter.world?.off('collisionstart', this.onCollide, this);
    this.thrower?.destroy();
  }

  private thrown(stone: Phaser.Physics.Matter.Image): void {
    this.stonesLeft--;
    this.stat('stones', this.stonesLeft);
    this.dynamicBodies.push(stone);
    this.phase = 'flying';
    this.stillMs = 0;
    this.flyMs = 0;
    this.sfx.noise({ duration: 0.12, filter: 'bandpass', freq: 900, slideTo: 2400, volume: 0.22 });
    this.sfx.play('shoot');
    this.fx.shake(TUNING.feel.throwShake, 80);
    this.fx.trail(stone, { color: 0xffffff, length: 10, size: 10 });
  }

  /** Instant reward the moment an idol tips over or drops off the platform. */
  private checkIdols(): void {
    const line = TUNING.platform.top + TUNING.toppledBelow;
    for (const idol of this.idols) {
      if (this.toppled.has(idol)) continue;
      const tipped = Math.abs(Phaser.Math.Angle.WrapDegrees(idol.angle)) > TUNING.toppledAngle;
      if (!tipped && idol.y < line) continue;
      this.toppled.add(idol);
      this.score += TUNING.score.idol;
      this.sfx.play('powerUp');
      this.fx.burst(idol.x, idol.y, { color: 0xf2c14e, count: TUNING.feel.idolBurstCount, lifespan: TUNING.feel.idolBurstLifespan, size: 8 });
      this.fx.popText(idol.x, idol.y - 40, `+${TUNING.score.idol}`, { color: '#ffe08a', size: 30 });
      this.stat('score', this.score);
      this.stat('idols', `${this.toppled.size}/${this.idols.length}`);
    }
  }

  private settled(): void {
    this.phase = 'aim';
    if (this.toppled.size === this.idols.length) {
      this.phase = 'done';
      const bonus = TUNING.score.levelClear + this.stonesLeft * TUNING.score.stoneLeft;
      this.score += bonus;
      this.fx.popText(this.W / 2, this.H / 2, `Clear! +${bonus}`, { color: '#ffe08a', size: 40 });
      this.levelComplete({ level: this.level, score: this.score, stats: { 'Idols': `${this.toppled.size}/${this.idols.length}`, 'Stones left': this.stonesLeft } });
      return;
    }
    if (this.stonesLeft <= 0) {
      if (!this.graceUsed) {
        // Last stone: give teetering idols a moment to fall before deciding.
        this.graceUsed = true;
        this.phase = 'flying';
        this.stillMs = 0;
        this.flyMs = TUNING.settle.maxWaitMs - TUNING.settle.lastStoneGraceMs;
        return;
      }
      this.phase = 'done';
      this.gameOver({ score: this.score, won: false, stats: { Level: this.level, Idols: `${this.toppled.size}/${this.idols.length}` } });
      return;
    }
    this.thrower.load();
  }

  private onCollide(event: Phaser.Physics.Matter.Events.CollisionStartEvent): void {
    const now = this.time.now;
    if (now - this.soundWindowStart > 100) { this.soundWindowStart = now; this.soundsInWindow = 0; }
    const I = TUNING.impact;
    for (const pair of event.pairs) {
      const a = pair.bodyA;
      const b = pair.bodyB;
      const speed = Math.hypot(a.velocity.x - b.velocity.x, a.velocity.y - b.velocity.y);
      if (speed < I.soundMin) continue;
      const support = pair.collision.supports[0] ?? a.position;
      if (this.soundsInWindow < I.maxSoundsPer100ms) {
        this.soundsInWindow++;
        const label = MATERIAL_PITCH[a.label] ? a.label : b.label;
        this.sfx.tone({ freq: (MATERIAL_PITCH[label] ?? 300) * (0.85 + Math.min(speed, 20) / 60), type: 'triangle', duration: 0.05, volume: Math.min(0.35, 0.06 + speed / 40) });
        this.sfx.noise({ duration: 0.04, filter: 'lowpass', freq: 700, volume: Math.min(0.25, speed / 50) });
      }
      this.fx.burst(support.x, support.y, { color: 0xd9c7a3, count: I.dustCount, speed: [30, 120], lifespan: I.dustLifespan, size: 5 });
      if (speed > I.shakeMin) {
        this.fx.shake(0.004, 90);
        this.fx.hitStop(TUNING.feel.hitStopMs);
      }
    }
  }
}
