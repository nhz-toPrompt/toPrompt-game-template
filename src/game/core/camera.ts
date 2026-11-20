/**
 * Hi-DPI main camera (sharpness approach B). LOCKED.
 *
 * The canvas is logical × renderScale. Phaser zooms cameras around their centre, which would leak into game
 * code (scrollX would read -640 at rest, scrollFactor(0) objects would be offset). This patches the main camera
 * to zoom around the top-left instead, so for game code the camera behaves exactly like an unzoomed one:
 *   - scrollX/scrollY = world coordinate of the top-left corner (0,0 at rest)
 *   - scrollFactor(0) objects sit at logical screen coordinates
 *   - startFollow / setBounds / centerOn / deadzone / worldView / midPoint work in logical units
 * Not supported on the main camera: setZoom/zoomTo (zoom is reserved for renderScale) and rotation.
 */
import * as Phaser from 'phaser';

type Cam = Phaser.Cameras.Scene2D.Camera & {
  _follow: { x: number; y: number } | null;
  _bounds: Phaser.Geom.Rectangle;
  renderRoundPixels: boolean;
  renderList: unknown[];
  shakeEffect: Phaser.Cameras.Scene2D.Effects.Shake & { preRender(): void };
  panEffect: Phaser.Cameras.Scene2D.Effects.Pan;
  matrix: Phaser.GameObjects.Components.TransformMatrix;
  rotation: number;
};

const Linear = Phaser.Math.Linear;

export function installHiDpiCamera(camera: Phaser.Cameras.Scene2D.Camera, scale: number): void {
  const cam = camera as Cam;
  cam.setOrigin(0, 0);
  cam.setZoom(scale);
  cam.setScroll(0, 0);

  const dw = () => cam.width / cam.zoomX;
  const dh = () => cam.height / cam.zoomY;

  cam.clampX = (x: number) => {
    const b = cam._bounds;
    const max = Math.max(b.x, b.x + b.width - dw());
    return x < b.x ? b.x : x > max ? max : x;
  };
  cam.clampY = (y: number) => {
    const b = cam._bounds;
    const max = Math.max(b.y, b.y + b.height - dh());
    return y < b.y ? b.y : y > max ? max : y;
  };
  cam.centerOnX = (x: number) => {
    cam.midPoint.x = x;
    cam.scrollX = cam.useBounds ? cam.clampX(x - dw() / 2) : x - dw() / 2;
    return cam;
  };
  cam.centerOnY = (y: number) => {
    cam.midPoint.y = y;
    cam.scrollY = cam.useBounds ? cam.clampY(y - dh() / 2) : y - dh() / 2;
    return cam;
  };

  const originalStartFollow = cam.startFollow.bind(cam);
  cam.startFollow = ((target, roundPixels, lerpX, lerpY, offsetX, offsetY) => {
    originalStartFollow(target, roundPixels, lerpX, lerpY, offsetX, offsetY);
    const t = target as { x: number; y: number };
    cam.midPoint.set(t.x - cam.followOffset.x, t.y - cam.followOffset.y);
    cam.scrollX = t.x - cam.followOffset.x - dw() / 2;
    cam.scrollY = t.y - cam.followOffset.y - dh() / 2;
    if (cam.useBounds) { cam.scrollX = cam.clampX(cam.scrollX); cam.scrollY = cam.clampY(cam.scrollY); }
    return cam;
  }) as typeof cam.startFollow;

  // Port of Phaser 3.90 Camera.preRender with top-left zoom semantics.
  cam.preRender = function preRender(this: Cam) {
    this.renderList.length = 0;
    const zx = this.zoomX;
    const zy = this.zoomY;
    const w = this.width / zx;
    const h = this.height / zy;
    this.renderRoundPixels = this.roundPixels && Number.isInteger(zx) && Number.isInteger(zy);

    const follow = this._follow;
    const deadzone = this.deadzone;
    let sx = this.scrollX;
    let sy = this.scrollY;

    if (deadzone) Phaser.Geom.Rectangle.CenterOn(deadzone, this.midPoint.x, this.midPoint.y);

    let emitFollow = false;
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
        sx = Linear(sx, fx - w / 2, lerp.x);
        sy = Linear(sy, fy - h / 2, lerp.y);
      }
      emitFollow = true;
    }

    if (this.roundPixels) {
      // Snap to whole canvas pixels (not whole logical units) so pixel art stays crisp without stepping.
      sx = Math.round(sx * zx) / zx;
      sy = Math.round(sy * zy) / zy;
    }
    if (this.useBounds) {
      sx = this.clampX(sx);
      sy = this.clampY(sy);
    }

    this.scrollX = sx;
    this.scrollY = sy;
    this.midPoint.set(sx + w / 2, sy + h / 2);
    this.worldView.setTo(sx, sy, w, h);

    this.matrix.applyITRS(Math.floor(this.x + 0.5), Math.floor(this.y + 0.5), this.rotation, zx, zy);
    this.shakeEffect.preRender();

    if (emitFollow) this.emit(Phaser.Cameras.Scene2D.Events.FOLLOW_UPDATE, this, follow);
  } as typeof cam.preRender;
}
