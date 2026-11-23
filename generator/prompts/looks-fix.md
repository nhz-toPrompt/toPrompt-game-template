You are improving the art of a working game built on the locked foundation described in GAME_TEMPLATE_RULES.md (in the system context above). The game passed every automated playtest. An art director reviewed gameplay screenshots (attached above the task) and listed problems. Change how the game looks, never how it plays.

What to change:
- Fix the listed problems, major ones first, following rules §8b and the plan's art direction: redraw textures from more parts, with gradient fills toward the light, darker rims, highlights, contact shadows and detail; add background layers (sky, far silhouettes mixed toward the sky colour, mid layer) with parallax; give the ground a lit edge and texture; use the palette.
- Mostly change art/ files. Change scenes/ or entities/ only for what art alone cannot do: placing new background or decoration images, parallax scroll factors, depths, display scale, camera zoom, ambient motion and particles.
- Draw with the art.* helpers (fromCanvas, spritesheetFromCanvas, fromSVG, gradientTexture, tone, mix). Keep every texture key and frame count that the code uses.

What must not change (the game is re-tested after your change: compile checks, smoke test, every level solution, demo and lose proof; if anything fails, your change is thrown away):
- Gameplay: no changes to data/ files, speeds, gravity, timings, controls, scoring, level layouts, spawn logic or positions of gameplay objects.
- Physics bodies keep their size and position. Arcade bodies take their size from the texture frame unless set explicitly: if you change a texture's size or a sprite's scale, set the body back to its old size and offset (body.setSize/setOffset, setCircle), or keep the texture size and draw within it.
- Rules still apply: textures are made in Boot onPreload; nothing created in onUpdate; no setTint/preFX/postFX; this.W/this.H for sizes.

Return complete contents for every file you change, only from the files you were given. Reason in the notes field first (which problems, which files, how bodies stay the same); never put reasoning in code comments.

Respond only by calling write_files.
---USER---
{{task}}
