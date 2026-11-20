import type * as Phaser from 'phaser';
import * as art from '@/game/core/art';

export const COLORS = {
  floor: 0x1f2a44,
  floorAlt: 0x223050,
  wall: 0x3b4a6b,
  wallTop: 0x4e6189,
  goal: 0xffd166,
  box: 0xe07a5f,
  boxEdge: 0xb85a43,
  boxDone: 0x81b29a,
  boxDoneEdge: 0x5e8f78,
  player: 0x7cc6fe,
  playerEdge: 0x3d8fd1,
};

/** All tiles are drawn at a fixed logical size and scaled per level. */
export const TILE_TEX = 96;

export function makeTiles(scene: Phaser.Scene): void {
  const t = TILE_TEX;
  art.fromGraphics(scene, 'floor', t, t, (g) => {
    g.fillStyle(COLORS.floor).fillRect(0, 0, t, t);
    g.lineStyle(2, COLORS.floorAlt).strokeRect(1, 1, t - 2, t - 2);
  });
  art.fromGraphics(scene, 'wall', t, t, (g) => {
    g.fillStyle(COLORS.wall).fillRoundedRect(2, 2, t - 4, t - 4, 12);
    g.fillStyle(COLORS.wallTop).fillRoundedRect(2, 2, t - 4, t - 18, 12);
  });
  art.fromGraphics(scene, 'goal', t, t, (g) => {
    g.lineStyle(5, COLORS.goal, 0.9).strokeCircle(t / 2, t / 2, t * 0.2);
    g.fillStyle(COLORS.goal, 0.35).fillCircle(t / 2, t / 2, t * 0.2);
  });
  const box = (key: string, fill: number, edge: number) =>
    art.fromGraphics(scene, key, t, t, (g) => {
      g.fillStyle(edge).fillRoundedRect(8, 12, t - 16, t - 16, 14);
      g.fillStyle(fill).fillRoundedRect(8, 6, t - 16, t - 18, 14);
      g.lineStyle(4, edge, 0.8).lineBetween(26, 24, t - 26, t - 32).lineBetween(t - 26, 24, 26, t - 32);
    });
  box('box', COLORS.box, COLORS.boxEdge);
  box('box-done', COLORS.boxDone, COLORS.boxDoneEdge);
  art.fromGraphics(scene, 'player', t, t, (g) => {
    g.fillStyle(COLORS.playerEdge).fillCircle(t / 2, t / 2 + 4, t * 0.34);
    g.fillStyle(COLORS.player).fillCircle(t / 2, t / 2, t * 0.34);
    g.fillStyle(0x0b1020).fillCircle(t / 2 - 12, t / 2 - 6, 6).fillCircle(t / 2 + 12, t / 2 - 6, 6);
    g.fillStyle(0xffffff).fillCircle(t / 2 - 10, t / 2 - 8, 2.5).fillCircle(t / 2 + 14, t / 2 - 8, 2.5);
  });
  const button = (key: string, drawIcon: (g: Phaser.GameObjects.Graphics) => void) =>
    art.fromGraphics(scene, key, 120, 120, (g) => {
      g.fillStyle(0x2b3a5c).fillRoundedRect(4, 4, 112, 112, 28);
      g.lineStyle(3, 0x4e6189).strokeRoundedRect(4, 4, 112, 112, 28);
      drawIcon(g);
    });
  button('btn-undo', (g) => {
    g.lineStyle(9, 0xffffff).beginPath().arc(64, 64, 26, Math.PI * 1.05, Math.PI * 2.45).strokePath();
    g.fillStyle(0xffffff).fillTriangle(22, 58, 46, 46, 44, 76);
  });
  button('btn-restart', (g) => {
    g.lineStyle(9, 0xffffff).beginPath().arc(60, 62, 26, Math.PI * 0.35, Math.PI * 1.85).strokePath();
    g.fillStyle(0xffffff).fillTriangle(92, 34, 96, 64, 70, 52);
  });
}
