import * as Phaser from 'phaser';
import { BaseScene, type SceneData } from '@/game/core/BaseScene';
import { LEVELS, SOLID } from '../data/levels';
import { TUNING } from '../data/tuning';
import { Player } from '../entities/Player';
import { Slime } from '../entities/Slime';

const T = TUNING.tile;
const MELODY = [523, 659, 784, 659, 587, 698, 880, 698, 523, 659, 784, 1047, 988, 784, 659, 587].map((f, i) => ({ freq: i % 4 === 3 ? null : f, beats: 0.5 }));

export class GameScene extends BaseScene {
  private grid: string[] = [];
  private player!: Player;
  private slimes: Slime[] = [];
  private spawn = { x: 0, y: 0 };
  private score = 0;
  private coins = 0;
  private coinsTotal = 0;
  private hearts: number = TUNING.player.hearts;
  private elapsedMs = 0;
  private stopMusic: (() => void) | null = null;
  private worldWidth = 0;

  constructor() {
    super('Game');
  }

  protected onCreate(data?: SceneData): void {
    this.grid = LEVELS[(this.level - 1) % LEVELS.length];
    this.score = data?.score ?? 0;
    this.coins = 0;
    this.hearts = TUNING.player.hearts;
    this.elapsedMs = 0;
    this.slimes = [];
    this.worldWidth = this.grid[0].length * T;

    // Background, back to front: fixed sky with the sun, far mountains, hills with trees, clouds (parallax).
    this.add.image(0, 0, 'sky').setOrigin(0).setScrollFactor(0).setDepth(-10);
    for (let x = 0; x < this.worldWidth * 0.15 + this.W; x += 1280) {
      this.add.image(x, this.H - 20, 'mountains').setOrigin(0, 1).setScrollFactor(0.15).setDepth(-9.5);
    }
    for (let x = 0; x < this.worldWidth * 0.3 + this.W; x += 1280) {
      this.add.image(x, this.H, 'hills').setOrigin(0, 1).setScrollFactor(0.3).setDepth(-9);
    }
    for (let i = 0; i < 8; i++) {
      this.add.image(this.rng.float(0, this.worldWidth * 0.5 + this.W), this.rng.float(40, 260), 'cloud')
        .setScrollFactor(0.5).setDepth(-8).setAlpha(this.rng.float(0.7, 1));
    }

    // World.
    const solids = this.physics.add.staticGroup();
    const coins = this.physics.add.staticGroup();
    const spikes = this.physics.add.staticGroup();
    let flag: Phaser.Types.Physics.Arcade.ImageWithStaticBody | null = null;

    const runs: Array<{ r: number; c0: number; c1: number }> = [];
    this.grid.forEach((row, r) => {
      let runStart = -1;
      for (let c = 0; c <= row.length; c++) {
        const ch = row[c];
        const solid = ch !== undefined && SOLID.has(ch);
        if (solid) {
          const above = r > 0 ? this.grid[r - 1][c] : '.';
          const key = ch === 'B' ? 'tile-brick' : SOLID.has(above) ? 'tile-dirt' : 'tile-grass';
          this.add.image(c * T, r * T, key).setOrigin(0);
          if (runStart < 0) runStart = c;
        }
        if (!solid && runStart >= 0) {
          runs.push({ r, c0: runStart, c1: c });
          runStart = -1;
        }
        const x = c * T + T / 2;
        const y = r * T + T;
        if (ch === 'P') this.spawn = { x, y };
        else if (ch === 'C') {
          const coin = coins.create(x, y - T / 2, 'coin') as Phaser.Physics.Arcade.Sprite;
          coin.play({ key: 'coin-spin', startFrame: (c + r) % 4 });
          (coin.body as Phaser.Physics.Arcade.StaticBody).setCircle(14, coin.width / 2 - 14, coin.height / 2 - 14);
        } else if (ch === '^') {
          const s = spikes.create(x, y, 'spikes') as Phaser.Physics.Arcade.Image;
          s.setOrigin(0.5, 1).refreshBody();
          (s.body as Phaser.Physics.Arcade.StaticBody).setSize(T - 12, T / 2 - 8).setOffset(6, 8);
        } else if (ch === 'E') {
          this.slimes.push(new Slime(this, x, y, (px, py) => this.isSolidAt(px, py)));
        } else if (ch === 'F') {
          flag = this.physics.add.staticImage(x, y, 'flag').setOrigin(0.2, 1).refreshBody();
        }
      }
    });
    // One static body per rectangle: horizontal runs of solid tiles, merged downwards when the run below has the
    // same span. Stacked rows as separate bodies leave seams a wall-hugging player snags on.
    const used = new Set<number>();
    runs.forEach((run, i) => {
      if (used.has(i)) return;
      let bottom = run.r;
      for (let j = i + 1; j < runs.length; j++) {
        const next = runs[j];
        if (next.r === bottom + 1 && next.c0 === run.c0 && next.c1 === run.c1 && !used.has(j)) { used.add(j); bottom = next.r; }
      }
      solids.add(this.add.zone(run.c0 * T, run.r * T, (run.c1 - run.c0) * T, (bottom - run.r + 1) * T).setOrigin(0));
    });
    this.coinsTotal = coins.countActive();

    this.player = new Player(this, this.spawn.x, this.spawn.y);

    // Physics: open bottom so falling into a pit is possible.
    this.physics.world.setBounds(0, 0, this.worldWidth, this.H + 400, true, true, true, false);
    this.physics.add.collider(this.player.sprite, solids);
    this.slimes.forEach((s) => this.physics.add.collider(s.sprite, solids));
    this.physics.add.overlap(this.player.sprite, coins, (_p, coin) => this.collect(coin as Phaser.Physics.Arcade.Sprite));
    this.physics.add.overlap(this.player.sprite, spikes, (_p, spike) => this.damage((spike as Phaser.GameObjects.Image).x));
    this.slimes.forEach((s) => this.physics.add.overlap(this.player.sprite, s.sprite, () => this.touchSlime(s)));
    if (flag) this.physics.add.overlap(this.player.sprite, flag, () => this.reachFlag());

    // Camera follows the player inside the level.
    const cam = this.cameras.main;
    cam.setBounds(0, 0, this.worldWidth, this.H);
    cam.startFollow(this.player.sprite, false, TUNING.camera.lerp, TUNING.camera.lerp);
    cam.setDeadzone(TUNING.camera.deadzoneWidth, TUNING.camera.deadzoneHeight);

    this.stat('score', this.score);
    this.stat('coins', `${this.coins}/${this.coinsTotal}`);
    this.stat('hearts', this.hearts);
    this.stopMusic = this.sfx.sequence(MELODY, { bpm: TUNING.music.bpm, type: 'triangle', volume: TUNING.music.volume, loop: true });
  }

