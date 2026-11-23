/**
 * Every texture of the game, drawn as shaded vector art with the Canvas 2D API (rules §8b).
 * One light for everything: the sun at the top-left, so fills are lighter at the top/left and rims darker.
 * Sizes match the physics bodies the entities set (player 40×52, slime 48×32, coin 32×32, tiles TUNING.tile).
 * makeTextures(scene, view) is called from Boot onPreload.
 */
import type * as Phaser from 'phaser';
import * as art from '@/game/core/art';
import { TUNING } from '../data/tuning';

type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];

export const PALETTE = {
  outline: '#1b1b2f',
  cap: '#e94560',
  skin: '#ffcc99',
  pants: '#3a6ea5',
  shoe: '#5b3a29',
  slime: '#5cd65c',
  coin: '#ffd166',
  coinRim: '#d9822b',
  grass: '#5cc84f',
  dirt: '#8d5524',
  brick: '#c0392b',
  metal: '#b0bec5',
  skyTop: '#3fa9f5',
  skyMid: '#9fdcff',
  skyLow: '#e6f8ff',
  far: '#6f8fc9',
  hill: '#5fb86a',
  leaf: '#3f9e4a',
  bark: '#6d4a2e',
};

// ── drawing helpers (shared by every texture) ───────────────────────────────

/** Vertical gradient of one base colour: lit at the top, shaded at the bottom. */
function vgrad(ctx: Ctx, y0: number, y1: number, base: string, k = 0.25): CanvasGradient {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, art.tone(base, k));
  g.addColorStop(1, art.tone(base, -k));
  return g;
}

/** Radial gradient lit from the top-left of a shape centred at (cx, cy) with radius r. */
function ball(ctx: Ctx, cx: number, cy: number, r: number, base: string, k = 0.35): CanvasGradient {
  const g = ctx.createRadialGradient(cx - r * 0.4, cy - r * 0.45, r * 0.1, cx, cy, r * 1.15);
  g.addColorStop(0, art.tone(base, k));
  g.addColorStop(0.55, base);
  g.addColorStop(1, art.tone(base, -k));
  return g;
}

/** Fill the current path, then outline it. */
function fillStroke(ctx: Ctx, fill: string | CanvasGradient, width = 2, stroke = PALETTE.outline): void {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = width;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

/** A limb: a thick round-capped polyline with a dark outline (a wider dark line underneath). */
function limb(ctx: Ctx, pts: Pt[], width: number, color: string): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [w, c] of [[width + 3, PALETTE.outline], [width, color]] as const) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y);
    ctx.lineWidth = w;
    ctx.strokeStyle = c;
    ctx.stroke();
  }
}

