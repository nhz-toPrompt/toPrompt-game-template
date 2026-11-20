import * as Phaser from 'phaser';
import { BaseScene, type SceneData } from '@/game/core/BaseScene';
import { TILE_TEX } from '../art/tiles';
import { LEVELS } from '../data/levels';
import { TUNING } from '../data/tuning';
import { Board, type Dir } from '../entities/Board';

const DIRS: Dir[] = ['left', 'right', 'up', 'down'];

/**
 * Sokoban. Arrows/WASD or swipe to move. Undo: Z / Space / the ↶ button. Restart level: X / the ⟲ button.
 */
export class PuzzleScene extends BaseScene {
  private board!: Board;
  private tile = 0;
  private origin = { x: 0, y: 0 };
  private playerImg!: Phaser.GameObjects.Image;
  private boxImgs: Phaser.GameObjects.Image[] = [];
  private busyUntil = 0;
  private queued: Dir | 'undo' | null = null;
  private carryScore = 0;
  private boardLayer!: Phaser.GameObjects.Container;

  constructor() {
    super('Puzzle');
  }

  protected onCreate(data?: SceneData): void {
    this.carryScore = data?.score ?? 0;
    const def = LEVELS[(this.level - 1) % LEVELS.length];
    this.board = new Board(def.rows);
    this.queued = null;
    this.busyUntil = 0;

    // Fit the board inside the board area.
    const b = TUNING.board;
    const availW = this.W - b.side * 2;
    const availH = b.bottom - b.top;
    this.tile = Math.floor(Math.min(TUNING.maxTile, availW / this.board.width, availH / this.board.height));
    this.origin = {
      x: Math.round((this.W - this.tile * this.board.width) / 2),
      y: Math.round(b.top + (availH - this.tile * this.board.height) / 2),
    };
    const scale = this.tile / TILE_TEX;
    this.boardLayer = this.add.container(0, 0);

    for (let y = 0; y < this.board.height; y++) {
      for (let x = 0; x < this.board.width; x++) {
        const row = def.rows[y] ?? '';
        const c = row[x];
        if (c === undefined) continue;
        if (this.board.isWall(x, y)) this.boardLayer.add(this.add.image(this.px(x), this.py(y), 'wall').setScale(scale));
        else if (this.insideFloor(def.rows, x, y)) this.boardLayer.add(this.add.image(this.px(x), this.py(y), 'floor').setScale(scale));
        if (this.board.isGoal(x, y)) this.boardLayer.add(this.add.image(this.px(x), this.py(y), 'goal').setScale(scale));
      }
    }
    this.boxImgs = this.board.boxes.map((bx) =>
      this.add.image(this.px(bx.x), this.py(bx.y), this.board.isGoal(bx.x, bx.y) ? 'box-done' : 'box').setScale(scale).setDepth(5));
    this.playerImg = this.add.image(this.px(this.board.player.x), this.py(this.board.player.y), 'player').setScale(scale).setDepth(6);

    // Title + on-screen buttons (touch players have no keyboard).
    this.text(this.W / 2, 118, `${this.level}. ${def.name}`, { fontSize: '34px', fontStyle: 'bold' }).setOrigin(0.5);
    this.text(this.W / 2, 1110, `Par ${def.par} moves`, { fontSize: '22px', color: '#9fb0d0' }).setOrigin(0.5);
    this.button(this.W / 2 - 90, 1190, 'btn-undo', () => this.undo());
    this.button(this.W / 2 + 90, 1190, 'btn-restart', () => this.scene.restart({ level: this.level, score: this.carryScore }));

    // Board fades/scales in.
    this.boardLayer.setAlpha(0);
    this.fx.fadeIn(this.boardLayer, TUNING.moveMs * 3);

    this.stat('level', this.level);
    this.stat('moves', 0);
  }

  protected onUpdate(time: number): void {
    const c = this.controls;
    let input: Dir | 'undo' | null = null;
    for (const d of DIRS) if (c.justDown(d)) input = d;
    if (c.justDown('action1')) input = 'undo';
    if (c.justDown('action2')) { this.scene.restart({ level: this.level, score: this.carryScore }); return; }
    if (input) {
      if (time < this.busyUntil) this.queued = input; // buffer one input during the tween
      else this.act(input);
    } else if (this.queued && time >= this.busyUntil) {
      const q = this.queued;
      this.queued = null;
      this.act(q);
    }
  }