  protected onUpdate(time: number, dt: number): void {
    this.elapsedMs += dt;
    this.player.update(time, dt);
    for (const s of this.slimes) s.update(dt);
    if (this.player.sprite.y > this.H + TUNING.fallMargin) this.fellInPit();
  }

  protected onShutdown(): void {
    this.stopMusic?.();
    this.stopMusic = null;
  }

  private isSolidAt(x: number, y: number): boolean {
    const row = this.grid[Math.floor(y / T)];
    return !!row && SOLID.has(row[Math.floor(x / T)]);
  }

  private collect(coin: Phaser.Physics.Arcade.Sprite): void {
    if (!coin.active) return;
    coin.disableBody(true, true);
    this.coins++;
    this.score += TUNING.score.coin;
    this.sfx.play('collect');
    this.fx.burst(coin.x, coin.y, { color: 0xffd166, count: 10, speed: [60, 200], lifespan: TUNING.feel.coinBurstLifespan, size: 6 });
    this.fx.popText(coin.x, coin.y - 16, `+${TUNING.score.coin}`, { color: '#ffe08a', size: 22 });
    this.stat('score', this.score);
    this.stat('coins', `${this.coins}/${this.coinsTotal}`);
  }

  private touchSlime(s: Slime): void {
    if (!s.alive) return;
    const pb = this.player.body;
    const sb = s.sprite.body as Phaser.Physics.Arcade.Body;
    if (pb.velocity.y > 0 && pb.bottom <= sb.top + 18) {
      s.squish();
      this.player.bounce();
      this.score += TUNING.score.stomp;
      this.sfx.play('hit');
      this.fx.hitStop(TUNING.feel.stompHitStopMs);
      this.fx.shake(TUNING.feel.shake * 0.6, 100);
      this.fx.burst(s.sprite.x, s.sprite.y - 12, { color: 0x5cd65c, count: 14, speed: [80, 240], lifespan: TUNING.feel.stompBurstLifespan, size: 7 });
      this.fx.popText(s.sprite.x, s.sprite.y - 40, `+${TUNING.score.stomp}`, { color: '#b2f2bb', size: 26 });
      this.stat('score', this.score);
      return;
    }
    this.damage(s.sprite.x);
  }

  private damage(fromX: number): void {
    if (this.player.invulnerable || this.ended) return;
    this.hearts--;
    this.stat('hearts', this.hearts);
    this.sfx.play('hit');
    this.fx.hitStop(TUNING.feel.hitStopMs);
    this.fx.shake(TUNING.feel.shake, 160);
    this.fx.flash(90, 0xff4d6d);
    this.fx.burst(this.player.sprite.x, this.player.sprite.y - 24, { color: 0xe94560, count: 12, lifespan: TUNING.feel.hurtBurstLifespan });
    if (this.hearts <= 0) {
      this.finish(false);
      return;
    }
    this.player.hurt(fromX);
  }

  private fellInPit(): void {
    if (this.ended) return;
    this.player.respawn(this.spawn.x, this.spawn.y);
    this.cameras.main.centerOn(this.spawn.x, this.H / 2);
    this.damage(this.spawn.x - 1);
  }

  private reachFlag(): void {
    if (this.ended) return;
    const secondsLeft = Math.max(0, TUNING.score.parSeconds - Math.floor(this.elapsedMs / 1000));
    this.score += TUNING.score.levelClear + secondsLeft * TUNING.score.timeBonusPerSecondLeft;
    this.stat('score', this.score);
    this.fx.burst(this.player.sprite.x, this.player.sprite.y - 40, { color: 0xffd166, count: 30, speed: [120, 360], lifespan: TUNING.feel.flagBurstLifespan, size: 8 });
    this.stopMusic?.();
    this.levelComplete({
      level: this.level,
      score: this.score,
      stats: { Coins: `${this.coins}/${this.coinsTotal}`, Time: `${Math.round(this.elapsedMs / 1000)}s`, Lives: this.hearts },
    });
  }

  private finish(won: boolean): void {
    this.stopMusic?.();
    this.gameOver({ score: this.score, won, stats: { Level: this.level, Coins: `${this.coins}/${this.coinsTotal}`, Time: `${Math.round(this.elapsedMs / 1000)}s` } });
  }
}
