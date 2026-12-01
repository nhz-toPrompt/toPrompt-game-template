Task 3 of the code: scenes.

Write the scenes listed in this task now. When this task includes the Boot scene, write scenes/BootScene.ts (key "Boot", generates every texture in onPreload by calling the art functions, creates global animations in onCreate) and scenes/index.ts (`export const scenes = [BootScene, ...]` with Boot first and every scene of the plan).

Each gameplay scene:
- builds its world, pools and colliders in onCreate, reading level data for this.level (1-based) and the carried score from data?.score;
- calls this.stat for every hud key at the start and whenever the value changes;
- gives every player action immediate feedback (this.sfx + this.fx) and ends with this.levelComplete or this.gameOver;
- keeps onUpdate free of allocation;
- for endless runners / auto-scrollers: when prefilling the screen, force a safe runway (no lethal rocks/enemies/gaps) covering the player's start X and at least ~2–3 s of scroll ahead of them (e.g. skip hazard rolls until runSinceGap / world distance past a TUNING safe-start threshold). Gaps and rocks begin after that runway so idle lose still works within 45 s, but the demo is not killed before the first jump.

Write only scenes/ files in this call.
---USER---
{{task}}
