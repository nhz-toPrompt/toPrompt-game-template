/**
 * Desert world: sky with the sun (fixed), far mesas (parallax 0.1), far dunes (0.25), near dunes with cacti (0.5),
 * clouds, and the props that stand on the track (rocks, ramp planks and posts, barrels, cacti, flags).
 * Background layers are 1280 wide and end at the same height on both sides, so they tile.
 */
import * as art from '@/game/core/art';
import { PALETTE, ball, contactShadow, fillStroke, glint, hgrad, poly, vgrad, type Ctx, type Pt } from './paint';

export function drawSky(ctx: Ctx, w: number, h: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, PALETTE.skyTop);
  g.addColorStop(0.5, PALETTE.skyMid);
  g.addColorStop(0.85, PALETTE.haze);
  g.addColorStop(1, PALETTE.haze);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const sun = ctx.createRadialGradient(230, 120, 0, 230, 120, 230);
  sun.addColorStop(0, 'rgba(255, 252, 235, 1)');
  sun.addColorStop(0.17, 'rgba(255, 245, 210, 0.95)');
  sun.addColorStop(0.21, 'rgba(255, 232, 180, 0.45)');
  sun.addColorStop(1, 'rgba(255, 232, 180, 0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, w, h);
}

/** Flat-topped buttes: lit left faces, a bright rim on each top, strata bands, faded toward the haze. */
export function drawMesas(ctx: Ctx, w: number, h: number): void {
  const base = art.mix(PALETTE.canyon, PALETTE.haze, 0.5);
  const buttes: Array<[number, number, number]> = [[60, 250, 120], [330, 170, 150], [560, 300, 70], [780, 210, 110], [1010, 270, 90], [1180, 160, 160]];
  ctx.fillStyle = art.mix(base, PALETTE.haze, 0.25);
  ctx.fillRect(0, h - 70, w, 70);
  for (const [x, top, width] of buttes) {
    const shape: Pt[] = [[x - width / 2 - 34, h], [x - width / 2 - 6, top + 26], [x - width / 2, top], [x + width / 2, top], [x + width / 2 + 8, top + 30], [x + width / 2 + 40, h]];
    poly(ctx, shape);
    ctx.fillStyle = vgrad(ctx, top, h, base, 0.12);
    ctx.fill();
    poly(ctx, [[x - width / 2 - 34, h], [x - width / 2 - 6, top + 26], [x - width / 2, top], [x - width / 6, top], [x - width / 8, h]]);
    ctx.fillStyle = art.tone(base, 0.14);
    ctx.fill();
    ctx.save();
    poly(ctx, shape);
    ctx.clip(); // strata stay inside the butte
    ctx.strokeStyle = 'rgba(120, 60, 30, 0.18)';
    ctx.lineWidth = 3;
    for (let y = top + 24; y < h - 10; y += 26) {
      ctx.beginPath();
      ctx.moveTo(x - width / 2 - 40, y);
      ctx.lineTo(x + width / 2 + 44, y + 2);
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = art.tone(base, 0.35);
    ctx.fillRect(x - width / 2, top, width, 3);
  }
}

/** A periodic dune line (period w) so the layer tiles. */
function duneY(x: number, w: number, base: number, a: number, b: number, phase: number): number {
  const t = (x / w) * Math.PI * 2;
  return base + a * Math.sin(2 * t + phase) + b * Math.sin(5 * t + phase * 1.7);
}

function dunes(ctx: Ctx, w: number, h: number, base: number, a: number, b: number, phase: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(0, h);
  for (let x = 0; x <= w; x += 8) ctx.lineTo(x, duneY(x, w, base, a, b, phase));
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fillStyle = vgrad(ctx, base - a - b, h, color, 0.16);
  ctx.fill();
  // Sun-lit crest line.
  ctx.beginPath();
  for (let x = 0; x <= w; x += 8) {
    const y = duneY(x, w, base, a, b, phase) + 1.5;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.lineWidth = 3;
  ctx.strokeStyle = art.tone(color, 0.3);
  ctx.stroke();
}

export function drawDunesFar(ctx: Ctx, w: number, h: number): void {
  dunes(ctx, w, h, 90, 28, 10, 0.4, art.mix(PALETTE.sand, PALETTE.haze, 0.38));
}

export function drawDunesNear(ctx: Ctx, w: number, h: number): void {
  const color = art.mix(PALETTE.sand, PALETTE.haze, 0.18);
  dunes(ctx, w, h, 110, 34, 9, 2.2, color);
  // A few distant cacti silhouettes standing on the dunes.
  const sil = art.mix(PALETTE.cactus, PALETTE.haze, 0.35);
  for (const x of [170, 520, 880, 1120]) {
    const y = duneY(x, w, 110, 34, 9, 2.2) + 4;
    ctx.fillStyle = sil;
    ctx.beginPath();
    ctx.roundRect(x - 4, y - 46, 8, 48, 4);
    ctx.roundRect(x - 16, y - 34, 6, 18, 3);
    ctx.roundRect(x - 16, y - 20, 14, 6, 3);
    ctx.roundRect(x + 10, y - 40, 6, 16, 3);
    ctx.roundRect(x + 2, y - 28, 14, 6, 3);
    ctx.fill();
  }
}

export function drawCloud(ctx: Ctx): void {
  const g = ctx.createLinearGradient(0, 10, 0, 70);
  g.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
  g.addColorStop(1, 'rgba(246, 226, 200, 0.85)');
  ctx.beginPath();
  ctx.ellipse(60, 44, 46, 18, 0, 0, Math.PI * 2);
  ctx.ellipse(104, 34, 50, 24, 0, 0, Math.PI * 2);
  ctx.ellipse(150, 46, 40, 16, 0, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  glint(ctx, 96, 20, 26, 5, 0.5, -0.05);
}

/** Sandstone boulder (64×44) with lit facets. Its body is a circle near the bottom. */
export function drawRock(ctx: Ctx): void {
  contactShadow(ctx, 32, 41, 30, 4);
  const shape: Pt[] = [[6, 40], [4, 26], [14, 10], [30, 4], [48, 8], [60, 24], [59, 40]];
  poly(ctx, shape);
  fillStroke(ctx, ball(ctx, 30, 24, 30, PALETTE.canyon, 0.3), 2);
  poly(ctx, [[14, 10], [30, 4], [32, 18], [16, 24]]);
  ctx.fillStyle = art.tone(PALETTE.canyon, 0.3);
  ctx.fill();
  poly(ctx, [[32, 18], [48, 8], [60, 24], [44, 28]]);
  ctx.fillStyle = art.tone(PALETTE.canyon, 0.08);
  ctx.fill();
  ctx.strokeStyle = 'rgba(60, 25, 10, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(16, 24);
  ctx.lineTo(32, 18);
  ctx.lineTo(44, 28);
  ctx.lineTo(46, 40);
  ctx.stroke();
  glint(ctx, 22, 11, 6, 2, 0.45);
}

/** Ramp plank (180×18): wood grain, darker edges, nail heads. */
export function drawPlank(ctx: Ctx, w: number, h: number): void {
  ctx.beginPath();
  ctx.roundRect(1, 1, w - 2, h - 2, 3);
  fillStroke(ctx, vgrad(ctx, 1, h - 1, PALETTE.wood, 0.25), 2);
  ctx.strokeStyle = 'rgba(80, 45, 20, 0.35)';
  ctx.lineWidth = 1.2;
  for (const [y, s] of [[6, 0.8], [11, 1.4]] as const) {
    ctx.beginPath();
    for (let x = 6; x <= w - 6; x += 6) {
      const yy = y + Math.sin(x * 0.09 * s) * 1.2;
      if (x === 6) ctx.moveTo(x, yy);
      else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255, 240, 210, 0.45)';
  ctx.fillRect(4, 2.5, w - 8, 1.5);
  for (const x of [8, w - 8]) {
    ctx.beginPath();
    ctx.arc(x, h / 2, 2, 0, Math.PI * 2);
    fillStroke(ctx, PALETTE.metal, 1);
  }
}

/** Wooden support post (14×100), stretched to the height it needs. */
export function drawPost(ctx: Ctx, w: number, h: number): void {
  ctx.beginPath();
  ctx.roundRect(1, 0, w - 2, h, 2);
  fillStroke(ctx, hgrad(ctx, 1, w - 1, art.tone(PALETTE.wood, -0.15), 0.3), 2);
}

/** Upright rusty barrel (44×56), scenery beside the track. */
export function drawBarrel(ctx: Ctx): void {
  contactShadow(ctx, 22, 53, 22, 3.5);
  ctx.beginPath();
  ctx.moveTo(6, 8);
  ctx.quadraticCurveTo(2, 30, 6, 52);
  ctx.lineTo(38, 52);
  ctx.quadraticCurveTo(42, 30, 38, 8);
  ctx.closePath();
  fillStroke(ctx, hgrad(ctx, 4, 40, PALETTE.barrel, 0.35), 2);
  ctx.strokeStyle = 'rgba(60, 25, 10, 0.3)';
  ctx.lineWidth = 1.2;
  for (const x of [14, 22, 30]) {
    ctx.beginPath();
    ctx.moveTo(x, 9);
    ctx.lineTo(x, 51);
    ctx.stroke();
  }
  for (const y of [17, 43]) {
    ctx.beginPath();
    ctx.moveTo(4.5, y);
    ctx.quadraticCurveTo(22, y + 3, 39.5, y);
    ctx.lineWidth = 4;
    ctx.strokeStyle = art.tone(PALETTE.metal, -0.35);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.ellipse(22, 8, 16, 4, 0, 0, Math.PI * 2);
  fillStroke(ctx, vgrad(ctx, 4, 12, art.tone(PALETTE.barrel, -0.2), 0.3), 2);
  glint(ctx, 11, 28, 2.2, 10, 0.35, 0);
}

/** Saguaro cactus (60×100) with ribs and two arms. */
export function drawCactus(ctx: Ctx): void {
  contactShadow(ctx, 30, 97, 18, 3);
  const c = PALETTE.cactus;
  const arm = (pts: Pt[], wd: number) => {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [lw, col] of [[wd + 4, PALETTE.outline], [wd, c]] as const) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y);
      ctx.lineWidth = lw;
      ctx.strokeStyle = col;
      ctx.stroke();
    }
  };
  arm([[30, 60], [14, 60], [14, 34]], 10);
  arm([[30, 50], [46, 50], [46, 26]], 10);
  ctx.beginPath();
  ctx.roundRect(22, 10, 16, 88, 8);
  fillStroke(ctx, hgrad(ctx, 22, 38, c, 0.3), 2);
  ctx.strokeStyle = art.tone(c, 0.35);
  ctx.lineWidth = 1.2;
  for (const x of [26, 30, 34]) {
    ctx.beginPath();
    ctx.moveTo(x, 14);
    ctx.lineTo(x, 94);
    ctx.stroke();
  }
  ctx.fillStyle = '#ff8fb1';
  ctx.beginPath();
  ctx.arc(30, 10, 3, 0, Math.PI * 2);
  ctx.fill();
}

/** Checkpoint pole with a pennant (40×110); `lit` = passed (gold). */
export function drawCheckpoint(ctx: Ctx, lit: boolean): void {
  contactShadow(ctx, 8, 107, 10, 2.5);
  ctx.beginPath();
  ctx.roundRect(5, 8, 5, 100, 2);
  fillStroke(ctx, hgrad(ctx, 5, 10, PALETTE.metal, 0.4), 1.5);
  ctx.beginPath();
  ctx.arc(7.5, 7, 4.5, 0, Math.PI * 2);
  fillStroke(ctx, ball(ctx, 7.5, 7, 4.5, PALETTE.gold, 0.4), 1.5);
  const color = lit ? PALETTE.gold : PALETTE.pennant;
  ctx.beginPath();
  ctx.moveTo(10, 12);
  ctx.quadraticCurveTo(24, 16, 38, 22);
  ctx.quadraticCurveTo(24, 28, 10, 34);
  ctx.closePath();
  fillStroke(ctx, vgrad(ctx, 12, 34, color, 0.25), 1.5);
}

/** Finish gate (150×170): two posts and a chequered banner. */
export function drawFinish(ctx: Ctx): void {
  for (const x of [6, 132]) {
    ctx.beginPath();
    ctx.roundRect(x, 20, 12, 150, 3);
    fillStroke(ctx, hgrad(ctx, x, x + 12, PALETTE.wood, 0.3), 2);
  }
  ctx.beginPath();
  ctx.rect(10, 18, 130, 34);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.fillStyle = '#20232a';
  const s = 130 / 13;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 13; c++) if ((r + c) % 2 === 0) ctx.fillRect(10 + c * s, 18 + (r * 34) / 3, s, 34 / 3);
  ctx.lineWidth = 2;
  ctx.strokeStyle = PALETTE.outline;
  ctx.strokeRect(10, 18, 130, 34);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.fillRect(10, 18, 130, 5);
}

/** Soft shadow cast on the ground under the bike (projected each frame). */
export function drawShadow(ctx: Ctx, w: number, h: number): void {
  const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  g.addColorStop(0, 'rgba(60, 30, 10, 0.4)');
  g.addColorStop(1, 'rgba(60, 30, 10, 0)');
  ctx.fillStyle = g;
  ctx.save();
  ctx.scale(1, h / w);
  ctx.beginPath();
  ctx.arc(w / 2, w / 2, w / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
