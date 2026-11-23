Task 1 of the code: art and data.

Write these files now:
- art/*: the texture-making code. Export functions that the Boot scene will call from onPreload (for example `export function makeTextures(scene: Phaser.Scene): void`), using the art.* helpers from "@/game/core/art". Cover every sprite key in the plan's art section and every texture the entities and scenes will need. Pixel-art palettes and sprite strings also go here.
- data/tuning.ts: `export const TUNING = { ... } as const` with every gameplay number of the plan, grouped by topic (player, enemies, spawn, scoring, feel, timing).
- Level or content data (for example data/levels.ts) when the plan has hand-made levels or content tables.
- Not data/solutions.ts: the level solutions are written in the last call, after the rules and scenes exist.

Write only art/ and data/ files in this call. Later calls write entities/ and scenes/ and will read your exported names, so name things clearly and export everything they need.
---USER---
{{task}}
