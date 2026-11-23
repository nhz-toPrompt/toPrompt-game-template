import * as Phaser from 'phaser';
import { BaseScene, type SceneData } from '@/game/core/BaseScene';
import type { ToneOptions } from '@/game/core/soundSynth';
import { LEVELS, START_X, type LevelDef } from '../data/levels';
import { TUNING } from '../data/tuning';
import { Bike, type BikeInput } from '../entities/Bike';
import { Terrain } from '../entities/Terrain';

type State = 'ride' | 'crashed' | 'done';
const MELODY = [196, 233, 262, 294, 262, 233, 196, null, 175, 196, 233, 196, 175, 147, 175, null].map((freq) => ({ freq, beats: 0.5 }));

/** Ride the track to the finish gate: gas, brake, lean; flips score; the helmet touching the ground costs a heart. */
export class RideScene extends BaseScene {
  private def!: LevelDef;
  private terrain!: Terrain;
  private bike!: Bike;
  private state: State = 'ride';
  private score = 0;
  private hearts: number = TUNING.hearts;
  private flips = 0;
  private elapsedMs = 0;
  private crashMs = 0;
  private respawnX = START_X;
  private checkpoints: Array<{ x: number; flag: Phaser.GameObjects.Image; passed: boolean }> = [];
  private clouds: Phaser.GameObjects.Image[] = [];
  private airRotation = 0;
  private airMs = 0;
  private lastAngle = 0;
  private engineMs = 0;
  private exhaustMs = 0;
  private stopMusic: (() => void) | null = null;
  private readonly inp: BikeInput = { gas: false, brake: false, leanBack: false, leanForward: false };
  private readonly engineTone: ToneOptions = { freq: 60, type: 'sawtooth', duration: 0.06, volume: TUNING.engine.volume };
  private readonly exhaustPuff = { color: 0xd8cfc2, count: 2, speed: [20, 60] as [number, number], lifespan: TUNING.feel.exhaustLifespan, size: 7 };

  constructor() {
    super('Ride');
  }

  protected onCreate(data?: SceneData): void {
    this.def = LEVELS[(this.level - 1) % LEVELS.length];
    this.state = 'ride';
    this.score = data?.score ?? 0;
    this.hearts = TUNING.hearts;
    this.flips = 0;
    this.elapsedMs = 0;
    this.respawnX = START_X;
    this.airRotation = 0;
    this.airMs = 0;
    this.lastAngle = 0;
    const worldEnd = this.def.ground[this.def.ground.length - 1][0];

    // Background, back to front: sky with the sun (fixed), mesas, far dunes, near dunes with cacti (parallax).
    this.add.image(0, 0, 'sky').setOrigin(0).setScrollFactor(0).setDepth(-10);
    const layer = (key: string, factor: number, bottom: number, depth: number) => {
      for (let x = 0; x < worldEnd * factor + this.W; x += 1280) this.add.image(x, bottom, key).setOrigin(0, 1).setScrollFactor(factor, 0).setDepth(depth);
    };
    layer('mesas', 0.1, this.H - 150, -9);
    layer('dunes-far', 0.25, this.H - 90, -8);
    layer('dunes-near', 0.5, this.H, -7);
    this.clouds = [0, 1, 2, 3].map((i) => this.add.image(160 + i * 380, 70 + (i % 2) * 60, 'cloud').setScrollFactor(0.05, 0).setDepth(-9.5).setAlpha(0.9 - (i % 2) * 0.2));

    // Track, scenery, checkpoints and the finish gate.
    this.terrain = new Terrain(this, this.def);
    for (const [kind, x] of this.def.decor) this.add.image(x, this.terrain.heightAt(x) + 8, kind).setOrigin(0.5, 1).setDepth(9);
    this.checkpoints = this.def.checkpoints.map((x) => ({ x, passed: false, flag: this.add.image(x, this.terrain.heightAt(x) + 6, 'flag').setOrigin(0.2, 1).setDepth(9) }));
    this.add.image(this.def.finish, this.terrain.heightAt(this.def.finish) + 8, 'finish').setOrigin(0.5, 1).setDepth(9);
    const title = this.text(this.W / 2, 150, `${this.level}. ${this.def.name}`, { fontSize: '34px', fontStyle: 'bold', stroke: '#5a3418', strokeThickness: 6 })
      .setOrigin(0.5).setScrollFactor(0).setDepth(50);
    this.tweens.add({ targets: title, alpha: 0, y: 120, delay: TUNING.feel.titleMs, duration: TUNING.feel.titleFadeMs });

    this.bike = new Bike(this, START_X, this.terrain.heightAt(START_X));
    const cam = this.cameras.main;
    const C = TUNING.camera;
    cam.setBounds(0, -400, worldEnd, this.H + 700);
    cam.startFollow(this.bike.frame, false, C.lerpX, C.lerpY);
    cam.setFollowOffset(C.offsetX, C.offsetY);

    this.stat('score', this.score);
    this.stat('time', 0);
    this.stat('flips', 0);
    this.stat('hearts', this.hearts);
    this.stopMusic = this.sfx.sequence(MELODY, { bpm: TUNING.music.bpm, type: 'triangle', volume: TUNING.music.volume, loop: true });
  }

