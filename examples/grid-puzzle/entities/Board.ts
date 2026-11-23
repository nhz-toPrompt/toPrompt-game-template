/** Pure Sokoban rules (no Phaser): parse, move, push, undo, solved. */
export interface Pos { x: number; y: number }
export type Dir = 'left' | 'right' | 'up' | 'down';
export const DELTA: Record<Dir, Pos> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 } };

export interface MoveResult {
  moved: boolean;
  /** Index of the pushed box, if any. */
  pushed: number | null;
  /** Did the pushed box land on a goal (or leave one)? */
  boxOnGoal: boolean;
  solved: boolean;
}

interface Snapshot { player: Pos; boxes: Pos[] }

export class Board {
  readonly width: number;
  readonly height: number;
  readonly walls = new Set<string>();
  readonly goals: Pos[] = [];
  player: Pos = { x: 0, y: 0 };
  boxes: Pos[] = [];
  moves = 0;
  private history: Snapshot[] = [];

  constructor(rows: string[]) {
    this.height = rows.length;
    this.width = Math.max(...rows.map((r) => r.length));
    rows.forEach((row, y) => {
      [...row].forEach((c, x) => {
        if (c === '#') this.walls.add(`${x},${y}`);
        if (c === '.' || c === '*' || c === '+') this.goals.push({ x, y });
        if (c === '$' || c === '*') this.boxes.push({ x, y });
        if (c === '@' || c === '+') this.player = { x, y };
      });
    });
  }

  isWall(x: number, y: number): boolean { return this.walls.has(`${x},${y}`); }
  isGoal(x: number, y: number): boolean { return this.goals.some((g) => g.x === x && g.y === y); }
  boxAt(x: number, y: number): number { return this.boxes.findIndex((b) => b.x === x && b.y === y); }
  get solved(): boolean { return this.boxes.every((b) => this.isGoal(b.x, b.y)); }
  get canUndo(): boolean { return this.history.length > 0; }

  /** Copy of the current position (no undo history) — the solver in data/solutions.ts explores copies. */
  clone(): Board {
    const b = Object.create(Board.prototype) as Board;
    Object.assign(b, { width: this.width, height: this.height, walls: this.walls, goals: this.goals, moves: this.moves, history: [] });
    b.player = { ...this.player };
    b.boxes = this.boxes.map((x) => ({ ...x }));
    return b;
  }

  /** Equal for equal positions (player + boxes; box order does not matter). */
  key(): string {
    return `${this.player.x},${this.player.y}|${this.boxes.map((x) => `${x.x},${x.y}`).sort().join(';')}`;
  }

  move(dir: Dir): MoveResult {
    const d = DELTA[dir];
    const nx = this.player.x + d.x;
    const ny = this.player.y + d.y;
    const none: MoveResult = { moved: false, pushed: null, boxOnGoal: false, solved: this.solved };
    if (this.isWall(nx, ny)) return none;
    const bi = this.boxAt(nx, ny);
    if (bi >= 0) {
      const tx = nx + d.x;
      const ty = ny + d.y;
      if (this.isWall(tx, ty) || this.boxAt(tx, ty) >= 0) return none;
      this.snapshot();
      this.boxes[bi] = { x: tx, y: ty };
      this.player = { x: nx, y: ny };
      this.moves++;
      return { moved: true, pushed: bi, boxOnGoal: this.isGoal(tx, ty), solved: this.solved };
    }
    this.snapshot();
    this.player = { x: nx, y: ny };
    this.moves++;
    return { moved: true, pushed: null, boxOnGoal: false, solved: this.solved };
  }

  undo(): boolean {
    const s = this.history.pop();
    if (!s) return false;
    this.player = s.player;
    this.boxes = s.boxes;
    this.moves = Math.max(0, this.moves - 1);
    return true;
  }

  private snapshot() {
    this.history.push({ player: { ...this.player }, boxes: this.boxes.map((b) => ({ ...b })) });
  }
}
