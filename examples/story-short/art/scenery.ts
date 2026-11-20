import type * as Phaser from 'phaser';
import * as art from '@/game/core/art';

/** Simple vector characters: body colour, accent colour. */
function person(scene: Phaser.Scene, key: string, body: number, accent: number, hat?: number) {
  art.fromGraphics(scene, key, 60, 120, (g) => {
    g.fillStyle(body).fillRoundedRect(12, 46, 36, 64, 12);
    g.fillStyle(accent).fillRect(12, 70, 36, 8);
    g.fillStyle(0xf1c7a1).fillCircle(30, 30, 16);
    g.fillStyle(0x1d1d24).fillCircle(24, 30, 2).fillCircle(36, 30, 2);
    if (hat !== undefined) g.fillStyle(hat).fillRect(10, 12, 40, 8).fillRect(18, 2, 24, 12);
    g.fillStyle(0x2b2b33).fillRect(16, 108, 10, 12).fillRect(34, 108, 10, 12);
  });
}

export function makeScenery(scene: Phaser.Scene, W: number, H: number): void {
  // Skies
  art.gradientTexture(scene, 'sky-harbor', W, H, ['#2b2d4a', '#5b5476', '#c27b6b']);
  art.gradientTexture(scene, 'sky-forest', W, H, ['#0e1a18', '#17302a', '#24463a']);
  art.gradientTexture(scene, 'sky-cave', W, H, ['#05070d', '#0d1424', '#14223a']);
  art.gradientTexture(scene, 'sky-storm', W, H, ['#0b0f1a', '#1c2335', '#2c3550']);
  // Harbor
  art.fromGraphics(scene, 'sea', W, 220, (g) => { g.fillStyle(0x1f3b5c).fillRect(0, 0, W, 220); g.fillStyle(0x2a4f78, 0.6).fillRect(0, 0, W, 10); });
  art.fromGraphics(scene, 'wave', 160, 24, (g) => { g.lineStyle(4, 0x9cc4e4, 0.55).beginPath().arc(40, 24, 34, Math.PI * 1.2, Math.PI * 1.8).strokePath().beginPath().arc(120, 24, 34, Math.PI * 1.2, Math.PI * 1.8).strokePath(); });
  art.fromGraphics(scene, 'pier', 520, 40, (g) => { g.fillStyle(0x5a3f2b).fillRect(0, 0, 520, 18); for (let x = 10; x < 520; x += 60) g.fillRect(x, 18, 10, 22); });
  art.fromGraphics(scene, 'boat', 220, 110, (g) => {
    g.fillStyle(0x8a3b2e).fillTriangle(0, 60, 220, 60, 180, 100).fillTriangle(0, 60, 180, 100, 40, 100);
    g.fillStyle(0xd9c7a3).fillRect(104, 0, 6, 60);
    g.fillStyle(0xeee3c9).fillTriangle(112, 4, 112, 56, 190, 56);
  });
  art.fromGraphics(scene, 'house', 240, 220, (g) => {
    g.fillStyle(0x6d5a52).fillRect(0, 80, 240, 140);
    g.fillStyle(0x3d2e2a).fillTriangle(-10, 84, 120, 0, 250, 84);
    g.fillStyle(0xffd27a).fillRect(40, 120, 54, 46).fillRect(146, 120, 54, 46);
    g.fillStyle(0x2b211e).fillRect(102, 150, 36, 70);
  });
  art.fromGraphics(scene, 'distant-light', 60, 240, (g) => {
    g.fillStyle(0x3a3f55).fillRect(22, 40, 16, 200);
    g.fillStyle(0x23273a).fillRect(18, 24, 24, 20);
  });
  // Forest
  art.fromGraphics(scene, 'pine', 200, 420, (g) => {
    g.fillStyle(0x3d2b1f).fillRect(90, 330, 20, 90);
    g.fillStyle(0x1f3d2f);
    for (let i = 0; i < 4; i++) g.fillTriangle(100, 20 + i * 70, 10 + i * 6, 170 + i * 60, 190 - i * 6, 170 + i * 60);
  });
  art.fromGraphics(scene, 'oak', 220, 300, (g) => {
    g.fillStyle(0x4a3527).fillRect(80, 120, 60, 180);
    g.fillStyle(0x140d09).fillEllipse(110, 210, 34, 56);
    g.fillStyle(0x2d4a33).fillCircle(110, 90, 90);
  });
  art.fromGraphics(scene, 'hut', 220, 170, (g) => {
    g.fillStyle(0x4f3a2a).fillRect(10, 60, 200, 110);
    g.fillStyle(0x2c211a).fillTriangle(0, 64, 110, 0, 220, 64);
    g.fillStyle(0xff9b4a).fillRect(140, 100, 40, 34);
  });
  art.fromGraphics(scene, 'firefly', 10, 10, (g) => { g.fillStyle(0xfff3a0).fillCircle(5, 5, 3); g.fillStyle(0xfff3a0, 0.35).fillCircle(5, 5, 5); });
  // Cave
  art.fromGraphics(scene, 'cave-rock', W, H, (g) => {
    g.fillStyle(0x0a0d14);
    g.fillTriangle(0, 0, 420, 0, 0, 420).fillTriangle(W, 0, W - 460, 0, W, 380);
    g.fillRect(0, H - 120, W, 120).fillTriangle(0, H - 120, 260, H - 120, 0, H - 300).fillTriangle(W, H - 120, W - 300, H - 120, W, H - 260);
  });
  art.fromGraphics(scene, 'crystal', 60, 120, (g) => {
    g.fillStyle(0x5ad1ff, 0.9).fillTriangle(30, 0, 0, 120, 60, 120);
    g.fillStyle(0xbdf0ff, 0.8).fillTriangle(30, 0, 22, 120, 34, 120);
  });
  art.fromGraphics(scene, 'moth', 90, 60, (g) => {
    g.fillStyle(0xf4f1de, 0.95).fillEllipse(24, 26, 46, 36).fillEllipse(66, 26, 46, 36);
    g.fillStyle(0xd8d2b4).fillEllipse(45, 32, 12, 40);
    g.fillStyle(0x1d1d24).fillCircle(41, 18, 2).fillCircle(49, 18, 2);
  });
  art.fromGraphics(scene, 'drip', 6, 14, (g) => g.fillStyle(0x9cc4e4).fillEllipse(3, 7, 6, 14));
  // Lighthouse
  art.fromGraphics(scene, 'tower', 220, 560, (g) => {
    g.fillStyle(0xd9d2c3).fillTriangle(40, 560, 70, 120, 150, 120).fillTriangle(40, 560, 150, 120, 180, 560);
    g.fillStyle(0xa83232).fillRect(54, 300, 112, 40).fillRect(62, 200, 96, 34);
    g.fillStyle(0x2b2f3a).fillRect(60, 60, 100, 64);
    g.fillStyle(0x4a4f5e).fillTriangle(50, 64, 110, 10, 170, 64);
  });
  art.fromGraphics(scene, 'lamp', 80, 60, (g) => { g.fillStyle(0xfff1b8).fillRoundedRect(0, 0, 80, 60, 10); });
  art.fromGraphics(scene, 'beam', 700, 160, (g) => { g.fillStyle(0xfff6c8, 0.22).fillTriangle(0, 80, 700, 0, 700, 160); g.fillStyle(0xfff6c8, 0.18).fillTriangle(0, 80, 700, 40, 700, 120); });
  art.fromGraphics(scene, 'rock', 400, 120, (g) => { g.fillStyle(0x1b1f2b).fillEllipse(200, 120, 400, 180); });
  art.fromGraphics(scene, 'ship', 120, 90, (g) => {
    g.fillStyle(0x3b2a20).fillTriangle(0, 60, 120, 60, 100, 86).fillTriangle(0, 60, 100, 86, 20, 86);
    g.fillStyle(0xcfc6b0).fillRect(56, 0, 4, 60);
    g.fillStyle(0xe8e0cc).fillTriangle(60, 4, 60, 54, 104, 54);
  });
  art.fromGraphics(scene, 'raindrop', 3, 22, (g) => g.fillStyle(0xbfd7ff, 0.7).fillRect(0, 0, 3, 22));
  // People
  person(scene, 'wren', 0x2f6f9f, 0xf2c14e);
  person(scene, 'ilse', 0x6a5a7a, 0xe0d4c0);
  person(scene, 'maro', 0x7a4b2b, 0x2b3a55, 0x1f2a3a);
  person(scene, 'brannock', 0x3b3b3b, 0x8a5a2a, 0x2b2b2b);
}
