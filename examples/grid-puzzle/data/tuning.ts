/** Every gameplay number lives here. */
export const TUNING = {
  /** Tween time for a step or a push (ms). */
  moveMs: 90,
  /** Max tile size in logical px; levels are scaled down to fit the board area. */
  maxTile: 84,
  board: { top: 170, bottom: 1060, side: 36 },
  score: { levelClear: 300, perMoveUnderPar: 15, minLevelScore: 50 },
  feel: { bumpPx: 10, bumpMs: 60, blockedShake: 0.003, goalBurstCount: 14, winBurstCount: 26, goalBurstLifespan: 420, winBurstLifespan: 650 },
  /** One queued move while a tween is running (input never feels dropped). */
  inputBuffer: 1,
} as const;
