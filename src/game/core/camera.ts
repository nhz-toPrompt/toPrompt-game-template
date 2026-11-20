/**
 * Hi-DPI cameras and tilesets (sharpness approach B). LOCKED.
 *
 * The canvas is logical × renderScale (s). Every camera is patched so that ALL camera maths runs exactly like
 * stock Phaser 3.90 at logical size — logical viewport, logical zoom, stock centre-zoom scroll semantics — and
 * only the final view matrix is multiplied by s. For game code a camera therefore behaves exactly as an
 * unpatched camera would at renderScale 1: scroll/zoom/zoomTo/pan/shake/flash/fade/follow/bounds/deadzone/
 * worldView/midPoint/getWorldPoint, extra cameras (minimaps) with their own zoom, viewports in logical units.
 * Verified by `pnpm test:camera` (renderScale 2 vs 1, max mismatch 1 logical px).
 *
 * Known leak: reading camera.x / y / width / height returns canvas pixels (the renderer needs them).
 * Set them with setViewport / setPosition / setSize (logical, patched) instead of assigning.
 */
import * as Phaser from 'phaser';

type Cam = Phaser.Cameras.Scene2D.Camera & {
  __hiDpi?: number;
  _zoomX: number;
  _zoomY: number;
  _follow: { x: number; y: number } | null;
  _bounds: Phaser.Geom.Rectangle;
  renderRoundPixels: boolean;
  renderList: unknown[];
  matrix: Phaser.GameObjects.Components.TransformMatrix;
  rotation: number;
  shakeEffect: Phaser.Cameras.Scene2D.Effects.Shake & { preRender(): void };
  panEffect: Phaser.Cameras.Scene2D.Effects.Pan;
};

const Linear = Phaser.Math.Linear;

/** > 0 while Phaser itself sizes cameras (fromJSON on boot, onResize): those values are already canvas px. */
let internal = 0;