/** Soft contact shadow where an object touches the ground. */
function contactShadow(ctx: Ctx, cx: number, cy: number, rx: number, ry: number): void {
  ctx.fillStyle = 'rgba(20, 20, 40, 0.25)';
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** A small white highlight spot. */
function glint(ctx: Ctx, x: number, y: number, rx: number, ry: number, alpha = 0.7, rot = -0.5): void {
  ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
  ctx.fill();
}

// ── player: 4 frames of 40×52 (0 idle, 1 run A, 2 run B, 3 jump), facing right ──

interface Pose { bob: number; backLeg: Pt[]; frontLeg: Pt[]; backArm: Pt[]; frontArm: Pt[]; grounded: boolean }
const POSES: Pose[] = [
  { bob: 0, grounded: true, backLeg: [[18, 37], [17, 44], [16, 49]], frontLeg: [[22, 37], [23, 44], [24, 49]], backArm: [[16, 28], [14, 33], [14, 37]], frontArm: [[24, 28], [26, 33], [26, 37]] },
  { bob: -1, grounded: true, backLeg: [[18, 36], [13, 41], [9, 45]], frontLeg: [[22, 36], [27, 41], [31, 46]], backArm: [[16, 27], [21, 31], [25, 31]], frontArm: [[24, 27], [20, 32], [16, 34]] },
  { bob: 0, grounded: true, backLeg: [[19, 37], [16, 42], [15, 47]], frontLeg: [[21, 37], [23, 43], [21, 49]], backArm: [[16, 28], [16, 33], [17, 37]], frontArm: [[24, 28], [24, 33], [23, 37]] },
  { bob: -2, grounded: false, backLeg: [[18, 35], [14, 41], [11, 46]], frontLeg: [[22, 35], [28, 37], [27, 44]], backArm: [[16, 26], [11, 22], [8, 17]], frontArm: [[24, 26], [29, 21], [31, 15]] },
];

function drawPlayer(ctx: Ctx, frame: number): void {
  const p = POSES[frame];
  const b = p.bob;
  const at = (pts: Pt[]): Pt[] => pts.map(([x, y]) => [x, y + b] as Pt);
  if (p.grounded) contactShadow(ctx, 20, 50.5, 11, 1.8);

  const shoe = (foot: Pt) => {
    ctx.beginPath();
    ctx.ellipse(foot[0] + 1.5, foot[1] + 0.5, 4, 2.6, 0, 0, Math.PI * 2);
    fillStroke(ctx, PALETTE.shoe, 1.5);
  };
  // Back limbs first (slightly darker: they are in shadow).
  limb(ctx, at(p.backArm), 4, art.tone(PALETTE.skin, -0.15));
  limb(ctx, at(p.backLeg), 6, art.tone(PALETTE.pants, -0.2));
  shoe(at(p.backLeg)[2]);

  // Torso: red shirt with a lit left edge and a belt.
  ctx.beginPath();
  ctx.roundRect(13, 25 + b, 14, 14, 4);
  fillStroke(ctx, vgrad(ctx, 25 + b, 39 + b, PALETTE.cap, 0.22));
  ctx.fillStyle = art.tone(PALETTE.pants, -0.3);
  ctx.fillRect(14, 35 + b, 12, 2.5);
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(15.5, 28 + b);
  ctx.lineTo(15.5, 33 + b);
  ctx.stroke();

  limb(ctx, at(p.frontLeg), 6, PALETTE.pants);
  shoe(at(p.frontLeg)[2]);

  // Head: ear, face, eye, cheek, then the cap with its brim (facing right).
  const hy = 15 + b;
  ctx.beginPath();
  ctx.arc(20, hy, 8.5, 0, Math.PI * 2);
  fillStroke(ctx, ball(ctx, 20, hy, 8.5, PALETTE.skin, 0.2));
  ctx.beginPath();
  ctx.arc(16, hy + 1.5, 2.2, 0, Math.PI * 2);
  fillStroke(ctx, art.tone(PALETTE.skin, -0.1), 1.2);
  ctx.fillStyle = PALETTE.outline;
  ctx.beginPath();
  ctx.ellipse(24.5, hy + 0.5, 1.5, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();
  glint(ctx, 24.9, hy - 0.6, 0.6, 0.6, 0.9, 0);
  ctx.fillStyle = 'rgba(240, 110, 110, 0.45)';
  ctx.beginPath();
  ctx.arc(23, hy + 4, 1.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(22, hy - 4.5, 12, 3.6, 1.8);
  fillStroke(ctx, art.tone(PALETTE.cap, -0.25), 1.5);
  ctx.beginPath();
  ctx.arc(20, hy - 2, 8.8, Math.PI, Math.PI * 2);
  ctx.closePath();
  fillStroke(ctx, vgrad(ctx, hy - 11, hy - 2, PALETTE.cap, 0.25));
  glint(ctx, 16.5, hy - 7, 2.4, 1.2, 0.55);

  limb(ctx, at(p.frontArm), 4, PALETTE.skin);
  // Short sleeve over the shoulder.
  limb(ctx, at([p.frontArm[0], [(p.frontArm[0][0] + p.frontArm[1][0]) / 2, (p.frontArm[0][1] + p.frontArm[1][1]) / 2]]), 5, PALETTE.cap);
}

// ── slime: 2 frames of 48×32 (0 tall, 1 squashed), facing left (flipX faces right) ──

function drawSlime(ctx: Ctx, frame: number): void {
  const top = frame === 0 ? 5 : 9;
  const half = frame === 0 ? 20 : 22;
  contactShadow(ctx, 24, 30, half + 1, 2);
  ctx.beginPath();
  ctx.moveTo(24 - half, 29);
  ctx.bezierCurveTo(24 - half, top + 5, 24 - half * 0.55, top, 24, top);
  ctx.bezierCurveTo(24 + half * 0.55, top, 24 + half, top + 5, 24 + half, 29);
  ctx.quadraticCurveTo(24, 31, 24 - half, 29);
  ctx.closePath();
  fillStroke(ctx, ball(ctx, 24, 20, 22, PALETTE.slime, 0.4), 2, art.tone(PALETTE.slime, -0.7));
  glint(ctx, 15, top + 7, 5, 2.6, 0.6);
  const ey = top + 13;
  for (const ex of [17, 28]) {
    ctx.beginPath();
    ctx.ellipse(ex, ey, 3.4, 4.4, 0, 0, Math.PI * 2);
    fillStroke(ctx, '#ffffff', 1.5);
    ctx.fillStyle = PALETTE.outline;
    ctx.beginPath();
    ctx.arc(ex - 1.2, ey + 1, 2, 0, Math.PI * 2);
    ctx.fill();
    glint(ctx, ex - 1.8, ey, 0.7, 0.7, 0.95, 0);
  }
  ctx.strokeStyle = art.tone(PALETTE.slime, -0.7);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(22, ey + 5, 3, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
}

// ── coin: 4 frames of 32×32 spinning (face, turning, edge, turning) ─────────

function drawCoin(ctx: Ctx, frame: number): void {
  const sx = [1, 0.6, 0.3, 0.6][frame]; // the thinnest frame keeps a gold face: a pure edge read as a stick
  const dark = art.tone(PALETTE.coinRim, -0.45);
  if (sx < 0.2) {
    ctx.beginPath();
    ctx.roundRect(13.5, 3, 5, 26, 2.5);
    fillStroke(ctx, vgrad(ctx, 3, 29, PALETTE.coinRim, 0.3), 2, dark);
    return;
  }
  const g = ctx.createLinearGradient(16 - 13 * sx, 3, 16 + 13 * sx, 29);
  g.addColorStop(0, art.tone(PALETTE.coin, 0.45));
  g.addColorStop(0.5, PALETTE.coin);
  g.addColorStop(1, PALETTE.coinRim);
  ctx.beginPath();
  ctx.ellipse(16, 16, 13 * sx, 13, 0, 0, Math.PI * 2);
  fillStroke(ctx, g, 2, dark);
  ctx.beginPath();
  ctx.ellipse(16, 16, 9 * sx, 9, 0, 0, Math.PI * 2);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = art.tone(PALETTE.coinRim, -0.1);
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(16 - 2 * sx, 10, 4 * sx, 12, 1.5 * sx);
  ctx.fillStyle = art.tone(PALETTE.coin, 0.35);
  ctx.fill();
  if (sx > 0.5) glint(ctx, 16 - 6 * sx, 9, 2.6 * sx, 1.6, 0.8);
}

// ── tiles (TUNING.tile square; they tile seamlessly left-right and top-bottom) ──

const T = TUNING.tile;

function dirtBody(ctx: Ctx, pebbles: Array<[number, number, number]>): void {
  ctx.fillStyle = PALETTE.dirt;
  ctx.fillRect(0, 0, T, T);
  // Strata: soft darker bands that repeat across tiles (period T).
  for (const [y, a] of [[24, 0.22], [39, 0.16]] as const) {
    ctx.beginPath();
    for (let x = 0; x <= T; x += 2) {
      const yy = y + 1.6 * Math.sin((x / T) * Math.PI * 4);
      if (x === 0) ctx.moveTo(x, yy);
      else ctx.lineTo(x, yy);
    }
    ctx.lineWidth = 3;
    ctx.strokeStyle = `rgba(60, 30, 10, ${a})`;
    ctx.stroke();
  }
  for (const [x, y, r] of pebbles) {
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.7, 0, 0, Math.PI * 2);
    fillStroke(ctx, ball(ctx, x, y, r, '#a1887f', 0.3), 1, art.tone(PALETTE.dirt, -0.5));
  }
}

function drawGrassTile(ctx: Ctx): void {
  dirtBody(ctx, [[10, 30, 2.6], [33, 21, 2], [40, 41, 3], [20, 43, 1.8]]);
  // Grass lip with a scalloped underside (4 scallops per tile so neighbours line up).
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(T, 0);
  ctx.lineTo(T, 9);
  const n = 4;
  const w = T / n;
  for (let i = n - 1; i >= 0; i--) ctx.quadraticCurveTo(i * w + w / 2, 17, i * w, 9);
  ctx.closePath();
  ctx.fillStyle = vgrad(ctx, 0, 15, PALETTE.grass, 0.25);
  ctx.fill();
  // Outline only the scalloped underside: stroking the tile's side edges would draw a seam at every join.
  ctx.beginPath();
  ctx.moveTo(T, 9);
  for (let i = n - 1; i >= 0; i--) ctx.quadraticCurveTo(i * w + w / 2, 17, i * w, 9);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = art.tone(PALETTE.grass, -0.55);
  ctx.stroke();
  ctx.fillStyle = art.tone(PALETTE.grass, 0.45);
  ctx.fillRect(0, 0, T, 2.5);
  // Tufts of lighter blades.
  ctx.strokeStyle = art.tone(PALETTE.grass, 0.3);
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  for (const x of [6, 17, 29, 41]) {
    ctx.beginPath();
    ctx.moveTo(x, 8);
    ctx.lineTo(x - 1.5, 4);
    ctx.moveTo(x + 2, 8);
    ctx.lineTo(x + 3, 4.5);
    ctx.stroke();
  }
}

function drawDirtTile(ctx: Ctx): void {
  dirtBody(ctx, [[8, 12, 2.2], [30, 8, 2.8], [42, 30, 2], [16, 34, 3], [27, 44, 1.8]]);
}

function drawBrickTile(ctx: Ctx): void {
  ctx.fillStyle = art.tone(PALETTE.brick, -0.6);
  ctx.fillRect(0, 0, T, T);
  const rowH = T / 3;
  const bw = T / 2;
  for (let r = 0; r < 3; r++) {
    const y = r * rowH;
    for (let x = r % 2 ? -bw / 2 : 0; x < T; x += bw) {
      ctx.beginPath();
      ctx.roundRect(x + 1.5, y + 1.5, bw - 3, rowH - 3, 2.5);
      ctx.fillStyle = vgrad(ctx, y, y + rowH, PALETTE.brick, 0.22);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 220, 200, 0.35)';
      ctx.fillRect(x + 3, y + 2.5, bw - 7, 1.5);
    }
  }
  ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.fillRect(0, 0, T, 2);
}

function drawSpikes(ctx: Ctx): void {
  const h = T / 2;
  const w = T / 3;
  ctx.beginPath();
  ctx.roundRect(0.5, h - 4, T - 1, 3.5, 1.5);
  fillStroke(ctx, art.tone(PALETTE.metal, -0.35), 1);
  for (let i = 0; i < 3; i++) {
    const x0 = i * w;
    const tip: Pt = [x0 + w / 2, 1];
    ctx.beginPath();
    ctx.moveTo(x0 + 1, h - 3);
    ctx.lineTo(tip[0], tip[1]);
    ctx.lineTo(tip[0], h - 3);
    ctx.closePath();
    ctx.fillStyle = art.tone(PALETTE.metal, 0.35);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(tip[0], tip[1]);
    ctx.lineTo(x0 + w - 1, h - 3);
    ctx.lineTo(tip[0], h - 3);
    ctx.closePath();
    ctx.fillStyle = art.tone(PALETTE.metal, -0.25);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x0 + 1, h - 3);
    ctx.lineTo(tip[0], tip[1]);
    ctx.lineTo(x0 + w - 1, h - 3);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = PALETTE.outline;
    ctx.stroke();
  }
}

function drawFlag(ctx: Ctx): void {
  const H = T * 3;
  // Stone base, pole, gold ball, then the waving cloth with a star.
  ctx.beginPath();
  ctx.roundRect(0.5, H - 9, 13, 8.5, 2);
  fillStroke(ctx, vgrad(ctx, H - 9, H, '#9e9e9e', 0.3), 1.5);
  const pole = ctx.createLinearGradient(4, 0, 9, 0);
  pole.addColorStop(0, '#ffffff');
  pole.addColorStop(1, '#90a4ae');
  ctx.beginPath();
  ctx.roundRect(4.5, 8, 4.5, H - 16, 2);
  fillStroke(ctx, pole, 1.5);
  ctx.beginPath();
  ctx.arc(6.75, 7, 5, 0, Math.PI * 2);
  fillStroke(ctx, ball(ctx, 6.75, 7, 5, PALETTE.coin, 0.4), 1.5);
  ctx.beginPath();
  ctx.moveTo(9, 13);
  ctx.quadraticCurveTo(20, 9, 30, 15);
  ctx.quadraticCurveTo(35, 18, 39, 17);
  ctx.quadraticCurveTo(33, 27, 37, 37);
  ctx.quadraticCurveTo(25, 33, 9, 39);
  ctx.closePath();
  fillStroke(ctx, vgrad(ctx, 10, 39, PALETTE.cap, 0.25), 1.5);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
  ctx.beginPath();
  ctx.moveTo(24, 13);
  ctx.quadraticCurveTo(27, 25, 24, 35);
  ctx.lineTo(21, 35);
  ctx.quadraticCurveTo(24, 25, 21, 12);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#fff6d6';
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? 2.4 : 5.2;
    const x = 17 + r * Math.cos(a);
    const y = 25 + r * Math.sin(a);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

// ── backgrounds: sky (fixed), far mountains (0.15, 1280×400, tall enough to reach behind the hills), hills with trees (0.3), clouds (0.5) ──

function drawSky(ctx: Ctx, w: number, h: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, PALETTE.skyTop);
  g.addColorStop(0.55, PALETTE.skyMid);
  g.addColorStop(1, PALETTE.skyLow);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const sun = ctx.createRadialGradient(170, 110, 0, 170, 110, 190);
  sun.addColorStop(0, 'rgba(255, 252, 230, 1)');
  sun.addColorStop(0.2, 'rgba(255, 246, 205, 0.95)');
  sun.addColorStop(0.24, 'rgba(255, 240, 190, 0.45)');
  sun.addColorStop(1, 'rgba(255, 240, 190, 0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, w, h);
}

/** A mountain range from peak points; lit left slopes, optional snow caps. Ends at the same height so it tiles. */
function range(ctx: Ctx, pts: Pt[], h: number, color: string, snow: boolean): void {
  ctx.beginPath();
  ctx.moveTo(0, h);
  for (const [x, y] of pts) ctx.lineTo(x, y);
  ctx.lineTo(pts[pts.length - 1][0], h);
  ctx.closePath();
  ctx.fillStyle = vgrad(ctx, 40, h, color, 0.12);
  ctx.fill();
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i];
    if (py > pts[i - 1][1] || py > pts[i + 1][1]) continue; // only peaks
    const [lx, ly] = pts[i - 1];
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(lx, ly);
    ctx.lineTo(lx + (px - lx) * 0.6, h);
    ctx.lineTo(px + 6, h);
    ctx.closePath();
    ctx.fillStyle = art.tone(color, 0.12);
    ctx.fill();
    if (snow) {
      const [rx, ry] = pts[i + 1];
      const t = 0.28;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + (rx - px) * t, py + (ry - py) * t);
      ctx.lineTo(px + (rx - px) * t * 0.5, py + (ry - py) * t * 0.8);
      ctx.lineTo(px, py + (ry - py) * t * 0.55);
      ctx.lineTo(px - (px - lx) * t * 0.6, py + (ly - py) * t * 0.9);
      ctx.lineTo(px + (lx - px) * t, py + (ly - py) * t);
      ctx.closePath();
      ctx.fillStyle = art.mix('#ffffff', PALETTE.skyMid, 0.25);
      ctx.fill();
    }
  }
}

