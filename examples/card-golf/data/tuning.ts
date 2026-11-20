/** Every gameplay number lives here. */
export const TUNING = {
  columns: 7,
  cardsPerColumn: 5,
  card: { width: 88, height: 124, gapX: 8, overlapY: 44 },
  layout: { tableauTop: 200, pileY: 1010, stockX: 210, foundationX: 470 },
  timing: { dealStaggerMs: 45, dealMs: 260, playMs: 220, drawMs: 200, wiggleMs: 50, endDelayMs: 450 },
  score: { perCard: 10, streakBonus: 5, stockLeftBonus: 20, winBonus: 200 },
  feel: { pileGlowMs: 900, pileGlowMin: 0.2, pileGlowMax: 0.75, playBurstCount: 12, playBurstLifespan: 380, winBurstCount: 40, winBurstLifespan: 800, wigglePx: 6 },
  /** Ranks may wrap King ↔ Ace? (classic Golf: no) */
  wrap: false,
} as const;