export function installHiDpiCamera(camera: Phaser.Cameras.Scene2D.Camera, s: number): void {
  const cam = camera as Cam;
  if (s === 1 || cam.__hiDpi) return;
  cam.__hiDpi = s;

  // Logical size of the viewport (the renderer keeps using canvas pixels in cam.width/height).
  const lw = () => cam.width / s;
  const lh = () => cam.height / s;

  // ── zoom: public value is logical; the stored value is logical × s ──
  const lz = cam.zoomX;
  const lzy = cam.zoomY;
  Object.defineProperty(cam, 'zoomX', { configurable: true, get: () => cam._zoomX / s, set: (v: number) => { cam._zoomX = v * s; cam.dirty = true; } });
  Object.defineProperty(cam, 'zoomY', { configurable: true, get: () => cam._zoomY / s, set: (v: number) => { cam._zoomY = v * s; cam.dirty = true; } });
  Object.defineProperty(cam, 'zoom', {
    configurable: true,
    get: () => (cam._zoomX + cam._zoomY) / 2 / s,
    set: (v: number) => { cam._zoomX = v * s; cam._zoomY = v * s; cam.dirty = true; },
  });
  cam._zoomX = lz * s;
  cam._zoomY = lzy * s;
  Object.defineProperty(cam, 'displayWidth', { configurable: true, get: () => cam.width / cam._zoomX });
  Object.defineProperty(cam, 'displayHeight', { configurable: true, get: () => cam.height / cam._zoomY });

  // ── viewport setters take logical units ──
  const proto = Phaser.Cameras.Scene2D.Camera.prototype;
  const k = () => (internal > 0 ? 1 : s);
  cam.setViewport = (x: number, y: number, width: number, height?: number) =>
    proto.setViewport.call(cam, x * k(), y * k(), width * k(), (height === undefined ? width : height) * k()) as Cam;
  cam.setPosition = (x: number, y?: number) => proto.setPosition.call(cam, x * k(), (y === undefined ? x : y) * k()) as Cam;
  cam.setSize = (width: number, height?: number) => proto.setSize.call(cam, width * k(), height === undefined ? undefined : height * k()) as Cam;

  // ── stock formulas, evaluated with the logical viewport ──
  cam.clampX = (x: number) => {
    const b = cam._bounds;
    const dw = cam.displayWidth;
    const bx = b.x + (dw - lw()) / 2;
    const bw = Math.max(bx, bx + b.width - dw);
    return x < bx ? bx : x > bw ? bw : x;
  };
  cam.clampY = (y: number) => {
    const b = cam._bounds;
    const dh = cam.displayHeight;
    const by = b.y + (dh - lh()) / 2;
    const bh = Math.max(by, by + b.height - dh);
    return y < by ? by : y > bh ? bh : y;
  };
  cam.centerOnX = (x: number) => {
    cam.midPoint.x = x;
    cam.scrollX = x - lw() * 0.5;
    if (cam.useBounds) cam.scrollX = cam.clampX(cam.scrollX);
    return cam;
  };
  cam.centerOnY = (y: number) => {
    cam.midPoint.y = y;
    cam.scrollY = y - lh() * 0.5;
    if (cam.useBounds) cam.scrollY = cam.clampY(cam.scrollY);
    return cam;
  };
  cam.centerToBounds = () => {
    if (cam.useBounds) {
      const b = cam._bounds;
      cam.midPoint.set(b.centerX, b.centerY);
      cam.scrollX = b.centerX - lw() * 0.5;
      cam.scrollY = b.centerY - lh() * 0.5;
    }
    return cam;
  };
  cam.getScroll = (x: number, y: number, out?: Phaser.Math.Vector2) => {
    const o = out ?? new Phaser.Math.Vector2();
    o.x = x - lw() * 0.5;
    o.y = y - lh() * 0.5;
    if (cam.useBounds) { o.x = cam.clampX(o.x); o.y = cam.clampY(o.y); }
    return o;
  };
  const originalStartFollow = proto.startFollow;
  cam.startFollow = ((target, roundPixels, lerpX, lerpY, offsetX, offsetY) => {
    originalStartFollow.call(cam, target, roundPixels, lerpX, lerpY, offsetX, offsetY);
    const t = target as { x: number; y: number };
    const fx = t.x - cam.followOffset.x;
    const fy = t.y - cam.followOffset.y;
    cam.midPoint.set(fx, fy);
    cam.scrollX = fx - lw() / 2;
    cam.scrollY = fy - lh() / 2;
    if (cam.useBounds) { cam.scrollX = cam.clampX(cam.scrollX); cam.scrollY = cam.clampY(cam.scrollY); }
    return cam;
  }) as typeof cam.startFollow;

  // Stock Shake multiplies its offset by zoom and the canvas width; both are s× larger here.
  const originalShake = proto.shake;
  cam.shake = ((duration, intensity, force, callback, context) => {
    let i: number | Phaser.Math.Vector2 | undefined = intensity;
    if (typeof i === 'number') i = i / s;
    else if (i) i = new Phaser.Math.Vector2(i.x / s, i.y / s);
    return originalShake.call(cam, duration, i, force, callback, context);
  }) as typeof cam.shake;

  // Screen (canvas px) → world, consistent with the matrix below.
  const tmp = new Phaser.Math.Vector2();
  cam.getWorldPoint = (<O extends Phaser.Math.Vector2>(x: number, y: number, output?: O): O => {
    const out = (output ?? new Phaser.Math.Vector2()) as O;
    cam.matrix.applyInverse(x, y, tmp);
    out.x = tmp.x + cam.scrollX;
    out.y = tmp.y + cam.scrollY;
    return out;
  }) as typeof cam.getWorldPoint;

  // Port of Phaser 3.90 Camera.preRender at logical size; only the final matrix carries s.
  cam.preRender = function preRender(this: Cam) {
    this.renderList.length = 0;
    const width = lw();
    const height = lh();
    const halfWidth = width * 0.5;
    const halfHeight = height * 0.5;
    const zoomX = this.zoomX; // logical
    const zoomY = this.zoomY;
    const matrix = this.matrix;
    this.renderRoundPixels = this.roundPixels && Number.isInteger(this._zoomX) && Number.isInteger(this._zoomY);

    const originX = width * this.originX;
    const originY = height * this.originY;
    const follow = this._follow;
    const deadzone = this.deadzone;
    let sx = this.scrollX;
    let sy = this.scrollY;

    if (deadzone) Phaser.Geom.Rectangle.CenterOn(deadzone, this.midPoint.x, this.midPoint.y);

    let emitFollowEvent = false;
    if (follow && !this.panEffect.isRunning) {
      const lerp = this.lerp;
      const fx = follow.x - this.followOffset.x;
      const fy = follow.y - this.followOffset.y;
      if (deadzone) {
        if (fx < deadzone.x) sx = Linear(sx, sx - (deadzone.x - fx), lerp.x);
        else if (fx > deadzone.right) sx = Linear(sx, sx + (fx - deadzone.right), lerp.x);
        if (fy < deadzone.y) sy = Linear(sy, sy - (deadzone.y - fy), lerp.y);
        else if (fy > deadzone.bottom) sy = Linear(sy, sy + (fy - deadzone.bottom), lerp.y);
      } else {
        sx = Linear(sx, fx - originX, lerp.x);
        sy = Linear(sy, fy - originY, lerp.y);
      }
      emitFollowEvent = true;
    }
    if (this.roundPixels) { sx = Math.floor(sx); sy = Math.floor(sy); }
    if (this.useBounds) { sx = this.clampX(sx); sy = this.clampY(sy); }

    this.scrollX = sx;
    this.scrollY = sy;
    const midX = sx + halfWidth;
    const midY = sy + halfHeight;
    this.midPoint.set(midX, midY);

    const displayWidth = Math.floor(width / zoomX + 0.5);
    const displayHeight = Math.floor(height / zoomY + 0.5);
    const vwx = Math.floor(midX - displayWidth / 2 + 0.5);
    const vwy = Math.floor(midY - displayHeight / 2 + 0.5);
    this.worldView.setTo(vwx, vwy, displayWidth, displayHeight);

    // Stock: T(x + o)·R·Z·T(-o) at s = 1. Here: T(s·(x + o))·R·(s·Z)·T(-o).
    matrix.applyITRS(
      Math.floor(this.x + this.width * this.originX + 0.5),
      Math.floor(this.y + this.height * this.originY + 0.5),
      this.rotation,
      this._zoomX, this._zoomY,
    );
    matrix.translate(-originX, -originY);
    this.shakeEffect.preRender();
    if (emitFollowEvent) this.emit(Phaser.Cameras.Scene2D.Events.FOLLOW_UPDATE, this, follow);
  } as typeof cam.preRender;
}

