/** Every gameplay number lives here. Matter units: velocity in px per 1/60 s step. */
export const TUNING = {
  gravity: 1,
  launch: { x: 200, y: 500, radius: 150, grabRadius: 70 },
  /** Release velocity = drag velocity (px/ms) × power, capped. */
  throwPower: 14,
  maxThrowSpeed: 32,
  minThrowSpeed: 3,
  stone: { radius: 22, density: 0.012, friction: 0.5, restitution: 0.15 },
  block: { density: 0.0018, friction: 0.7, restitution: 0.05 },
  idol: { density: 0.0012, friction: 0.5, restitution: 0.1 },
  platform: { x: 960, width: 360, top: 560, height: 40 },
  groundTop: 680,
  /** An idol counts as toppled when it tips past this angle (degrees) or drops this far below the platform top. */
  toppledAngle: 65,
  toppledBelow: 50,
  settle: { speed: 0.2, angularSpeed: 0.01, holdMs: 900, maxWaitMs: 7000, lastStoneGraceMs: 1800 },
  score: { idol: 150, stoneLeft: 200, levelClear: 300 },
  impact: { pitch: { stone: 150, crate: 260, plank: 320, pillar: 420, idol: 880 } as Record<string, number>, soundMin: 3, shakeMin: 9, maxSoundsPer100ms: 4, dustCount: 8, dustLifespan: 350 },
  feel: { returnMs: 160, throwShake: 0.002, idolBurstCount: 22, idolBurstLifespan: 600, hitStopMs: 50 },
  ambient: { cloudSpeed: 12, flagWaveMs: 900 },
} as const;