function drawMountains(ctx: Ctx, w: number, h: number): void {
  const back: Pt[] = [[0, 170], [90, 112], [170, 150], [262, 64], [360, 140], [452, 96], [540, 158], [642, 56], [742, 134], [832, 92], [930, 150], [1032, 72], [1130, 140], [1212, 104], [w, 170]];
  const front: Pt[] = [[0, 226], [118, 172], [232, 214], [344, 160], [470, 216], [600, 176], [722, 222], [852, 166], [982, 212], [1100, 182], [w, 226]];
  range(ctx, back, h, art.mix(PALETTE.far, PALETTE.skyMid, 0.6), true);
  range(ctx, front, h, art.mix(PALETTE.far, PALETTE.skyMid, 0.42), false);
}

/** A periodic hill line (period w) so the layer tiles. */
function hillLine(x: number, w: number, base: number, a: number, b: number, phase: number): number {
  const t = (x / w) * Math.PI * 2;
  return base + a * Math.sin(2 * t + phase) + b * Math.sin(3 * t + phase * 2);
}

function drawHills(ctx: Ctx, w: number, h: number): void {
  const layers = [
    { base: 110, a: 34, b: 18, phase: 0.6, color: art.mix(PALETTE.hill, PALETTE.skyMid, 0.35) },
    { base: 165, a: 26, b: 14, phase: 2.1, color: PALETTE.hill },
  ];
  for (const L of layers) {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 8) ctx.lineTo(x, hillLine(x, w, L.base, L.a, L.b, L.phase));
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = vgrad(ctx, L.base - L.a - L.b, h, L.color, 0.18);
    ctx.fill();
    ctx.beginPath();
    for (let x = 0; x <= w; x += 8) {
      const y = hillLine(x, w, L.base, L.a, L.b, L.phase) + 1.5;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.lineWidth = 3;
    ctx.strokeStyle = art.tone(L.color, 0.3);
    ctx.stroke();
  }
  // Round trees standing on the front hills.
  const front = layers[1];
  for (const [x, s] of [[150, 1], [190, 0.75], [420, 1.1], [655, 0.9], [940, 1.15], [985, 0.8], [1170, 1]] as const) {
    const y = hillLine(x, w, front.base, front.a, front.b, front.phase) + 6;
    const leaf = art.mix(PALETTE.leaf, PALETTE.skyMid, 0.15);
    ctx.beginPath();
    ctx.roundRect(x - 3 * s, y - 22 * s, 6 * s, 24 * s, 2);
    ctx.fillStyle = art.tone(PALETTE.bark, -0.1);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x - 9 * s, y - 26 * s, 12 * s, 0, Math.PI * 2);
    ctx.arc(x + 9 * s, y - 27 * s, 13 * s, 0, Math.PI * 2);
    ctx.arc(x, y - 40 * s, 15 * s, 0, Math.PI * 2);
    ctx.fillStyle = ball(ctx, x, y - 32 * s, 24 * s, leaf, 0.3);
    ctx.fill();
    glint(ctx, x - 7 * s, y - 46 * s, 6 * s, 3.5 * s, 0.25);
  }
}

