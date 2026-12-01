Task 1 of the code: art and data.

Write these files now:
- art/*: the texture-making code. Export functions that the Boot scene will call from onPreload (for example `export function makeTextures(scene: Phaser.Scene): void`), using the art.* helpers from "@/game/core/art". Cover every sprite key in the plan's art section, at the plan's sizes and with its method, and every texture the entities and scenes will need.
  Draw like an illustrator (rules §8b): build each object from several parts with gradient fills toward the plan's light, a darker rim (`art.tone(c, -0.45)`), a highlight and a soft contact shadow; spokes, hoops, seams and other details that make it read at a glance; far layers mixed toward the sky colour (`art.mix`). Use the plan's palette. Put shared drawing code (a wheel, a shaded panel) in small helper functions instead of repeating it.
  Pixel-art palettes and sprite strings only when the plan uses pixel-art methods.
- data/tuning.ts: `export const TUNING = { ... } as const` with every gameplay number of the plan, grouped by topic (player, enemies, spawn, scoring, feel, timing).
- Level or content data (for example data/levels.ts) when the plan has hand-made levels or content tables.
- When the plan level has a `grid` array: copy it into data/levels.ts **verbatim** (same rows, same markers). Do not invent a different layout. TUNING must expose `world.tileSize` (the plan's tileSize) and, for top-down movers, `player.speed` and `player.diagonalFactor` (use ≈0.707 when normalising diagonals).
- Not data/solutions.ts: for top-down grid games the pipeline writes solutions deterministically after this call; for other styles the solutions call comes last.

Write only art/ and data/ files in this call. Later calls write entities/ and scenes/ and will read your exported names, so name things clearly and export everything they need.
---USER---
{{task}}