  private act(input: Dir | 'undo'): void {
    if (input === 'undo') { this.undo(); return; }
    const before = this.board.boxes.map((b) => this.board.isGoal(b.x, b.y));
    const r = this.board.move(input);
    if (!r.moved) {
      this.bump(input);
      return;
    }
    this.busyUntil = this.time.now + TUNING.moveMs;
    this.tweens.add({ targets: this.playerImg, x: this.px(this.board.player.x), y: this.py(this.board.player.y), duration: TUNING.moveMs, ease: 'Quad.easeOut' });
    this.playerImg.setFlipX(input === 'left' ? true : input === 'right' ? false : this.playerImg.flipX);
    if (r.pushed !== null) {
      const img = this.boxImgs[r.pushed];
      const bx = this.board.boxes[r.pushed];
      this.tweens.add({ targets: img, x: this.px(bx.x), y: this.py(bx.y), duration: TUNING.moveMs, ease: 'Quad.easeOut' });
      this.fx.squash(img, { x: input === 'left' || input === 'right' ? 0.88 : 1.12, y: input === 'up' || input === 'down' ? 0.88 : 1.12, ms: TUNING.moveMs });
      img.setTexture(r.boxOnGoal ? 'box-done' : 'box');
      if (r.boxOnGoal && !before[r.pushed]) {
        this.sfx.play('collect');
        this.time.delayedCall(TUNING.moveMs, () => {
          this.fx.burst(img.x, img.y, { color: 0x81b29a, count: TUNING.feel.goalBurstCount, lifespan: TUNING.feel.goalBurstLifespan });
          this.fx.pulse(img);
        });
      } else {
        this.sfx.play('click');
      }
    } else {
      this.sfx.tone({ freq: 330, type: 'triangle', duration: 0.03, volume: 0.12 });
    }
    this.stat('moves', this.board.moves);
    if (r.solved) this.time.delayedCall(TUNING.moveMs + 40, () => this.win());
  }

  private undo(): void {
    if (this.ended || !this.board.undo()) return;
    this.busyUntil = this.time.now + TUNING.moveMs;
    this.sfx.tone({ freq: 520, slideTo: 300, type: 'sine', duration: 0.07, volume: 0.15 });
    this.tweens.add({ targets: this.playerImg, x: this.px(this.board.player.x), y: this.py(this.board.player.y), duration: TUNING.moveMs, ease: 'Quad.easeOut' });
    this.board.boxes.forEach((b, i) => {
      const img = this.boxImgs[i];
      img.setTexture(this.board.isGoal(b.x, b.y) ? 'box-done' : 'box');
      this.tweens.add({ targets: img, x: this.px(b.x), y: this.py(b.y), duration: TUNING.moveMs, ease: 'Quad.easeOut' });
    });
    this.stat('moves', this.board.moves);
  }

  private bump(dir: Dir): void {
    const d = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[dir];
    const x = this.px(this.board.player.x);
    const y = this.py(this.board.player.y);
    this.busyUntil = this.time.now + TUNING.feel.bumpMs * 2;
    this.tweens.add({ targets: this.playerImg, x: x + d[0] * TUNING.feel.bumpPx, y: y + d[1] * TUNING.feel.bumpPx, duration: TUNING.feel.bumpMs, yoyo: true, ease: 'Quad.easeOut', onComplete: () => this.playerImg.setPosition(x, y) });
    this.fx.shake(TUNING.feel.blockedShake, TUNING.feel.bumpMs);
    this.sfx.tone({ freq: 110, type: 'square', duration: 0.05, volume: 0.15 });
  }

  private win(): void {
    if (this.ended) return;
    const def = LEVELS[(this.level - 1) % LEVELS.length];
    const s = TUNING.score;
    const levelScore = Math.max(s.minLevelScore, s.levelClear + (def.par * 2 - this.board.moves) * s.perMoveUnderPar);
    for (const img of this.boxImgs) this.fx.burst(img.x, img.y, { color: 0xffd166, count: TUNING.feel.winBurstCount, lifespan: TUNING.feel.winBurstLifespan });
    this.fx.flash(120, 0xffd166);
    this.levelComplete({
      level: this.level,
      score: this.carryScore + levelScore,
      stats: { Moves: this.board.moves, Par: def.par, 'Level score': levelScore },
    });
  }

  private button(x: number, y: number, key: string, onTap: () => void): void {
    const img = this.add.image(x, y, key).setInteractive({ useHandCursor: true });
    img.on('pointerdown', () => {
      if (this.ended) return;
      this.fx.squash(img, { x: 0.9, y: 0.9, ms: TUNING.moveMs });
      onTap();
    });
  }

  /** Floor only inside the walls: flood from the player. */
  private insideFloor(rows: string[], x: number, y: number): boolean {
    if (!this.floorCache) {
      this.floorCache = new Set<string>();
      const stack = [{ ...this.board.player }];
      while (stack.length) {
        const p = stack.pop()!;
        const k = `${p.x},${p.y}`;
        if (this.floorCache.has(k) || this.board.isWall(p.x, p.y) || p.y < 0 || p.y >= rows.length || p.x < 0 || p.x >= this.board.width) continue;
        this.floorCache.add(k);
        stack.push({ x: p.x + 1, y: p.y }, { x: p.x - 1, y: p.y }, { x: p.x, y: p.y + 1 }, { x: p.x, y: p.y - 1 });
      }
    }
    return this.floorCache.has(`${x},${y}`);
  }
  private floorCache: Set<string> | null = null;

  protected onShutdown(): void {
    this.floorCache = null;
  }

  private px(x: number): number { return this.origin.x + x * this.tile + this.tile / 2; }
  private py(y: number): number { return this.origin.y + y * this.tile + this.tile / 2; }
}
