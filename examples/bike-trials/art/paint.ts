/**
 * Small Canvas 2D helpers shared by every texture (rules §8b). One light for the whole game: the sun at the
 * top-left, so gradients run light → shade from the top-left and rims are darker on the bottom-right.
 */
import * as art from '@/game/core/art';

export type Ctx = CanvasRenderingContext2D;
export type Pt = [number, number];

export const PALETTE = {
  outline: '#2a1d17',
  // bike and rider
  plastic: '#ff7a1a',
  jersey: '#16a5a0',
  pants: '#273a5a',
  helmet: '#f4f6f8',
  visor: '#1d2b44',
  boot: '#d9dee3',
  metal: '#c9d3da',
  engine: '#4a4f57',
  tyre: '#2a2a2e',
  // world
  sand: '#e3b26b',
  sandDeep: '#a86b38',
  canyon: '#c4693c',
  wood: '#b27a45',
  cactus: '#5f9a3c',
  barrel: '#b4512e',
  skyTop: '#3d8fd6',
  skyMid: '#8cc8ea',
  haze: '#f6dcae',
  pennant: '#16a5a0',
  gold: '#ffc83d',
};

/** Vertical gradient of one colour: lit at y0, shaded at y1. */
export function vgrad(ctx: Ctx, y0: number, y1: number, base: string, k = 0.25): CanvasGradient {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, art.tone(base, k));
  g.addColorStop(1, art.tone(base, -k));
  return g;
}

/** Horizontal gradient of one colour: lit at x0 (the light side), shaded at x1. */
export function hgrad(ctx: Ctx, x0: number, x1: number, base: string, k = 0.25): CanvasGradient {
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  g.addColorStop(0, art.tone(base, k));
  g.addColorStop(1, art.tone(base, -k));
  return g;
}

/** Radial gradient lit from the top-left of a round shape at (cx, cy) with radius r. */
export function ball(ctx: Ctx, cx: number, cy: number, r: number, base: string, k = 0.35): CanvasGradient {
  const g = ctx.createRadialGradient(cx - r * 0.4, cy - r * 0.45, r * 0.1, cx, cy, r * 1.15);
  g.addColorStop(0, art.tone(base, k));
  g.addColorStop(0.55, base);
  g.addColorStop(1, art.tone(base, -k));
  return g;
}

/** Fill the current path, then outline it. */
export function fillStroke(ctx: Ctx, fill: string | CanvasGradient, width = 2, stroke = PALETTE.outline): void {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = width;
  ctx.strokeStyle = stroke;
  ctx.lineJoin = 'round';
  ctx.stroke();
}

/** Closed polygon path. */
export function poly(ctx: Ctx, pts: Pt[]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y);
  ctx.closePath();
}

/** A tube or limb: a thick round-capped polyline with a dark outline (a wider dark line underneath). */
export function tube(ctx: Ctx, pts: Pt[], width: number, color: string, outline = PALETTE.outline): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [w, c] of [[width + 3, outline], [width, color]] as const) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y);
    ctx.lineWidth = w;
    ctx.strokeStyle = c;
    ctx.stroke();
  }
  // Light catches the top edge of round tubes.
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1] - width * 0.22);
  for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y - width * 0.22);
  ctx.lineWidth = Math.max(1, width * 0.28);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.stroke();
}

/** Soft contact shadow where an object meets the ground. */
export function contactShadow(ctx: Ctx, cx: number, cy: number, rx: number, ry: number, alpha = 0.28): void {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rx);
  g.addColorStop(0, `rgba(40, 20, 10, ${alpha})`);
  g.addColorStop(1, 'rgba(40, 20, 10, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** A small white highlight. */
export function glint(ctx: Ctx, x: number, y: number, rx: number, ry: number, alpha = 0.7, rot = -0.5): void {
  ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
  ctx.fill();
}
