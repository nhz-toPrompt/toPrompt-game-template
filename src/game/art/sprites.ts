/** Pixel-art sprites and palettes (one char = one pixel, '.' = transparent). */
export const PALETTE: Record<string, string> = {
  k: '#1b1b2f', // outline
  r: '#e94560', // cap / shirt
  s: '#ffcc99', // skin
  b: '#3a6ea5', // pants
  w: '#ffffff',
  g: '#5cd65c', // slime
  d: '#2f9e44', // slime shade
  y: '#ffd166', // coin
  o: '#f08c00', // coin shade
};

const HEAD = [
  '...kkkk...',
  '..krrrrk..',
  '.krrrrrrkk',
  '.kssssssk.',
  '.kskssksk.',
  '.kssssssk.',
  '..kkkkkk..',
  '.ksrrrrsk.',
  '.ksrrrrsk.',
  '..kbbbbk..',
];

export const PLAYER_FRAMES: string[][] = [
  // 0 idle
  [...HEAD, '..kb..bk..', '..kb..bk..', '..kk..kk..'],
  // 1 run A
  [...HEAD, '.kb...bk..', 'kb.....bk.', 'kk.....kk.'],
  // 2 run B
  [...HEAD, '...kbbk...', '...kbbk...', '...kkkk...'],
  // 3 jump
  [...HEAD, '.kbk..kbk.', '.kk....kk.', '..........'],
];

export const SLIME_FRAMES: string[][] = [
  [
    '....kkkk....',
    '..kkggggkk..',
    '.kggggggggk.',
    '.kgwkggwkgk.',
    'kggggggggggk',
    'kgggddddgggk',
    'kddddddddddk',
    '.kkkkkkkkkk.',
  ],
  [
    '............',
    '....kkkk....',
    '.kkkggggkkk.',
    'kggwkggwkggk',
    'kggggggggggk',
    'kgggddddgggk',
    'kddddddddddk',
    '.kkkkkkkkkk.',
  ],
];

export const COIN_FRAMES: string[][] = [
  ['..kkkk..', '.kyyyyk.', 'kyywyyok', 'kywyyyok', 'kyyyyyok', 'kyyyyyok', '.kooook.', '..kkkk..'],
  ['...kk...', '..kyyk..', '..kwyk..', '..kyok..', '..kyok..', '..kyok..', '..kook..', '...kk...'],
  ['...kk...', '...kk...', '...kk...', '...kk...', '...kk...', '...kk...', '...kk...', '...kk...'],
  ['...kk...', '..kyyk..', '..kwyk..', '..kyok..', '..kyok..', '..kyok..', '..kook..', '...kk...'],
];

/** 12×12 ground tile with a grass top (deterministic speckles). */
export function groundTile(grassTop: boolean): string[] {
  const rows: string[] = [];
  for (let y = 0; y < 12; y++) {
    let row = '';
    for (let x = 0; x < 12; x++) {
      if (grassTop && y < 3) row += y === 2 && (x * 7) % 5 === 0 ? 'D' : 'G';
      else row += (x * 13 + y * 7) % 11 === 0 ? 'M' : 'N';
    }
    rows.push(row);
  }
  return rows;
}

export const TILE_PALETTE: Record<string, string> = {
  G: '#4caf50', D: '#2e7d32', N: '#8d5524', M: '#6d3f19',
  R: '#c0392b', L: '#e0675a', S: '#7b2418',
};

export const BRICK_TILE: string[] = [
  'LLLLLLLLLLLS',
  'RRRRRSRRRRRS',
  'RRRRRSRRRRRS',
  'SSSSSSSSSSSS',
  'LLSLLLLLLSLL',
  'RRSRRRRRRSRR',
  'RRSRRRRRRSRR',
  'SSSSSSSSSSSS',
  'LLLLLLSLLLLL',
  'RRRRRRSRRRRR',
  'RRRRRRSRRRRR',
  'SSSSSSSSSSSS',
];