  protected onUpdate(_time: number, dt: number): void {
    for (const c of this.clouds) {
      c.x += (TUNING.ambient.cloudSpeed * dt) / 1000;
      if (c.x > this.W + 1400) c.x = -200;
    }
    if (this.state === 'done') {
      this.bike.updateShadow(this.terrain);
      return;
    }
    this.elapsedMs += dt;
    this.stat('time', Math.floor(this.elapsedMs / 1000));
    if (this.state === 'crashed') {
      this.bike.updateShadow(this.terrain);
      this.crashMs -= dt;
      if (this.crashMs <= 0) this.respawn();
      return;
    }

    const c = this.controls;
    this.inp.gas = c.isDown('right');
    this.inp.brake = c.isDown('left');
    this.inp.leanBack = c.isDown('up');
    this.inp.leanForward = c.isDown('down');
    this.bike.update(dt, this.inp, this.terrain);
    this.trackFlips(dt);
    this.engineFeel(dt);

    const frame = this.bike.frame;
    for (const cp of this.checkpoints) if (!cp.passed && frame.x >= cp.x) this.passCheckpoint(cp);
    const head = this.bike.headPoint();
    if (head.y + TUNING.bike.head.r > this.terrain.heightAt(head.x) || frame.y > TUNING.crash.fallBelow) this.crash();
    else if (frame.x >= this.def.finish) this.finish();
  }

  /** Compact state for replay traces and fix reports (core/replay calls it when present). */
  debugState(): Record<string, unknown> {
    const f = this.bike?.frame;
    return f ? { x: Math.round(f.x), y: Math.round(f.y), angle: Math.round(f.angle), state: this.state, hearts: this.hearts, airborne: this.bike.airborne, speed: +this.bike.speed.toFixed(1) } : {};
  }

  protected onShutdown(): void {
    this.stopMusic?.();
    this.stopMusic = null;
    this.bike?.destroy();
  }

  /** Whole turns of the chassis while airborne, paid out on landing. */
  private trackFlips(dt: number): void {
    const angle = this.bike.frame.rotation;
    if (this.bike.airborne) {
      this.airRotation += Phaser.Math.Angle.Wrap(angle - this.lastAngle);
      this.airMs += dt;
    } else if (this.airMs > 0) {
      const degrees = Math.abs(Phaser.Math.RadToDeg(this.airRotation));
      const turns = Math.floor((degrees + 360 - TUNING.flip.minDegrees) / 360);
      const f = this.bike.frame;
      if (turns > 0) {
        this.flips += turns;
        this.score += turns * TUNING.score.flip;
        this.stat('flips', this.flips);
        this.stat('score', this.score);
        this.sfx.play('powerUp');
        this.fx.burst(f.x, f.y - 30, { color: 0xffc83d, count: 24, speed: [100, 300], lifespan: TUNING.feel.flipBurstLifespan, size: 8 });
        this.fx.popText(f.x, f.y - 90, turns > 1 ? `${turns}× FLIP! +${turns * TUNING.score.flip}` : `FLIP! +${TUNING.score.flip}`, { color: '#ffe08a', size: 34 });
      }
      if (this.airMs > 250) {
        this.fx.burst(f.x, f.y + TUNING.bike.axleY + TUNING.bike.wheel.r, { color: 0xe3b26b, count: 12, speed: [40, 160], lifespan: TUNING.feel.dustLifespan, size: 7 });
        this.sfx.noise({ duration: 0.12, filter: 'lowpass', freq: 500, volume: 0.25 });
        if (this.bike.speed > TUNING.feel.landShakeMin) this.fx.shake(0.004, 90);
      }
      this.airRotation = 0;
      this.airMs = 0;
    }
    this.lastAngle = angle;
  }

