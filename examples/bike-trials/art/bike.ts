/**
 * The dirt bike and its rider (3 frames: 0 neutral, 1 leaning back, 2 leaning forward) and the spoked wheel.
 * Bike frame 150×120: the chassis body's centre is the frame centre (75, 60); the axles sit at (75 ∓ 40, 86),
 * where the separate wheel sprites are drawn by the physics. Facing right.
 */
import * as art from '@/game/core/art';
import { PALETTE, ball, fillStroke, glint, hgrad, poly, tube, vgrad, type Ctx, type Pt } from './paint';

export const BIKE_FRAME = { w: 150, h: 120 } as const;
export const WHEEL_FRAME = 52;

interface RiderPose { hip: Pt; knee: Pt; shoulder: Pt; elbow: Pt; head: Pt }
const FOOT: Pt = [74, 76];
const HAND: Pt = [99, 37];
const POSES: RiderPose[] = [
  { hip: [64, 50], knee: [84, 60], shoulder: [79, 30], elbow: [91, 38], head: [86, 18] },
  { hip: [58, 50], knee: [80, 58], shoulder: [67, 30], elbow: [84, 40], head: [70, 17] },
  { hip: [70, 47], knee: [87, 60], shoulder: [90, 33], elbow: [93, 45], head: [100, 25] },
];

function drawMachine(ctx: Ctx): void {
  const rearHub: Pt = [35, 86];
  const frontHub: Pt = [115, 86];
  // Swingarm and shock (behind the body).
  tube(ctx, [rearHub, [66, 72]], 6, art.tone(PALETTE.engine, 0.1));
  ctx.strokeStyle = PALETTE.gold;
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    const x = 60 + (69 - 60) * t + (i % 2 ? 3 : -3);
    const y = 70 + (52 - 70) * t;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  // Exhaust pipe sweeping back to a silencer.
  tube(ctx, [[70, 72], [58, 66], [44, 58], [32, 56]], 4, PALETTE.metal);
  ctx.beginPath();
  ctx.roundRect(20, 50, 24, 10, 5);
  fillStroke(ctx, vgrad(ctx, 50, 60, PALETTE.metal, 0.35), 1.8);
  // Engine block with cooling fins.
  ctx.beginPath();
  ctx.roundRect(60, 62, 28, 22, 5);
  fillStroke(ctx, vgrad(ctx, 62, 84, PALETTE.engine, 0.3));
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 1.5;
  for (let y = 67; y < 81; y += 4) {
    ctx.beginPath();
    ctx.moveTo(64, y);
    ctx.lineTo(84, y);
    ctx.stroke();
  }
  // Front fork and handlebars.
  tube(ctx, [frontHub, [104, 50]], 6, PALETTE.metal);
  tube(ctx, [[104, 50], [101, 40], [95, 36]], 4, PALETTE.engine);
  // Rear fender / tail.
  poly(ctx, [[22, 46], [52, 49], [50, 57], [30, 54]]);
  fillStroke(ctx, vgrad(ctx, 46, 57, PALETTE.plastic, 0.25));
  // Body plastics: seat, tank and side panel in one shape, then the seat on top.
  poly(ctx, [[42, 52], [58, 49], [86, 43], [104, 44], [101, 57], [86, 63], [60, 63], [46, 59]]);
  fillStroke(ctx, vgrad(ctx, 43, 63, PALETTE.plastic, 0.28));
  ctx.beginPath();
  ctx.moveTo(40, 50);
  ctx.quadraticCurveTo(58, 44, 80, 44);
  ctx.lineTo(80, 48);
  ctx.quadraticCurveTo(58, 49, 42, 54);
  ctx.closePath();
  fillStroke(ctx, vgrad(ctx, 44, 54, '#2b2f36', 0.3), 1.5);
  // Side number plate.
  ctx.beginPath();
  ctx.ellipse(56, 56, 7, 4.5, -0.1, 0, Math.PI * 2);
  fillStroke(ctx, '#ffffff', 1.5);
  glint(ctx, 92, 47, 7, 1.6, 0.55, -0.05);
  // Front fender over the wheel.
  ctx.beginPath();
  ctx.moveTo(98, 63);
  ctx.quadraticCurveTo(114, 54, 130, 64);
  ctx.lineTo(127, 67);
  ctx.quadraticCurveTo(114, 60, 100, 67);
  ctx.closePath();
  fillStroke(ctx, vgrad(ctx, 56, 67, PALETTE.plastic, 0.3), 1.8);
}

