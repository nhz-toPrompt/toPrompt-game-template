/**
 * Every gameplay number lives here (speeds, gravity, timings, scoring). Scenes and entities read from TUNING.
 */
export const TUNING = {
  gravity: 1300,
  tile: 48,
  player: {
    runSpeed: 300,
    groundAccel: 2600,
    airAccel: 1700,
    jumpVelocity: 640,
    /** Velocity multiplier when jump is released early (variable jump height). */
    jumpCut: 0.45,
    maxFallSpeed: 900,
    coyoteMs: 100,
    jumpBufferMs: 130,
    invulnMs: 1300,
    knockbackX: 260,
    knockbackY: 380,
    stompBounce: 480,
    hearts: 3,
    body: { width: 28, height: 44 },
  },
  enemy: {
    speed: 70,
    body: { width: 40, height: 28 },
  },
  camera: { lerp: 0.14, deadzoneWidth: 120, deadzoneHeight: 140 },
  score: { coin: 10, stomp: 50, levelClear: 250, timeBonusPerSecondLeft: 5, parSeconds: 60 },
  feel: {
    hitStopMs: 70,
    stompHitStopMs: 45,
    shake: 0.008,
    landSquashMinFall: 260,
    landDustLifespan: 260,
    coinBurstLifespan: 380,
    stompBurstLifespan: 420,
    hurtBurstLifespan: 400,
    flagBurstLifespan: 700,
    hurtBlinkMs: 90,
    squishMs: 220,
  },
  anim: { coinFps: 8, runFrameMs: 110, slimeFrameMs: 260 },
  music: { bpm: 132, volume: 0.07 },
  /** Fall this far below the bottom of the screen = lose a heart. */
  fallMargin: 96,
} as const;
