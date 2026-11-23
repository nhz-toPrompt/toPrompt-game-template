Task 2 of the code: entities.

Write the entities/ files of the plan now: player, enemies, pickups, boards, pure rule classes (for example a grid model with move/undo, a deck, a story runner). Keep game rules in plain TypeScript classes where possible so scenes stay small.

- Entities receive the scene in their constructor and create their game objects there (never per frame).
- Their per-frame methods only move and check things; no allocation.
- Read numbers from TUNING and texture keys from the art files already written.

Write only entities/ files in this call.
---USER---
{{task}}
