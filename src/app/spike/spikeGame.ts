import * as Phaser from 'phaser';

const W = 1280, H = 720;

export function start(parent: HTMLElement) {
  const q = new URLSearchParams(location.search);
  const mode = q.get('mode') === 'a' ? 'a' : 'b';
  const forceCanvas = q.get('renderer') === 'canvas';
  const s = mode === 'b' && !forceCanvas ? Math.min(devicePixelRatio || 1, 2) : 1;

  class Spike extends Phaser.Scene {
    constructor() { super('Spike'); }
    create() {
      const cam = this.cameras.main;
      if (s !== 1) { cam.setZoom(s); cam.centerOn(W / 2, H / 2); }
      // generated texture at s×, frames patched to logical size
      const g = this.make.graphics({}, false);
      g.setScale(s);
      g.fillStyle(0x44aaff).fillCircle(32, 32, 30).lineStyle(1, 0xffffff).strokeCircle(32, 32, 20);
      g.generateTexture('ball', 64 * s, 64 * s);
      g.destroy();
      const tex = this.textures.get('ball');
      if (s !== 1) {
        const f = tex.get();
        const sw = f.source.width, sh = f.source.height;
        const { cutX: cx, cutY: cy, cutWidth: cw, cutHeight: ch } = f;
        f.setSize(cw / s, ch / s, cx / s, cy / s);
        f.u0 = cx / sw; f.v0 = cy / sh; f.u1 = (cx + cw) / sw; f.v1 = (cy + ch) / sh;
      }
      const gr = this.add.graphics();
      gr.lineStyle(1, 0xffffff);
      for (let i = 0; i < 20; i++) gr.lineBetween(40 + i * 12, 40, 40 + i * 12 + 60, 300);
      gr.strokeRect(0.5, 0.5, W - 1, H - 1);
      this.add.text(400, 60, 'Mode ' + mode.toUpperCase() + ' renderScale ' + s + ' — The quick brown fox 0123', { fontSize: '18px', color: '#fff' }).setResolution(s);
      this.add.text(400, 100, 'Small 12px text for sharpness check', { fontSize: '12px', color: '#fff' }).setResolution(s);
      const img = this.physics.add.image(640, 360, 'ball');
      img.setVelocity(200, 140).setBounce(1).setCollideWorldBounds(true);
      this.physics.world.setBounds(0, 0, W, H);
      this.add.image(900, 300, 'ball').setScale(3);
      const info = this.add.text(400, 140, '', { fontSize: '14px', color: '#ff0' }).setResolution(s);
      this.input.on('pointermove', (p: Phaser.Input.Pointer) => info.setText(`pointer x=${p.x.toFixed(0)} worldX=${p.worldX.toFixed(0)} y=${p.y.toFixed(0)} worldY=${p.worldY.toFixed(0)} body=${img.body!.width}`));
      (window as unknown as Record<string, unknown>).__SPIKE__ = { canvases: () => document.querySelectorAll('canvas').length, body: () => img.body!.width, display: () => img.displayWidth };
    }
  }

  const game = new Phaser.Game({
    type: forceCanvas ? Phaser.CANVAS : Phaser.AUTO,
    parent,
    width: W * s,
    height: H * s,
    backgroundColor: '#223',
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    physics: { default: 'arcade', arcade: { gravity: { x: 0, y: 0 } } },
    banner: false,
    audio: { noAudio: true },
    scene: [Spike],
  });
  game.events.once(Phaser.Core.Events.READY, () => console.log('[spike] READY fired'));
  return () => game.destroy(true);
}