function drawCloud(ctx: Ctx): void {
  const g = ctx.createLinearGradient(0, 8, 0, 64);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(1, '#d4ebf7');
  ctx.beginPath();
  ctx.arc(40, 40, 22, 0, Math.PI * 2);
  ctx.arc(76, 30, 28, 0, Math.PI * 2);
  ctx.arc(114, 40, 22, 0, Math.PI * 2);
  ctx.arc(96, 44, 18, 0, Math.PI * 2);
  ctx.roundRect(36, 38, 84, 24, 12);
  ctx.fillStyle = g;
  ctx.fill();
  glint(ctx, 66, 16, 14, 5, 0.6, -0.15);
}

/** Every texture of the game (call from Boot onPreload). `view` is the logical screen size. */
export function makeTextures(scene: Phaser.Scene, view: { w: number; h: number }): void {
  art.spritesheetFromCanvas(scene, 'player', 40, 52, 4, drawPlayer);
  art.spritesheetFromCanvas(scene, 'slime', 48, 32, 2, drawSlime);
  art.spritesheetFromCanvas(scene, 'coin', 32, 32, 4, drawCoin);
  art.fromCanvas(scene, 'tile-grass', T, T, drawGrassTile);
  art.fromCanvas(scene, 'tile-dirt', T, T, drawDirtTile);
  art.fromCanvas(scene, 'tile-brick', T, T, drawBrickTile);
  art.fromCanvas(scene, 'spikes', T, T / 2, drawSpikes);
  art.fromCanvas(scene, 'flag', 40, T * 3, drawFlag);
  art.fromCanvas(scene, 'sky', view.w, view.h, (ctx) => drawSky(ctx, view.w, view.h));
  art.fromCanvas(scene, 'mountains', 1280, 400, (ctx) => drawMountains(ctx, 1280, 400));
  art.fromCanvas(scene, 'hills', 1280, 260, (ctx) => drawHills(ctx, 1280, 260));
  art.fromCanvas(scene, 'cloud', 160, 64, drawCloud);
}
