import * as Phaser from 'phaser';
import { BaseScene } from '@/game/core/BaseScene';
import { RANK_LABEL, cardKey } from '../art/cards';
import { TUNING } from '../data/tuning';
import { isAdjacent, shuffledDeck, type Card } from '../entities/Deck';

interface Slot { card: Card; img: Phaser.GameObjects.Image }

/** Golf solitaire: clear the 7 columns by playing cards one rank above or below the foundation. */
export class GolfScene extends BaseScene {
  private columns: Slot[][] = [];
  private stock: Slot[] = [];
  private foundation: Slot[] = [];
  private stockText!: Phaser.GameObjects.Text;
  private stockHit!: Phaser.GameObjects.Image;
  private busy = true;
  private depth = 100;
  private score = 0;
  private streak = 0;
  private bestStreak = 0;
  private played = 0;

  constructor() {
    super('Golf');
  }

  protected onCreate(): void {
    const C = TUNING.card;
    const L = TUNING.layout;
    this.columns = [];
    this.stock = [];
    this.foundation = [];
    this.busy = true;
    this.depth = 100;
    this.score = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.played = 0;

    this.add.image(0, 0, 'felt').setOrigin(0);
    for (let i = 0; i < TUNING.columns; i++) this.add.image(this.colX(i), this.cardY(0), 'card-slot');
    this.add.image(L.stockX, L.pileY, 'card-slot');
    this.add.image(L.foundationX, L.pileY, 'card-slot');
    // Breathing highlight on the play pile: draws the eye to where cards go.
    const glow = this.add.image(L.foundationX, L.pileY, 'pile-glow').setDepth(50).setAlpha(TUNING.feel.pileGlowMin);
    this.tweens.add({ targets: glow, alpha: TUNING.feel.pileGlowMax, duration: TUNING.feel.pileGlowMs, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    this.text(L.stockX, L.pileY + C.height / 2 + 26, 'Stock', { fontSize: '20px', color: '#cfe8da' }).setOrigin(0.5);
    this.stockText = this.text(L.stockX, L.pileY + C.height / 2 + 52, '', { fontSize: '24px', fontStyle: 'bold' }).setOrigin(0.5);
    this.text(L.foundationX, L.pileY + C.height / 2 + 26, 'Play ±1 here', { fontSize: '20px', color: '#cfe8da' }).setOrigin(0.5);

    // Deal from a seeded deck (Daily mode = same deal for everyone today).
    const deck = shuffledDeck(this.rng);
    let n = 0;
    for (let row = 0; row < TUNING.cardsPerColumn; row++) {
      for (let col = 0; col < TUNING.columns; col++) {
        const card = deck.pop()!;
        const img = this.add.image(L.stockX, L.pileY, 'card-back').setDepth(this.depth++);
        const slot: Slot = { card, img };
        (this.columns[col] ??= []).push(slot);
        img.setInteractive({ useHandCursor: true }).on('pointerdown', () => this.tapTableau(col, slot));
        this.tweens.add({
          targets: img, x: this.colX(col), y: this.cardY(row), duration: TUNING.timing.dealMs, delay: n * TUNING.timing.dealStaggerMs, ease: 'Cubic.easeOut',
          onStart: () => this.sfx.tone({ freq: 900 + row * 60, type: 'triangle', duration: 0.02, volume: 0.08 }),
          onComplete: () => this.flip(img, cardKey(card.suit, card.rank)),
        });
        n++;
      }
    }
    for (const card of deck) {
      const img = this.add.image(L.stockX, L.pileY, 'card-back').setDepth(this.depth++);
      this.stock.push({ card, img });
    }
    // One big hit area over the stock (top card changes as you draw).
    this.stockHit = this.add.image(L.stockX, L.pileY, 'card-slot').setAlpha(0.001).setDepth(10_000).setInteractive({ useHandCursor: true });
    this.stockHit.on('pointerdown', () => this.drawStock());

    this.time.delayedCall(n * TUNING.timing.dealStaggerMs + TUNING.timing.dealMs, () => {
      this.drawStock(true);
      this.busy = false;
    });
    this.updateHud();
  }

  // ── layout ──
  private colX(i: number): number {
    const C = TUNING.card;
    const total = TUNING.columns * C.width + (TUNING.columns - 1) * C.gapX;
    return (this.W - total) / 2 + i * (C.width + C.gapX) + C.width / 2;
  }
  private cardY(row: number): number {
    return TUNING.layout.tableauTop + row * TUNING.card.overlapY + TUNING.card.height / 2;
  }

  private get top(): Card | undefined {
    return this.foundation[this.foundation.length - 1]?.card;
  }
  private tableauLeft(): number {
    return this.columns.reduce((a, c) => a + c.length, 0);
  }

  // ── actions ──
  private tapTableau(col: number, slot: Slot): void {
    if (this.busy || this.ended) return;
    const column = this.columns[col];
    if (column[column.length - 1] !== slot) { this.wiggle(slot.img); return; }
    const top = this.top;
    if (!top || !isAdjacent(top.rank, slot.card.rank, TUNING.wrap)) {
      this.wiggle(slot.img);
      this.sfx.tone({ freq: 160, type: 'square', duration: 0.05, volume: 0.12 });
      return;
    }
    column.pop();
    slot.img.disableInteractive();
    this.moveToFoundation(slot);
    this.played++;
    this.streak++;
    this.bestStreak = Math.max(this.bestStreak, this.streak);
    const gained = TUNING.score.perCard + (this.streak - 1) * TUNING.score.streakBonus;
    this.score += gained;
    this.sfx.tone({ freq: 440 * Math.pow(2, Math.min(this.streak, 14) / 12), type: 'triangle', duration: 0.08, volume: 0.25 });
    this.fx.popText(TUNING.layout.foundationX, TUNING.layout.pileY - TUNING.card.height / 2 - 20, `+${gained}`, { color: '#ffe08a', size: 28 });
    this.time.delayedCall(TUNING.timing.playMs, () => {
      this.fx.burst(TUNING.layout.foundationX, TUNING.layout.pileY, { color: 0xffd166, count: TUNING.feel.playBurstCount, lifespan: TUNING.feel.playBurstLifespan });
      this.fx.squash(slot.img, { x: 1.08, y: 0.94, ms: TUNING.timing.wiggleMs * 2 });
    });
    this.updateHud();
    this.checkEnd();
  }

  private drawStock(initial = false): void {
    if ((this.busy && !initial) || this.ended) return;
    const slot = this.stock.pop();
    if (!slot) { this.wiggle(this.stockHit); return; }
    if (!initial) {
      this.streak = 0;
      this.sfx.play('click');
    }
    slot.img.setDepth(this.depth++);
    this.moveToFoundation(slot, true);
    this.updateHud();
    if (!initial) this.checkEnd();
  }

  private moveToFoundation(slot: Slot, flip = false): void {
    this.foundation.push(slot);
    slot.img.setDepth(this.depth++);
    this.tweens.add({
      targets: slot.img, x: TUNING.layout.foundationX, y: TUNING.layout.pileY, duration: flip ? TUNING.timing.drawMs : TUNING.timing.playMs, ease: 'Cubic.easeOut',
    });
    if (flip) this.flip(slot.img, cardKey(slot.card.suit, slot.card.rank));
  }

  /** Fake 3D flip: squash to 0 width, swap texture, expand. */
  private flip(img: Phaser.GameObjects.Image, key: string): void {
    this.tweens.add({
      targets: img, scaleX: 0, duration: TUNING.timing.wiggleMs * 1.5, ease: 'Quad.easeIn',
      onComplete: () => {
        img.setTexture(key);
        this.tweens.add({ targets: img, scaleX: 1, duration: TUNING.timing.wiggleMs * 1.5, ease: 'Quad.easeOut' });
      },
    });
  }

  private wiggle(img: Phaser.GameObjects.Image): void {
    const x = img.x;
    this.tweens.killTweensOf(img);
    this.tweens.add({
      targets: img, x: x + TUNING.feel.wigglePx, duration: TUNING.timing.wiggleMs / 2, yoyo: true, repeat: 2, ease: 'Sine.easeInOut',
      onComplete: () => img.setX(x),
    });
  }

  private updateHud(): void {
    this.stat('cards', this.tableauLeft());
    this.stat('streak', this.streak);
    this.stockText.setText(String(this.stock.length));
  }

  private hasMove(): boolean {
    const top = this.top;
    return !!top && this.columns.some((c) => c.length > 0 && isAdjacent(top.rank, c[c.length - 1].card.rank, TUNING.wrap));
  }

  private checkEnd(): void {
    const S = TUNING.score;
    if (this.tableauLeft() === 0) {
      this.busy = true;
      this.score += S.winBonus + this.stock.length * S.stockLeftBonus;
      this.fx.burst(this.W / 2, this.H / 2, { color: 0xffd166, count: TUNING.feel.winBurstCount, speed: [150, 420], lifespan: TUNING.feel.winBurstLifespan, size: 9 });
      this.fx.flash(140, 0xffd166);
      this.time.delayedCall(TUNING.timing.endDelayMs, () => this.finish(true));
    } else if (this.stock.length === 0 && !this.hasMove()) {
      this.busy = true;
      this.time.delayedCall(TUNING.timing.endDelayMs, () => this.finish(false));
    }
  }

  private finish(won: boolean): void {
    const top = this.top;
    this.gameOver({
      score: this.score,
      won,
      stats: { 'Cards cleared': this.played, 'Cards left': this.tableauLeft(), 'Best streak': this.bestStreak, 'Last card': top ? RANK_LABEL[top.rank] : '-' },
    });
  }
}
