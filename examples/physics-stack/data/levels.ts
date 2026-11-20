/** Tower layouts (x relative to the platform centre, y = bottom of the piece above the platform top). */
export type PieceKind = 'crate' | 'plank' | 'pillar' | 'idol';
export interface Piece { kind: PieceKind; x: number; y: number }
export interface LevelDef { name: string; stones: number; pieces: Piece[] }

export const PIECE_SIZE: Record<PieceKind, { w: number; h: number }> = {
  crate: { w: 56, h: 56 },
  plank: { w: 200, h: 20 },
  pillar: { w: 24, h: 96 },
  idol: { w: 34, h: 46 },
};

export const LEVELS: LevelDef[] = [
  {
    name: 'Crate pile',
    stones: 4,
    pieces: [
      { kind: 'crate', x: -60, y: 0 }, { kind: 'crate', x: 0, y: 0 }, { kind: 'crate', x: 60, y: 0 },
      { kind: 'crate', x: -30, y: 56 }, { kind: 'crate', x: 30, y: 56 },
      { kind: 'idol', x: 0, y: 112 },
    ],
  },
  {
    name: 'Two shrines',
    stones: 4,
    pieces: [
      { kind: 'pillar', x: -110, y: 0 }, { kind: 'pillar', x: -30, y: 0 },
      { kind: 'plank', x: -70, y: 96 },
      { kind: 'idol', x: -70, y: 116 },
      { kind: 'crate', x: 80, y: 0 }, { kind: 'crate', x: 140, y: 0 }, { kind: 'crate', x: 110, y: 56 },
      { kind: 'idol', x: 110, y: 112 },
    ],
  },
  {
    name: 'The tall temple',
    stones: 5,
    pieces: [
      { kind: 'pillar', x: -80, y: 0 }, { kind: 'pillar', x: 0, y: 0 }, { kind: 'pillar', x: 80, y: 0 },
      { kind: 'plank', x: -40, y: 96 }, { kind: 'plank', x: 60, y: 96 },
      { kind: 'idol', x: -40, y: 116 },
      { kind: 'pillar', x: -10, y: 116 }, { kind: 'pillar', x: 90, y: 116 },
      { kind: 'plank', x: 40, y: 212 },
      { kind: 'crate', x: 40, y: 232 },
      { kind: 'idol', x: 40, y: 288 },
    ],
  },
];
