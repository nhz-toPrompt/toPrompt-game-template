/**
 * Code-generated art — no image files. LOCKED.
 *
 * Every texture is rasterised at `renderScale` × its logical size and then its frames are re-mapped so the
 * texture *displays* at logical size (frame width/height are logical; UVs cover the hi-res pixels).
 * Callers never see the scale: sprites, physics bodies, hit areas and particles all use logical units.
 *
 * Call these from your Boot scene's onPreload() (fromSVG must be called there; it uses the loader).
 * Every function is idempotent: an existing key is left untouched.
 *
 * Do NOT use art.* textures as Tilemap tilesets or TileSprite fills (those read raw source pixels) —
 * build levels from Images/static bodies instead.
 */
import * as Phaser from 'phaser';
import type { Rng } from './rng';

const MAX_TEX = 4096;

/** Canvas pixels per logical unit for this game. */
export function renderScaleOf(scene: Phaser.Scene): number {
  return (scene.registry.get('renderScale') as number) || 1;
}

/** Hi-res factor for a texture of this logical size (capped so the texture stays ≤ 4096 px). */
function texScale(scene: Phaser.Scene, w: number, h: number): number {
  const s = renderScaleOf(scene);
  return Math.max(0.25, Math.min(s, MAX_TEX / Math.max(w, h, 1)));
}

/**
 * Re-map every frame of a texture rasterised at `s`× so it displays at logical size.
 * WebGL reads UVs; Canvas reads drawImage data + source.resolution. Both are patched.
 */
export function applyHiDpi(texture: Phaser.Textures.Texture, s: number): void {
  if (s === 1) return;
  const data = (texture.customData ??= {}) as Record<string, unknown>;
  if (data.__hiDpi) return;
  data.__hiDpi = s;
  for (const name of texture.getFrameNames(true)) { // includes '__BASE'
    const f = (texture.frames as Record<string, Phaser.Textures.Frame | undefined>)[name];
    if (!f) continue;
    const { cutX: cx, cutY: cy, cutWidth: cw, cutHeight: ch } = f;
    const sw = f.source.width;
    const sh = f.source.height;
    f.setSize(cw / s, ch / s, cx / s, cy / s);
    f.u0 = cx / sw; f.v0 = cy / sh; f.u1 = (cx + cw) / sw; f.v1 = (cy + ch) / sh;
  }
}

function createCanvasTexture(scene: Phaser.Scene, key: string, w: number, h: number) {
  const s = texScale(scene, w, h);
  const tex = scene.textures.createCanvas(key, Math.max(1, Math.ceil(w * s)), Math.max(1, Math.ceil(h * s)));
  if (!tex) throw new Error(`[art] could not create texture "${key}"`);
  const ctx = tex.getContext();
  ctx.save();
  ctx.scale(s, s);
  return { tex, ctx, s };
}

function finish(tex: Phaser.Textures.CanvasTexture, ctx: CanvasRenderingContext2D, s: number) {
  ctx.restore();
  tex.refresh();
  applyHiDpi(tex, s);
}

/** Draw with Phaser Graphics in logical units (0..w, 0..h). */
export function fromGraphics(scene: Phaser.Scene, key: string, w: number, h: number, draw: (g: Phaser.GameObjects.Graphics) => void): void {
  if (scene.textures.exists(key)) return;
  const s = texScale(scene, w, h);
  const g = scene.make.graphics({}, false);
  g.setScale(s);
  draw(g);
  g.generateTexture(key, Math.max(1, Math.ceil(w * s)), Math.max(1, Math.ceil(h * s)));
  g.destroy();
  applyHiDpi(scene.textures.get(key), s);
}

/** Draw with the raw Canvas 2D API in logical units (gradients, text, paths). */
export function fromCanvas(scene: Phaser.Scene, key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): void {
  if (scene.textures.exists(key)) return;
  const { tex, ctx, s } = createCanvasTexture(scene, key, w, h);
  draw(ctx);
  finish(tex, ctx, s);
}

