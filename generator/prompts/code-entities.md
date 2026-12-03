Task 2 of the code: entities.

Write the entities/ files of the plan now: player, enemies, pickups, boards, pure rule classes (for example a grid model with move/undo, a deck, a story runner). Keep game rules in plain TypeScript classes where possible so scenes stay small.

If the plan is tile-step (Board, tweenMs, one tile per move): the Player must start a move only on `controls.justDown(dir)`, never by sampling `axis()` into a sticky buffer while the key is held (that causes a second step when the tween ends and breaks solveBfs proofs). Export a plain `Board` with `clone()`, `key()`, `solved`, and `move`/`canMove` usable from `data/solutions.ts` without Phaser.

Turn-based puzzles: the rules class (for example entities/Board.ts) is plain TypeScript with no Phaser import, and it is the only place the rules live: the scene calls it for every move and animates the result. Give it `clone()` (a copy of the current position, without undo history) and `key()` (a string equal for equal positions), and make its move method report whether anything moved and whether the level is solved. The level solutions are computed with this class later (core/solver), so its rules must be exactly the game's rules.

- Entities receive the scene in their constructor and create their game objects there (never per frame).
- Their per-frame methods only move and check things; no allocation.
- Read numbers from TUNING and texture keys from the art files already written.
- Matter.js throwable/slingshot bodies: create the body dynamic (never `isStatic: true` in `matter.add.image/sprite` options), then freeze it with `body.setStatic(true)` while held and unfreeze with `body.setStatic(false)` + `setVelocity(vx, vy)` on release (Matter cannot un-static a body born static).

Write only entities/ files in this call.
---USER---
{{task}}
