/**
 * Dev-only camera conformance harness (`/dev-harness/camera`). LOCKED.
 * Deterministic scene + `window.__CC__.step(name)` → probes. scripts/test-camera.ts runs it at renderScale 1
 * (no patches = stock Phaser 3.90) and renderScale 2 and fails on any mismatch > 1 logical px.
 */
import * as Phaser from 'phaser';
import * as art from '../art';

const WORLD = { w: 4000, h: 2400 };
const TILE = 64;
const TILE_COLORS = ['#c0392b', '#27ae60', '#2980b9', '#f1c40f'];

/** Logical screen points sampled in every step (kept away from the minimap and UI corners). */
const SAMPLES: Array<[number, number]> = [];
for (let y = 90; y <= 690; y += 75) for (let x = 70; x <= 1210; x += 95) SAMPLES.push([x, y]);

export interface Probe {
  step: string;
  cam: Record<string, number>;
  minimap: Record<string, number>;
  points: Array<{ lx: number; ly: number; wx: number; wy: number; hits: string[]; pwx: number; pwy: number; tile: number }>;
  culled: number;
  /** RGB per sample point, plus a 3×3 neighbourhood of ±1 logical px (for edge tolerance). */
  colors: Array<{ c: number[]; n: number[][] }>;
  ui: Record<string, number>;
  particles: number;
}

declare global {
  interface Window { __CC__?: { ready: boolean; renderScale: number; step: (name: string) => Promise<Probe>; pointerWorld: () => { x: number; y: number }; sizes: () => Record<string, number | null> } }
}

export class CameraConformanceScene extends Phaser.Scene {
  private target!: Phaser.GameObjects.Image;
  private minimap!: Phaser.Cameras.Scene2D.Camera;
  private layer!: Phaser.Tilemaps.TilemapLayer;
  private ui!: Phaser.GameObjects.Image;
  private emitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private s = 1;

  constructor() {
    super('CameraConformance');
  }

