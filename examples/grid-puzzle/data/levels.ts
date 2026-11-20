/**
 * Sokoban levels.  #  wall   ' ' floor   .  goal   $  box   *  box on goal   @  player   +  player on goal
 * `par` = minimum number of moves (verified with a BFS solver).
 */
export interface LevelDef { name: string; par: number; rows: string[] }

export const LEVELS: LevelDef[] = [
  {
    name: 'First push',
    par: 2,
    rows: [
      '#######',
      '#     #',
      '# @$ .#',
      '#     #',
      '#######',
    ],
  },
  {
    name: 'Two of a kind',
    par: 5,
    rows: [
      '########',
      '#  .   #',
      '#  $   #',
      '# @ $ .#',
      '#      #',
      '########',
    ],
  },
  {
    name: 'Crossroads',
    par: 27,
    rows: [
      '#########',
      '#   #   #',
      '# $ . $ #',
      '#  @#   #',
      '## ##$ ##',
      '#   . . #',
      '#       #',
      '#########',
    ],
  },
];
