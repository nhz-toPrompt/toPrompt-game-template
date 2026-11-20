import type * as Phaser from 'phaser';
import * as art from '@/game/core/art';
import { PIECE_SIZE } from '../data/levels';
import { TUNING } from '../data/tuning';

export function makeTextures(scene: Phaser.Scene, W: number, H: number): void {
  art.gradientTexture(scene, 'sky', W, H, ['#4a6fa5', '#9cc4e4', '#f6d6a8']);
  art.fromGraphics(scene, 'mountains', W, 260, (g) => {
    g.fillStyle(0x6c7fa3).fillTriangle(-80, 260, 220, 40, 520, 260).fillTriangle(300, 260, 640, 10, 980, 260);
    g.fillStyle(0x7d91b4).fillTriangle(700, 260, 1020, 70, 1360, 260);
  });
  art.fromGraphics(scene, 'cloud', 180, 70, (g) => {
    g.fillStyle(0xffffff).fillCircle(50, 42, 26).fillCircle(92, 32, 32).fillCircle(134, 44, 24).fillRect(50, 44, 84, 26);
  });
  art.fromGraphics(scene, 'ground', W, H - TUNING.groundTop, (g) => {
    g.fillStyle(0x6b8e3a).fillRect(0, 0, W, 14);
    g.fillStyle(0x7a5530).fillRect(0, 14, W, H);
  });
  const p = TUNING.platform;
  art.fromGraphics(scene, 'platform', p.width, p.height, (g) => {
    g.fillStyle(0x8a8f99).fillRoundedRect(0, 0, p.width, p.height, 8);
    g.fillStyle(0xa3a9b4).fillRect(6, 4, p.width - 12, 8);
  });
  art.fromGraphics(scene, 'plinth', 120, TUNING.groundTop - p.top - p.height, (g) => {
    g.fillStyle(0x6f747d).fillRect(0, 0, 120, TUNING.groundTop - p.top - p.height);
  });
  const r = TUNING.stone.radius;
  art.fromGraphics(scene, 'stone', r * 2, r * 2, (g) => {
    g.fillStyle(0x5d5f66).fillCircle(r, r, r);
    g.fillStyle(0x7b7e87).fillCircle(r - 5, r - 6, r * 0.6);
    g.fillStyle(0x9a9ea8).fillCircle(r - 8, r - 9, r * 0.22);
  });
  const c = PIECE_SIZE.crate;
  art.fromGraphics(scene, 'crate', c.w, c.h, (g) => {
    g.fillStyle(0xb7793f).fillRect(0, 0, c.w, c.h);
    g.lineStyle(5, 0x8a5626).strokeRect(2.5, 2.5, c.w - 5, c.h - 5).lineBetween(4, 4, c.w - 4, c.h - 4);
  });
  const pl = PIECE_SIZE.plank;
  art.fromGraphics(scene, 'plank', pl.w, pl.h, (g) => {
    g.fillStyle(0xc68b4e).fillRoundedRect(0, 0, pl.w, pl.h, 4);
    g.lineStyle(2, 0x9a6431).lineBetween(8, pl.h / 2, pl.w - 8, pl.h / 2);
  });
  const pi = PIECE_SIZE.pillar;
  art.fromGraphics(scene, 'pillar', pi.w, pi.h, (g) => {
    g.fillStyle(0xd9d2c3).fillRect(0, 0, pi.w, pi.h);
    g.fillStyle(0xbdb5a5).fillRect(0, 0, pi.w, 8).fillRect(0, pi.h - 8, pi.w, 8);
  });
  const id = PIECE_SIZE.idol;
  art.fromGraphics(scene, 'idol', id.w, id.h, (g) => {
    g.fillStyle(0xf2c14e).fillRoundedRect(4, 14, id.w - 8, id.h - 14, 6);
    g.fillStyle(0xf2c14e).fillCircle(id.w / 2, 12, 11);
    g.fillStyle(0x1d1d1d).fillCircle(id.w / 2 - 4, 11, 2).fillCircle(id.w / 2 + 4, 11, 2);
    g.lineStyle(2, 0xc4922a).strokeRoundedRect(4, 14, id.w - 8, id.h - 14, 6);
  });
  art.fromGraphics(scene, 'aim-dot', 10, 10, (g) => g.fillStyle(0xffffff).fillCircle(5, 5, 5));
  art.fromGraphics(scene, 'ring', TUNING.launch.radius * 2, TUNING.launch.radius * 2, (g) => {
    g.lineStyle(3, 0xffffff, 0.35).strokeCircle(TUNING.launch.radius, TUNING.launch.radius, TUNING.launch.radius - 2);
  });
  art.fromGraphics(scene, 'flag', 46, 120, (g) => {
    g.fillStyle(0xeeeeee).fillRect(2, 0, 5, 120);
    g.fillStyle(0xe63946).fillTriangle(7, 6, 46, 20, 7, 34);
  });
}
