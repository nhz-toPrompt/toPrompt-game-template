/**
 * Every gameplay number lives here. Matter units: velocities are px (or radians) per 1/60 s step, gravity 1 = normal.
 */
export const TUNING = {
  gravity: 1,
  terrain: { step: 20, thickness: 60, friction: 1, bottom: 1500 },
  bike: {
    chassis: { w: 96, h: 22, density: 0.0016, friction: 0.2 },
    wheel: { r: 22, density: 0.0024, friction: 1, frictionStatic: 4, restitution: 0 },
    /** Axle mounts relative to the chassis centre. */
    axleX: 40,
    axleY: 26,
    suspension: { stiffness: 0.35, damping: 0.18 },
    drive: { accel: 0.016, maxAngVel: 0.4, brake: 0.86 },
    lean: { air: 0.006, ground: 0.009, max: 0.12 },
    /** Helmet centre relative to the chassis centre (unrotated); touching the ground = crash. */
    head: { x: 11, y: -42, r: 11 },
    /** Spawn height above the ground. */
    spawnLift: 64,
    leanFrameMs: 90,
  },
  rock: { radius: 20, sink: 10 },
  ramp: { thickness: 14, postEvery: 60 },
  camera: { lerpX: 0.12, lerpY: 0.08, offsetX: -230, offsetY: 70 },
  hearts: 3,
  crash: { pauseMs: 1100, fallBelow: 1100 },
  score: { levelClear: 500, perSecondUnderPar: 20, flip: 250 },
  flip: { minDegrees: 320 },
  feel: {
    crashShake: 0.012,
    crashHitStopMs: 90,
    landShakeMin: 6,
    dustLifespan: 420,
    exhaustEveryMs: 110,
    exhaustLifespan: 380,
    flipBurstLifespan: 650,
    titleMs: 1800,
    titleFadeMs: 600,
  },
  engine: { everyMs: 85, baseFreq: 52, perSpeed: 7, volume: 0.035 },
  music: { bpm: 112, volume: 0.05 },
  ambient: { cloudSpeed: 10 },
} as const;
