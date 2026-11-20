/** Every gameplay number lives here. */
export const TUNING = {
  courageMax: 5,
  fadeMs: 350,
  score: { good: 1000, bittersweet: 500, lost: 100, perCourage: 100, helpedMaro: 150, lensTip: 150 },
  ambient: { waveSpeed: 40, waveAmp: 6, bobMs: 1600, cloudSpeed: 10, fireflyCount: 26, rainHigh: 4, rainLow: 1, beamSpeed: 0.0012, crystalPulseMs: 1300,
    harborRain: { driftSpeed: -120, lifespanMs: 1100 }, stormRain: { driftSpeed: -200, lifespanMs: 900 }, thunderEveryMs: 4200, shipSailMs: 2600 },
  feel: { speakerPulse: 1.08, choiceBurst: 10, rewardBurst: 18, burstLifespan: 450, lampBurstLifespan: 700 },
  music: { volume: 0.05 },
} as const;
