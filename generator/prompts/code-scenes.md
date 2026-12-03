Task 3 of the code: scenes.

Write the scenes listed in this task now. When this task includes the Boot scene, write scenes/BootScene.ts (key "Boot", generates every texture in onPreload by calling the art functions, creates global animations in onCreate) and scenes/index.ts (`export const scenes = [BootScene, ...]` with Boot first and every scene of the plan).

Each gameplay scene:
- builds its world, pools and colliders in onCreate, reading level data for this.level (1-based) and the carried score from data?.score;
- calls this.stat for every hud key at the start and whenever the value changes;
- gives every player action immediate feedback (this.sfx + this.fx) and ends with this.levelComplete or this.gameOver;
- keeps onUpdate free of allocation;
- anti-gaming & physics overlap safety:
  * NEVER award score (or call a score-awarding kill helper) inside a player hurt or enemy-contact-damage handler — taking damage must only deduct health/lives and never grant points.
  * When registering `this.physics.add.overlap(a, b, cb)`, always pass `(this.player.sprite, group, (_player, obj) => ...)` — Phaser normalizes `(group, sprite)` callback arguments to `(sprite, groupChild)`, so passing `(group, playerSprite, (obj) => obj.disableBody(...))` disables the player on the first hit!
  * Matter.js projectiles / throwable bodies: NEVER pass `isStatic: true` in `this.matter.add.image(..., opts)` / `matter.add.sprite(..., opts)` for a body that will later be launched or unfrozen with `setStatic(false)`. In Matter.js, a body born static has infinite mass and cannot be made dynamic later (so `setVelocity` does nothing and the projectile freezes in midair). Create it dynamic first, then call `.setStatic(true)` while held in the slingshot/hand, and `.setStatic(false)` + `.setVelocity(vx, vy)` on release. Also make sure stacked structures do not overlap at spawn and use distinct physics `label`s for projectiles vs blocks.
- for endless runners / auto-scrollers: when prefilling the screen, force a safe runway (no lethal rocks/enemies/gaps) covering the player's start X and at least ~2–3 s of scroll ahead of them (e.g. skip hazard rolls until runSinceGap / world distance past a TUNING safe-start threshold). Gaps and rocks begin after that runway so idle lose still works within 45 s, but the demo is not killed before the first jump.

Write only scenes/ files in this call.
---USER---
{{task}}