/**
 * Rasterise an SVG string (must be called in onPreload). `w`/`h` are the logical display size.
 * Only the SVG namespace URL is allowed inside the markup — no external references.
 */
export function fromSVG(scene: Phaser.Scene, key: string, svg: string, w: number, h: number): void {
  if (scene.textures.exists(key)) return;
  const s = texScale(scene, w, h);
  const markup = svg.includes('xmlns=') ? svg : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  // Phaser's loader base64-decodes every data: URI and reads it as Latin-1 text, so non-ASCII characters
  // (♠ ♥ é …) are written as XML character references and the result is pure-ASCII base64.
  const ascii = markup.replace(/[^\x00-\x7f]/gu, (c) => `&#x${c.codePointAt(0)!.toString(16)};`);
  const url = 'data:image/svg+xml;base64,' + btoa(ascii);
  scene.load.once(`filecomplete-svg-${key}`, () => applyHiDpi(scene.textures.get(key), s));
  scene.load.svg(key, url, { width: Math.ceil(w * s), height: Math.ceil(h * s) });
}

function drawPixels(ctx: CanvasRenderingContext2D, rows: string[], palette: Record<string, string>, px: number, ox: number) {
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    for (let x = 0; x < row.length; x++) {
      const c = row[x];
      if (c === '.' || c === ' ') continue;
      const color = palette[c];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(ox + x * px, y * px, px, px);
    }
  }
}

/** Pixel-art sprite from strings: one char per pixel, '.' = transparent, other chars looked up in `palette`. */
export function fromPixels(scene: Phaser.Scene, key: string, rows: string[], palette: Record<string, string>, pixelSize = 4): void {
  if (scene.textures.exists(key)) return;
  const cols = Math.max(...rows.map((r) => r.length));
  const w = cols * pixelSize;
  const h = rows.length * pixelSize;
  const { tex, ctx, s } = createCanvasTexture(scene, key, w, h);
  ctx.imageSmoothingEnabled = false;
  drawPixels(ctx, rows, palette, pixelSize, 0);
  finish(tex, ctx, s);
}

/** Frames laid out left→right; frames are named 0..n-1 (use anims.generateFrameNumbers). */
export function spritesheetFromPixels(scene: Phaser.Scene, key: string, frames: string[][], palette: Record<string, string>, pixelSize = 4): void {
  if (scene.textures.exists(key)) return;
  const cols = Math.max(...frames.flat().map((r) => r.length));
  const rowsN = Math.max(...frames.map((f) => f.length));
  const fw = cols * pixelSize;
  const fh = rowsN * pixelSize;
  const { tex, ctx, s } = createCanvasTexture(scene, key, fw * frames.length, fh);
  ctx.imageSmoothingEnabled = false;
  frames.forEach((rows, i) => drawPixels(ctx, rows, palette, pixelSize, i * fw));
  ctx.restore();
  frames.forEach((_, i) => tex.add(i, 0, Math.round(i * fw * s), 0, Math.round(fw * s), Math.round(fh * s)));
  tex.refresh();
  applyHiDpi(tex, s);
}

/**
 * Vector animation frames drawn with the Canvas 2D API (paths, arcs, gradients), laid out left→right.
 * `draw(ctx, i)` draws frame i in logical units (0..fw × 0..fh, clipped to the frame). Frames are named 0..count-1
 * (use anims.generateFrameNumbers). This is the default way to make an animated character or vehicle.
 */
export function spritesheetFromCanvas(scene: Phaser.Scene, key: string, fw: number, fh: number, count: number, draw: (ctx: CanvasRenderingContext2D, frame: number) => void): void {
  if (scene.textures.exists(key)) return;
  const { tex, ctx, s } = createCanvasTexture(scene, key, fw * count, fh);
  for (let i = 0; i < count; i++) {
    ctx.save();
    ctx.translate(i * fw, 0);
    ctx.beginPath();
    ctx.rect(0, 0, fw, fh);
    ctx.clip();
    draw(ctx, i);
    ctx.restore();
  }
  ctx.restore();
  for (let i = 0; i < count; i++) tex.add(i, 0, Math.round(i * fw * s), 0, Math.round(fw * s), Math.round(fh * s));
  tex.refresh();
  applyHiDpi(tex, s);
}