function drawRider(ctx: Ctx, pose: RiderPose): void {
  // Leg (pants, then a white boot on the peg).
  tube(ctx, [pose.hip, pose.knee, FOOT], 9, PALETTE.pants);
  ctx.beginPath();
  ctx.roundRect(FOOT[0] - 6, FOOT[1] - 7, 14, 9, 3);
  fillStroke(ctx, vgrad(ctx, FOOT[1] - 7, FOOT[1] + 2, PALETTE.boot, 0.2), 1.8);
  // Torso (jersey) with a darker side panel.
  tube(ctx, [pose.hip, pose.shoulder], 14, PALETTE.jersey);
  tube(ctx, [[pose.hip[0] + 1, pose.hip[1] - 2], [pose.shoulder[0] + 1, pose.shoulder[1] + 3]], 4, art.tone(PALETTE.jersey, -0.35), art.tone(PALETTE.jersey, -0.35));
  // Arm to the grip, glove on the bar.
  tube(ctx, [pose.shoulder, pose.elbow, HAND], 7, PALETTE.jersey);
  ctx.beginPath();
  ctx.arc(HAND[0], HAND[1], 3.6, 0, Math.PI * 2);
  fillStroke(ctx, '#2b2f36', 1.5);
  // Helmet: shell, coloured stripe, visor peak, goggles, chin guard.
  const [hx, hy] = pose.head;
  ctx.beginPath();
  ctx.arc(hx, hy, 11, 0, Math.PI * 2);
  fillStroke(ctx, ball(ctx, hx, hy, 11, PALETTE.helmet, 0.15));
  ctx.save();
  ctx.beginPath();
  ctx.arc(hx, hy, 10, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = PALETTE.plastic;
  ctx.fillRect(hx - 12, hy - 4, 24, 4);
  ctx.restore();
  poly(ctx, [[hx + 2, hy - 9], [hx + 16, hy - 7], [hx + 14, hy - 3], [hx + 4, hy - 4]]);
  fillStroke(ctx, vgrad(ctx, hy - 9, hy - 3, PALETTE.plastic, 0.25), 1.5);
  ctx.beginPath();
  ctx.roundRect(hx + 2, hy - 2, 11, 6, 3);
  fillStroke(ctx, vgrad(ctx, hy - 2, hy + 4, PALETTE.visor, 0.3), 1.5);
  glint(ctx, hx + 9, hy, 2.2, 1, 0.8, 0);
  poly(ctx, [[hx + 4, hy + 5], [hx + 13, hy + 5], [hx + 10, hy + 11], [hx + 2, hy + 10]]);
  fillStroke(ctx, vgrad(ctx, hy + 5, hy + 11, PALETTE.helmet, 0.2), 1.5);
  glint(ctx, hx - 4, hy - 6, 3.5, 2, 0.8);
}

/** frame: 0 neutral, 1 leaning back, 2 leaning forward. */
export function drawBike(ctx: Ctx, frame: number): void {
  drawMachine(ctx);
  drawRider(ctx, POSES[frame]);
}

/** Knobby tyre, silver rim, 12 spokes and a hub: the spokes show the wheel turning. */
export function drawWheel(ctx: Ctx): void {
  const c = WHEEL_FRAME / 2;
  const r = 22;
  ctx.fillStyle = art.tone(PALETTE.tyre, -0.3);
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    ctx.save();
    ctx.translate(c + Math.cos(a) * (r + 0.5), c + Math.sin(a) * (r + 0.5));
    ctx.rotate(a);
    ctx.beginPath();
    ctx.roundRect(-2, -3.2, 4, 6.4, 1.2);
    ctx.fill();
    ctx.restore();
  }
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  fillStroke(ctx, ball(ctx, c, c, r, PALETTE.tyre, 0.25), 2);
  ctx.beginPath();
  ctx.arc(c, c, 16, 0, Math.PI * 2);
  fillStroke(ctx, hgrad(ctx, c - 16, c + 16, PALETTE.metal, 0.35), 2.5, art.tone(PALETTE.metal, -0.5));
  ctx.beginPath();
  ctx.arc(c, c, 13.5, 0, Math.PI * 2);
  ctx.fillStyle = art.tone(PALETTE.tyre, 0.08);
  ctx.fill();
  ctx.strokeStyle = 'rgba(230, 236, 240, 0.9)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * 3.5, c + Math.sin(a) * 3.5);
    ctx.lineTo(c + Math.cos(a + 0.35) * 13.5, c + Math.sin(a + 0.35) * 13.5);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(c, c, 5, 0, Math.PI * 2);
  fillStroke(ctx, ball(ctx, c, c, 5, PALETTE.metal, 0.4), 1.5);
  ctx.fillStyle = PALETTE.plastic;
  ctx.beginPath();
  ctx.arc(c, c, 2, 0, Math.PI * 2);
  ctx.fill();
  glint(ctx, c - 9, c - 13, 5, 1.8, 0.35, -0.6);
}