let patched = false;

/**
 * Global prototype patches (idempotent), installed by startGame:
 * - every camera created through a CameraManager (main camera on boot/restart, this.cameras.add) is hi-DPI;
 *   cameras.add(x, y, w, h) takes logical units.
 * - tilesets built from hi-DPI textures (art.*) sample the right texels.
 */
export function installHiDpiPatches(): void {
  if (patched) return;
  patched = true;

  const CM = Phaser.Cameras.Scene2D.CameraManager.prototype as unknown as {
    add: (x?: number, y?: number, width?: number, height?: number, makeMain?: boolean, name?: string) => Phaser.Cameras.Scene2D.Camera;
    fromJSON: (...a: unknown[]) => unknown;
    onResize: (...a: unknown[]) => unknown;
    scene: Phaser.Scene;
  };
  // Phaser's own boot/start (fromJSON) and resize paths pass canvas-pixel sizes: don't scale those.
  for (const m of ['fromJSON', 'onResize'] as const) {
    const original = CM[m];
    CM[m] = function (this: typeof CM, ...a: unknown[]) {
      internal++;
      try { return original.apply(this, a); } finally { internal--; }
    };
  }
  const originalAdd = CM.add;
  CM.add = function (this: typeof CM, x?: number, y?: number, width?: number, height?: number, makeMain?: boolean, name?: string) {
    const s = (this.scene.sys.registry.get('renderScale') as number) || 1;
    const k = (v: number | undefined) => (v === undefined || internal > 0 ? v : v * s);
    const cam = originalAdd.call(this, k(x), k(y), k(width), k(height), makeMain, name);
    installHiDpiCamera(cam, s);
    return cam;
  };

  // Tileset UVs are frameX / glTexture.width: give hi-DPI tilesets a texture view sized in logical px.
  const TS = Phaser.Tilemaps.Tileset.prototype as unknown as { setImage: (t: Phaser.Textures.Texture) => unknown; glTexture: unknown };
  const originalSetImage = TS.setImage;
  TS.setImage = function (this: typeof TS, texture: Phaser.Textures.Texture) {
    const r = originalSetImage.call(this, texture);
    const s = ((texture.customData as Record<string, unknown> | undefined)?.__hiDpi as number | undefined) ?? 1;
    const gl = this.glTexture as { width: number; height: number } | null;
    if (s !== 1 && gl) {
      this.glTexture = Object.create(gl, { width: { value: gl.width / s }, height: { value: gl.height / s } });
    }
    return r;
  };
}
