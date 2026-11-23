/**
 * Hand-made tracks. `ground` = control points [x, y] (world px, y down; the screen is 720 tall) that the terrain
 * smooths into a curve. Ramps are wooden kickers whose low end sits on the ground at x. Plain data, no Phaser.
 */
export interface Ramp { x: number; angle: number }
export type DecorKind = 'cactus' | 'barrel';
export interface LevelDef {
  name: string;
  /** Seconds; finishing faster scores a time bonus. */
  par: number;
  ground: Array<[number, number]>;
  rocks: number[];
  ramps: Ramp[];
  checkpoints: number[];
  finish: number;
  decor: Array<[DecorKind, number]>;
}

export const START_X = 200;

export const LEVELS: LevelDef[] = [
  {
    name: 'Warm-Up Dunes',
    par: 16,
    ground: [[-400, 560], [0, 560], [520, 560], [760, 522], [980, 560], [1240, 560], [1480, 496], [1700, 476], [1920, 540], [2140, 560], [2460, 560], [2700, 526], [2940, 560], [3400, 560], [3900, 560]],
    rocks: [1120, 2300],
    ramps: [],
    checkpoints: [1300, 2400],
    finish: 3200,
    decor: [['cactus', 340], ['barrel', 860], ['cactus', 1580], ['barrel', 2060], ['cactus', 2620], ['barrel', 3060]],
  },
  {
    name: 'Kicker Canyon',
    par: 20,
    ground: [[-400, 560], [0, 560], [640, 560], [900, 560], [1060, 600], [1240, 640], [1420, 600], [1560, 560], [1900, 560], [2140, 500], [2360, 470], [2600, 540], [2800, 560], [3080, 560], [3260, 600], [3440, 620], [3620, 570], [3800, 560], [4300, 560]],
    rocks: [700, 2000],
    ramps: [{ x: 880, angle: 16 }, { x: 2940, angle: 18 }],
    checkpoints: [1700, 2800],
    finish: 3950,
    decor: [['barrel', 420], ['cactus', 1150], ['barrel', 1640], ['cactus', 2260], ['barrel', 3180], ['cactus', 3700]],
  },
  {
    name: 'Mesa Run',
    par: 24,
    ground: [[-400, 560], [0, 560], [480, 560], [700, 500], [920, 440], [1120, 470], [1320, 560], [1560, 600], [1780, 560], [2000, 520], [2240, 560], [2480, 600], [2700, 560], [3000, 560], [3240, 480], [3460, 450], [3700, 530], [3940, 580], [4180, 560], [4700, 560]],
    rocks: [560, 1700, 2600],
    ramps: [{ x: 1190, angle: 14 }, { x: 2820, angle: 17 }],
    checkpoints: [1500, 2900],
    finish: 4350,
    decor: [['cactus', 300], ['barrel', 1000], ['cactus', 1900], ['barrel', 2380], ['cactus', 3360], ['barrel', 4050]],
  },
];