function parseHex(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function toHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Shade a hex colour: amount > 0 lightens toward white, < 0 darkens toward black (-1..1). For gradients/rims/highlights. */
export function tone(hex: string, amount: number): string {
  const [r, g, b] = parseHex(hex);
  const t = Math.max(-1, Math.min(1, amount));
  const target = t >= 0 ? 255 : 0;
  const k = Math.abs(t);
  return toHex(r + (target - r) * k, g + (target - g) * k, b + (target - b) * k);
}

/** Mix two hex colours (t = 0 → a, 1 → b). For atmospheric fade: far layers mix toward the sky colour. */
export function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = parseHex(a);
  const [r2, g2, b2] = parseHex(b);
  const k = Math.max(0, Math.min(1, t));
  return toHex(r1 + (r2 - r1) * k, g1 + (g2 - g1) * k, b1 + (b2 - b1) * k);
}

export type GradientStops = Array<string | { offset: number; color: string }>;

/** Linear gradient (vertical by default). Stops: ['#000', '#123'] or [{ offset: 0, color }, …]. */
export function gradientTexture(scene: Phaser.Scene, key: string, w: number, h: number, stops: GradientStops, direction: 'vertical' | 'horizontal' = 'vertical'): void {
  fromCanvas(scene, key, w, h, (ctx) => {
    const grad = direction === 'vertical' ? ctx.createLinearGradient(0, 0, 0, h) : ctx.createLinearGradient(0, 0, w, 0);
    stops.forEach((st, i) => {
      if (typeof st === 'string') grad.addColorStop(stops.length === 1 ? 0 : i / (stops.length - 1), st);
      else grad.addColorStop(st.offset, st.color);
    });
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });
}

/** Transparent texture with `count` small stars (seeded). */
export function starfield(scene: Phaser.Scene, key: string, w: number, h: number, count: number, rng: Rng, color = '#ffffff'): void {
  fromCanvas(scene, key, w, h, (ctx) => {
    ctx.fillStyle = color;
    for (let i = 0; i < count; i++) {
      const r = rng.chance(0.08) ? rng.float(1.2, 2) : rng.float(0.4, 1.1);
      ctx.globalAlpha = rng.float(0.25, 1);
      ctx.beginPath();
      ctx.arc(rng.float(0, w), rng.float(0, h), r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  });
}

// ── colour helpers used by fx ────────────────────────────────────────────
export function hexString(color: number): string {
  return '#' + (color & 0xffffff).toString(16).padStart(6, '0');
}

/** Solid soft-edged dot `__dot_<hex>` (16 logical px). Pre-coloured: never tint at runtime. */
export function ensureDot(scene: Phaser.Scene, color: number): string {
  const key = `__dot_${hexString(color).slice(1)}`;
  fromCanvas(scene, key, 16, 16, (ctx) => {
    const g = ctx.createRadialGradient(8, 8, 0, 8, 8, 8);
    g.addColorStop(0, hexString(color));
    g.addColorStop(0.65, hexString(color));
    g.addColorStop(1, hexString(color) + '00');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 16, 16);
  });
  return key;
}

/** Radial glow `__halo_<hex>` (64 logical px) for the Canvas-renderer glow fallback. */
export function ensureHalo(scene: Phaser.Scene, color: number): string {
  const key = `__halo_${hexString(color).slice(1)}`;
  fromCanvas(scene, key, 64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, hexString(color) + 'cc');
    g.addColorStop(0.4, hexString(color) + '55');
    g.addColorStop(1, hexString(color) + '00');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  });
  return key;
}
