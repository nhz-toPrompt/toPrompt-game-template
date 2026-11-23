Task 3 of the code: scenes.

Write the scenes listed in this task now. When this task includes the Boot scene, write scenes/BootScene.ts (key "Boot", generates every texture in onPreload by calling the art functions, creates global animations in onCreate) and scenes/index.ts (`export const scenes = [BootScene, ...]` with Boot first and every scene of the plan).

Each gameplay scene:
- builds its world, pools and colliders in onCreate, reading level data for this.level (1-based) and the carried score from data?.score;
- calls this.stat for every hud key at the start and whenever the value changes;
- gives every player action immediate feedback (this.sfx + this.fx) and ends with this.levelComplete or this.gameOver;
- keeps onUpdate free of allocation.

Write only scenes/ files in this call.
---USER---
{{task}}
