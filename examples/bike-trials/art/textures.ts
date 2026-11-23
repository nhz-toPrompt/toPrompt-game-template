/** Every texture of the game; call makeTextures from Boot onPreload. `view` is the logical screen size. */
import type * as Phaser from 'phaser';
import * as art from '@/game/core/art';
import { BIKE_FRAME, WHEEL_FRAME, drawBike, drawWheel } from './bike';
import {
  drawBarrel, drawCactus, drawCheckpoint, drawCloud, drawDunesFar, drawDunesNear, drawFinish, drawMesas, drawPlank, drawPost,
  drawRock, drawShadow, drawSky,
} from './world';

export const PLANK = { w: 180, h: 18 } as const;

export function makeTextures(scene: Phaser.Scene, view: { w: number; h: number }): void {
  art.spritesheetFromCanvas(scene, 'bike', BIKE_FRAME.w, BIKE_FRAME.h, 3, drawBike);
  art.fromCanvas(scene, 'wheel', WHEEL_FRAME, WHEEL_FRAME, drawWheel);
  art.fromCanvas(scene, 'shadow', 130, 22, (ctx) => drawShadow(ctx, 130, 22));
  art.fromCanvas(scene, 'sky', view.w, view.h, (ctx) => drawSky(ctx, view.w, view.h));
  art.fromCanvas(scene, 'mesas', 1280, 340, (ctx) => drawMesas(ctx, 1280, 340));
  art.fromCanvas(scene, 'dunes-far', 1280, 240, (ctx) => drawDunesFar(ctx, 1280, 240));
  art.fromCanvas(scene, 'dunes-near', 1280, 260, (ctx) => drawDunesNear(ctx, 1280, 260));
  art.fromCanvas(scene, 'cloud', 200, 70, drawCloud);
  art.fromCanvas(scene, 'rock', 64, 44, drawRock);
  art.fromCanvas(scene, 'plank', PLANK.w, PLANK.h, (ctx) => drawPlank(ctx, PLANK.w, PLANK.h));
  art.fromCanvas(scene, 'post', 14, 100, (ctx) => drawPost(ctx, 14, 100));
  art.fromCanvas(scene, 'barrel', 44, 56, drawBarrel);
  art.fromCanvas(scene, 'cactus', 60, 100, drawCactus);
  art.fromCanvas(scene, 'flag', 40, 110, (ctx) => drawCheckpoint(ctx, false));
  art.fromCanvas(scene, 'flag-lit', 40, 110, (ctx) => drawCheckpoint(ctx, true));
  art.fromCanvas(scene, 'finish', 150, 170, drawFinish);
}
