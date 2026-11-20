# GAME_TEMPLATE_RULES (draft — spike findings)

## Spike findings (step 12.1)

- `import Phaser from 'phaser'` is unsafe: bundlers resolve Phaser's `module` field (`dist/phaser.esm.js`), which has
  **no default export**. Use `import * as Phaser from 'phaser'` everywhere.
- Dynamic `import()` from a client component works under `next dev` (Turbopack) and `next build && next start`.
  Phaser ends up in its own ~1.2 MB lazy chunk.
- With the `cancelled` flag pattern there is exactly **one canvas** in dev Strict Mode and in production.
- `Phaser.Core.Events.READY` fires as expected in 3.90.
- Sharpness at DPR 2 (1280 px window, Playwright `deviceScaleFactor: 2`):
  - **A** (logical canvas + `Text.setResolution`) is visibly soft: the canvas backing store is only 1280 px wide, so
    everything (text included) is upscaled by the browser. A cannot meet the bar.
  - **B** (canvas = logical × renderScale, main camera zoomed by renderScale) is crisp for text, live Graphics lines
    and generated textures. Arcade bodies stay in logical units; pointer `worldX/worldY` are logical.
  - **Chosen: B.** `pointer.x/y` are canvas pixels under B → game code must use `pointer.worldX/worldY`.
- Display here is 60 Hz (MacBook Liquid Retina, no ProMotion) — 120 Hz could not be checked visually.