  preload(): void {
    art.fromCanvas(this, 'cc-tiles', TILE * 4, TILE, (ctx) => {
      TILE_COLORS.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(i * TILE, 0, TILE, TILE); });
    });
    art.fromGraphics(this, 'cc-box', 160, 100, (g) => g.fillStyle(0xff00ff).fillRect(0, 0, 160, 100));
    art.fromGraphics(this, 'cc-child', 140, 90, (g) => g.fillStyle(0x00ffff).fillRect(0, 0, 140, 90));
    art.fromGraphics(this, 'cc-ui', 120, 70, (g) => g.fillStyle(0xffffff).fillRect(0, 0, 120, 70));
    art.fromGraphics(this, 'cc-part', 40, 40, (g) => g.fillStyle(0xff8800).fillRect(0, 0, 40, 40));
    art.fromGraphics(this, 'cc-dot', 8, 8, (g) => g.fillStyle(0xffffff).fillRect(0, 0, 8, 8));
  }

  create(): void {
    this.s = (this.registry.get('renderScale') as number) || 1;

    // Tilemap (hi-DPI art tileset) covering the whole world.
    const cols = WORLD.w / TILE;
    const rows = WORLD.h / TILE;
    const data: number[][] = [];
    for (let y = 0; y < rows; y++) { const r: number[] = []; for (let x = 0; x < cols; x++) r.push((x + 2 * y) % 4); data.push(r); }
    const map = this.make.tilemap({ data, tileWidth: TILE, tileHeight: TILE });
    const tileset = map.addTilesetImage('cc-tiles', 'cc-tiles', TILE, TILE, 0, 0)!;
    this.layer = map.createLayer(0, tileset, 0, 0)!;

    // Interactive objects: sprite, container (+ interactive child), text.
    this.add.image(900, 700, 'cc-box').setName('sprite').setDepth(10).setInteractive();
    const child = this.add.image(60, 30, 'cc-child').setName('container-child').setInteractive();
    const container = this.add.container(1300, 820, [child]).setName('container').setDepth(10);
    container.setSize(320, 220).setInteractive();
    this.add.text(1650, 640, 'HIT ME', { fontSize: '64px', color: '#000000', backgroundColor: '#ffffff' })
      .setResolution(this.s).setName('text').setDepth(10).setInteractive();
    this.add.image(2600, 1500, 'cc-box').setName('far-sprite').setDepth(10).setInteractive();

    // World-space particles (frozen: no speed, very long life).
    this.emitter = this.add.particles(0, 0, 'cc-part', { speed: 0, lifespan: 1e9, emitting: false, gravityY: 0 }).setDepth(9);
    [[1100, 760], [1500, 1000], [2700, 1600], [600, 400]].forEach(([x, y]) => this.emitter.emitParticleAt(x, y, 1));

    // scrollFactor(0) UI.
    this.ui = this.add.image(40, 600, 'cc-ui').setOrigin(0).setScrollFactor(0).setDepth(20).setName('ui').setInteractive();

    // Main camera follows a target inside bounds.
    this.target = this.add.image(1200, 800, 'cc-dot').setVisible(false);
    const cam = this.cameras.main;
    cam.setBounds(0, 0, WORLD.w, WORLD.h);
    cam.startFollow(this.target, false, 1, 1);

    // Minimap: second camera, own zoom, own bounds, follows the same target.
    this.minimap = this.cameras.add(1000, 20, 256, 144).setZoom(0.08).setBounds(0, 0, WORLD.w, WORLD.h).setName('minimap');
    this.minimap.setBackgroundColor(0x000000).startFollow(this.target, false, 1, 1);
    this.minimap.ignore([this.ui]);

    window.__CC__ = {
      ready: true,
      renderScale: this.s,
      step: (name) => this.step(name),
      pointerWorld: () => ({ x: this.input.activePointer.worldX, y: this.input.activePointer.worldY }),
      sizes: () => this.sizes(),
    };
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { delete window.__CC__; });
  }

  /** Size-like APIs a game might read, for check-game R13 (which return canvas px at renderScale 2?). */
  private sizes(): Record<string, number | null> {
    const cam = this.cameras.main;
    const mini = this.minimap;
    const g = this.game;
    const sys = this.sys as Phaser.Scenes.Systems & { canvas?: HTMLCanvasElement };
    const n = (v: unknown) => (typeof v === 'number' ? Math.round(v * 100) / 100 : null);
    return {
      'cameras.main.x': n(cam.x), 'cameras.main.y': n(cam.y),
      'cameras.main.width': n(cam.width), 'cameras.main.height': n(cam.height),
      'cameras.main.displayWidth': n(cam.displayWidth), 'cameras.main.displayHeight': n(cam.displayHeight),
      'cameras.main.centerX': n(cam.centerX), 'cameras.main.centerY': n(cam.centerY),
      'cameras.main.worldView.width': n(cam.worldView.width), 'cameras.main.midPoint.x': n(cam.midPoint.x),
      'cameras.main.zoom': n(cam.zoom),
      'minimap.x': n(mini.x), 'minimap.width': n(mini.width), 'minimap.displayWidth': n(mini.displayWidth), 'minimap.centerX': n(mini.centerX),
      'scale.width': n(this.scale.width), 'scale.height': n(this.scale.height),
      'scale.gameSize.width': n(this.scale.gameSize.width), 'scale.baseSize.width': n(this.scale.baseSize.width),
      'scale.displaySize.width': n(this.scale.displaySize.width), 'scale.canvasBounds.width': n(this.scale.canvasBounds.width),
      'scale.displayScale.x': n(this.scale.displayScale.x), 'scale.zoom': n(this.scale.zoom),
      'game.config.width': n(Number(g.config.width)), 'game.config.height': n(Number(g.config.height)),
      'sys.game.config.width': n(Number(this.sys.game.config.width)),
      'game.canvas.width': n(g.canvas.width), 'game.canvas.height': n(g.canvas.height),
      'sys.canvas.width': n(sys.canvas?.width), 'sys.canvas.height': n(sys.canvas?.height),
      'game.renderer.width': n(g.renderer.width), 'game.renderer.height': n(g.renderer.height),
      'sys.renderer.width': n(this.sys.renderer.width),
      'physics(world bounds) n/a': null,
      'input.activePointer.x (after move to logical 100)': (() => { this.input.activePointer.position.set(100 * this.s, 0); return n(this.input.activePointer.x); })(),
      'input.activePointer.worldX': (() => { this.input.hitTestPointer(this.input.activePointer); return n(this.input.activePointer.worldX - cam.scrollX); })(),
      'cameras.main.getBounds().width': n(cam.getBounds().width),
    };
  }

  private frames(n: number): Promise<void> {
    return new Promise((resolve) => {
      let left = n;
      const tick = () => { if (--left <= 0) { this.events.off(Phaser.Scenes.Events.POST_UPDATE, tick); resolve(); } };
      this.events.on(Phaser.Scenes.Events.POST_UPDATE, tick);
    });
  }

  private async step(name: string): Promise<Probe> {
    const cam = this.cameras.main;
    switch (name) {
      case 'initial': break;
      case 'scrolled': this.target.setPosition(2500, 1500); break;
      case 'bounds': this.target.setPosition(3950, 2350); break;
      case 'origin-bounds': this.target.setPosition(10, 10); break;
      case 'zoomTo': {
        this.target.setPosition(1200, 800);
        await this.frames(2);
        await new Promise<void>((r) => { cam.zoomTo(1.6, 150, 'Linear', true, (_c: unknown, p: number) => { if (p >= 1) r(); }); });
        break;
      }
      case 'pan': {
        cam.stopFollow();
        await new Promise<void>((r) => { cam.pan(1800, 1000, 150, 'Linear', true, (_c: unknown, p: number) => { if (p >= 1) r(); }); });
        break;
      }
      case 'zoomOut': cam.setZoom(0.75); break;
      case 'minimap-move': this.minimap.setViewport(40, 40, 320, 180).setZoom(0.1); break;
      case 'fade': {
        await new Promise<void>((r) => { cam.fadeOut(80, 255, 0, 0); cam.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => r()); });
        break;
      }
      case 'flash': {
        cam.resetFX();
        await this.frames(2);
        cam.flash(4000, 0, 0, 255, true);
        break;
      }
      default: throw new Error(`unknown step ${name}`);
    }
    await this.frames(4);
    return this.probe(name);
  }

  private async probe(step: string): Promise<Probe> {
    const cam = this.cameras.main;
    const s = this.s;
    const pointer = this.input.activePointer;
    const points: Probe['points'] = SAMPLES.map(([lx, ly]) => {
      const w = cam.getWorldPoint(lx * s, ly * s);
      pointer.position.set(lx * s, ly * s);
      const hits = this.input.hitTestPointer(pointer).map((o) => o.name || o.type).sort();
      const tile = this.layer.getTileAtWorldXY(w.x, w.y, true, cam)?.index ?? -1;
      return { lx, ly, wx: w.x, wy: w.y, hits, pwx: pointer.worldX, pwy: pointer.worldY, tile };
    });
    const camState = (c: Phaser.Cameras.Scene2D.Camera) => ({
      scrollX: c.scrollX, scrollY: c.scrollY, zoom: c.zoom,
      wvx: c.worldView.x, wvy: c.worldView.y, wvw: c.worldView.width, wvh: c.worldView.height,
      midX: c.midPoint.x, midY: c.midPoint.y, displayWidth: c.displayWidth, displayHeight: c.displayHeight,
    });
    const ub = this.ui.getBounds();
    const colors = await this.sampleColors();
    return {
      step,
      cam: camState(cam),
      minimap: camState(this.minimap),
      points,
      culled: this.layer.culledTiles.length,
      colors,
      ui: { x: ub.x, y: ub.y, w: ub.width, h: ub.height },
      particles: this.emitter.getAliveParticleCount(),
    };
  }

  /** Read back the rendered frame once and sample every point (centre + ±1 logical px neighbourhood). */
  private sampleColors(): Promise<Probe['colors']> {
    const s = this.s;
    return new Promise((resolve) => {
      this.game.renderer.snapshot((img) => {
        const el = img as HTMLImageElement;
        const c = document.createElement('canvas');
        c.width = el.width; c.height = el.height;
        const ctx = c.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(el, 0, 0);
        const px = (x: number, y: number) => {
          const d = ctx.getImageData(Math.min(c.width - 1, Math.max(0, Math.round(x))), Math.min(c.height - 1, Math.max(0, Math.round(y))), 1, 1).data;
          return [d[0], d[1], d[2]];
        };
        const all = [...SAMPLES, [1128, 92], [1100, 120], [1180, 140], [100, 635]] as Array<[number, number]>;
        resolve(all.map(([lx, ly]) => {
          const n: number[][] = [];
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) n.push(px((lx + dx) * s + s / 2 - 0.5, (ly + dy) * s + s / 2 - 0.5));
          return { c: px(lx * s + s / 2 - 0.5, ly * s + s / 2 - 0.5), n };
        }));
      });
    });
  }
}
