import * as Phaser from 'phaser';
import type { BaseScene } from '@/game/core/BaseScene';
import * as art from '@/game/core/art';
import { PALETTE } from '../art/paint';
import { PLANK } from '../art/textures';
import type { LevelDef } from '../data/levels';
import { TUNING } from '../data/tuning';

const STEP = TUNING.terrain.step;

/** Catmull-Rom through the control points, sampled every STEP px of x. */
function smooth(ground: Array<[number, number]>): number[] {
  const x0 = ground[0][0];
  const x1 = ground[ground.length - 1][0];
  const ys: number[] = [];
  let i = 0;
  for (let x = x0; x <= x1; x += STEP) {
    while (i < ground.length - 2 && ground[i + 1][0] <= x) i++;
    const p0 = ground[Math.max(0, i - 1)][1];
    const p1 = ground[i][1];
    const p2 = ground[i + 1][1];
    const p3 = ground[Math.min(ground.length - 1, i + 2)][1];
    const t = (x - ground[i][0]) / (ground[i + 1][0] - ground[i][0]);
    const t2 = t * t;
    const t3 = t2 * t;
    ys.push(0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3));
  }
  return ys;
}

/**
 * The track: a smooth sand surface (static Matter strips along it), wooden kicker ramps on posts and rocks.
 * Drawn once with Graphics in layered bands parallel to the surface: lit sand lip, sand, darker strata, deep rock.
 */
export class Terrain {
  readonly x0: number;
  readonly x1: number;
  private readonly ys: number[];

  constructor(private scene: BaseScene, def: LevelDef) {
    this.ys = smooth(def.ground);
    this.x0 = def.ground[0][0];
    this.x1 = this.x0 + (this.ys.length - 1) * STEP;
    this.buildBodies();
    this.draw();
    for (const r of def.ramps) this.addRamp(r.x, r.angle);
    for (const x of def.rocks) this.addRock(x);
  }

  /** Ground height (world y) at world x. */
  heightAt(x: number): number {
    const f = Phaser.Math.Clamp((x - this.x0) / STEP, 0, this.ys.length - 1.001);
    const i = Math.floor(f);
    return this.ys[i] + (this.ys[i + 1] - this.ys[i]) * (f - i);
  }

  private buildBodies(): void {
    const T = TUNING.terrain;
    for (let i = 0; i < this.ys.length - 1; i++) {
      const ax = this.x0 + i * STEP;
      const ay = this.ys[i];
      const by = this.ys[i + 1];
      const angle = Math.atan2(by - ay, STEP);
      const len = Math.hypot(STEP, by - ay) + 2; // overlap neighbours: no seams for the wheels to catch
      const nx = -Math.sin(angle);
      const ny = Math.cos(angle);
      this.scene.matter.add.rectangle(ax + STEP / 2 + (nx * T.thickness) / 2, (ay + by) / 2 + (ny * T.thickness) / 2, len, T.thickness, {
        isStatic: true, angle, friction: T.friction, label: 'ground',
      });
    }
    // Walls at both ends.
    this.scene.matter.add.rectangle(this.x0 - 20, 0, 40, 3000, { isStatic: true, label: 'wall' });
    this.scene.matter.add.rectangle(this.x1 + 20, 0, 40, 3000, { isStatic: true, label: 'wall' });
  }

  private draw(): void {
    const g = this.scene.add.graphics().setDepth(10);
    const bottom = TUNING.terrain.bottom;
    const band = (offset: number, color: string) => {
      g.fillStyle(Phaser.Display.Color.HexStringToColor(color).color, 1);
      g.beginPath();
      g.moveTo(this.x0, bottom);
      for (let i = 0; i < this.ys.length; i++) g.lineTo(this.x0 + i * STEP, this.ys[i] + offset);
      g.lineTo(this.x1, bottom);
      g.closePath();
      g.fillPath();
    };
    const line = (offset: number, width: number, color: string, alpha: number) => {
      g.lineStyle(width, Phaser.Display.Color.HexStringToColor(color).color, alpha);
      g.beginPath();
      for (let i = 0; i < this.ys.length; i++) {
        if (i === 0) g.moveTo(this.x0, this.ys[i] + offset);
        else g.lineTo(this.x0 + i * STEP, this.ys[i] + offset);
      }
      g.strokePath();
    };
    band(0, art.tone(PALETTE.sand, 0.06));
    band(26, PALETTE.sand);
    band(90, art.tone(PALETTE.sand, -0.12));
    band(170, art.mix(PALETTE.sand, PALETTE.sandDeep, 0.6));
    band(290, art.tone(PALETTE.sandDeep, -0.2));
    line(58, 4, PALETTE.sandDeep, 0.22);
    line(130, 6, PALETTE.sandDeep, 0.25);
    line(230, 5, '#5a3418', 0.3);
    line(3, 6, art.tone(PALETTE.sand, 0.45), 1); // sun-lit lip
    line(-1, 2, art.tone(PALETTE.sandDeep, -0.1), 0.6);
    // Pebbles in the bands (deterministic: every 7th sample).
    for (let i = 3; i < this.ys.length; i += 7) {
      const x = this.x0 + i * STEP + ((i * 13) % 11);
      const y = this.ys[i] + 40 + ((i * 37) % 170);
      g.fillStyle(Phaser.Display.Color.HexStringToColor(art.tone(PALETTE.sandDeep, -0.25)).color, 0.55);
      g.fillEllipse(x, y + 1.5, 9, 5);
      g.fillStyle(Phaser.Display.Color.HexStringToColor(art.tone(PALETTE.sand, 0.2)).color, 0.8);
      g.fillEllipse(x - 1, y, 7, 4);
    }
  }

  /** A wooden kicker: a static plank from the ground at x up at `angle` degrees, on posts. */
  private addRamp(x: number, angleDeg: number): void {
    const a = Phaser.Math.DegToRad(-angleDeg);
    const L = PLANK.w;
    const th = TUNING.ramp.thickness;
    const lx = x;
    const ly = this.heightAt(x) - 2;
    const hx = lx + Math.cos(a) * L;
    const hy = ly + Math.sin(a) * L;
    const nx = -Math.sin(a);
    const ny = Math.cos(a);
    const cx = (lx + hx) / 2 + (nx * th) / 2;
    const cy = (ly + hy) / 2 + (ny * th) / 2;
    for (let d = TUNING.ramp.postEvery; d < L; d += TUNING.ramp.postEvery) {
      const px = lx + Math.cos(a) * d;
      const top = ly + Math.sin(a) * d + th;
      const h = this.heightAt(px) - top + 6;
      if (h > 4) this.scene.add.image(px, top, 'post').setOrigin(0.5, 0).setDisplaySize(12, h).setDepth(11);
    }
    this.scene.add.image(cx, cy, 'plank').setRotation(a).setDepth(12);
    this.scene.matter.add.rectangle(cx, cy, L, th, { isStatic: true, angle: a, friction: TUNING.terrain.friction, label: 'ramp' });
  }

  private addRock(x: number): void {
    const R = TUNING.rock;
    const y = this.heightAt(x);
    this.scene.add.image(x, y + 6, 'rock').setOrigin(0.5, 1).setDepth(12);
    this.scene.matter.add.circle(x, y + R.sink, R.radius, { isStatic: true, friction: TUNING.terrain.friction, label: 'rock' });
  }
}