  /** Engine putter pitched by speed, and exhaust puffs while the throttle is open. */
  private engineFeel(dt: number): void {
    if (!this.inp.gas) return;
    this.engineMs += dt;
    this.exhaustMs += dt;
    if (this.engineMs >= TUNING.engine.everyMs) {
      this.engineMs = 0;
      this.engineTone.freq = TUNING.engine.baseFreq + this.bike.speed * TUNING.engine.perSpeed;
      this.sfx.tone(this.engineTone);
    }
    if (this.exhaustMs >= TUNING.feel.exhaustEveryMs) {
      this.exhaustMs = 0;
      const p = this.bike.exhaustPoint();
      this.fx.burst(p.x, p.y, this.exhaustPuff);
    }
  }

  private passCheckpoint(cp: { x: number; flag: Phaser.GameObjects.Image; passed: boolean }): void {
    cp.passed = true;
    cp.flag.setTexture('flag-lit');
    this.respawnX = cp.x;
    this.sfx.play('collect');
    this.fx.pulse(cp.flag);
    this.fx.popText(cp.x, cp.flag.y - 130, 'Checkpoint', { color: '#ffffff', size: 26 });
  }

  private crash(): void {
    this.state = 'crashed';
    this.crashMs = TUNING.crash.pauseMs;
    this.hearts--;
    this.stat('hearts', this.hearts);
    const h = this.bike.headPoint();
    this.sfx.play('hit');
    this.sfx.noise({ duration: 0.3, filter: 'lowpass', freq: 900, slideTo: 150, volume: 0.35 });
    this.fx.hitStop(TUNING.feel.crashHitStopMs);
    this.fx.shake(TUNING.feel.crashShake, 220);
    this.fx.flash(90, 0xff6b4a);
    this.fx.burst(h.x, h.y, { color: 0xe3b26b, count: 22, speed: [80, 260], lifespan: TUNING.feel.dustLifespan, size: 8 });
    if (this.hearts <= 0) {
      this.state = 'done';
      this.stopMusic?.();
      this.time.delayedCall(TUNING.crash.pauseMs, () => this.gameOver({ score: this.score, won: false, stats: { Level: this.level, Flips: this.flips, Time: `${Math.round(this.elapsedMs / 1000)}s` } }));
    }
  }

  private respawn(): void {
    this.bike.reset(this.respawnX, this.terrain.heightAt(this.respawnX));
    this.state = 'ride';
    this.airRotation = 0;
    this.airMs = 0;
    this.lastAngle = 0;
    this.fx.fadeIn(this.bike.frame);
  }

  private finish(): void {
    this.state = 'done';
    const seconds = this.elapsedMs / 1000;
    const bonus = TUNING.score.levelClear + Math.max(0, Math.round((this.def.par - seconds) * TUNING.score.perSecondUnderPar));
    this.score += bonus;
    this.stat('score', this.score);
    const f = this.bike.frame;
    this.sfx.play('win');
    this.fx.burst(f.x, f.y - 60, { color: 0xffc83d, count: 30, speed: [120, 360], lifespan: TUNING.feel.flipBurstLifespan, size: 8 });
    this.fx.burst(f.x, f.y - 60, { color: 0x16a5a0, count: 20, speed: [120, 320], lifespan: TUNING.feel.flipBurstLifespan, size: 7 });
    this.fx.popText(f.x, f.y - 120, `Finish! +${bonus}`, { color: '#ffe08a', size: 36 });
    this.stopMusic?.();
    this.levelComplete({ level: this.level, score: this.score, stats: { Time: `${seconds.toFixed(1)}s`, Flips: this.flips, Hearts: this.hearts } });
  }
}
