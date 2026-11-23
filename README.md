# toPrompt-game-template

The deterministic foundation toPrompt uses to generate **single-player 2D browser games** (project type `GAME`).
Next.js 16 + React 19 + Tailwind 4 + shadcn/ui shell, **Phaser 3.90** game, everything generated in code
(no image, audio or font files).

- **Locked foundation** (written once, hash-checked by `foundation.lock.json`): Phaser boot and React lifecycle,
  Retina sharpness, refresh-rate-matched physics, unified keyboard/touch/swipe input, synthesized sound, local
  storage + settings, feel effects, code-generated art, the HUD/overlay/settings shell, and the checks.
- **The AI writes only the game**: `src/game/game.config.ts`, `src/game/scenes/`, `entities/`, `data/`
  (incl. the required `data/tuning.ts`), `art/`. The contract is **[GAME_TEMPLATE_RULES.md](GAME_TEMPLATE_RULES.md)**
  (pasted into generation prompts).

## Scripts

| Command | What it does |
|---|---|
| `pnpm dev` / `pnpm build` / `pnpm start` | Next.js |
| `pnpm game:use <name>` | Copy `examples/<name>` into `src/game/` (editable folders + `game.config.ts`; never touches `core/`) |
| `pnpm check:game` | Static checks R1–R12 over `src/game` and every example, plus `tsc --noEmit` (`--no-typecheck` to skip) |
| `pnpm smoke [--profile normal\|cpu4x\|nogpu\|all] [--seconds 10] [--url …] [--out smoke-report.json]` | Playwright runtime + smoothness test; starts `next dev` itself when no `--url` |
| `pnpm smoke --url https://orbital-eat.base44.app --profile normal --baseline` | Frame-timing baseline → `baseline-orbital-eat.json` |
| `pnpm smoke --profile cpu6x` | Foundation stress test: `/dev-harness/stress` at CPU ×6 — quality must auto-downgrade and stay ≥ 30 fps |
| `pnpm test:camera` | Camera conformance: hi-DPI cameras at renderScale 2 vs stock Phaser at 1 (fails on > 1 logical px) |
| `pnpm dev:resilient` | `next dev` that auto-recovers from the Turbopack persistent-cache panic |
| `pnpm lock:foundation` | Re-hash the locked files after an intended foundation change |
| `pnpm typecheck` / `pnpm lint` | |

Smoke profiles: `normal` (headed, GPU, DPR 2 — pass ≥ 58 fps avg and ≤ 2 frames > 25 ms), `cpu4x` (CPU throttled ×4,
report only), `nogpu` (headless `--disable-gpu` — must fall back to the Canvas renderer, ≥ 30 fps, ≤ 5 frames > 50 ms).
`window.__GAME_DEBUG__` exposes renderer, quality, fps, status, event counts, audio state and errors.

## Layout

```
src/app/                 layout (viewport, error bridge), page (<GameShell/>), globals.css      LOCKED
src/components/game/     PhaserGame, GameShell, Hud, TouchControls, overlays/*, hooks           LOCKED
src/game/core/           main, BaseScene, camera, controls, art, fx, soundSynth, storage,        LOCKED
                         settings, rng, quality, renderer, debug, EventBus, types, configSchema, GameCanvas,
                         dev/ (camera conformance + stress harnesses, served at /dev-harness/* in dev only)
src/game/game.config.ts  + scenes/ entities/ data/ art/                                          EDITABLE (AI)
examples/                platformer · grid-puzzle · card-golf · physics-stack · bike-trials · story-short (reference games)
scripts/                 use-example · check-game · smoke · test-camera · lock-foundation · dev-resilient
```

## Examples

| Example | Style | Shows |
|---|---|---|
| `platformer` (default) | action, Arcade, `dpad+1`, landscape | 2 tile-array levels, camera follow, shaded vector art (canvas spritesheets, seamless tiles, 3 parallax layers), coins/slimes/spikes/flag, coyote time + jump buffer |
| `grid-puzzle` | grid, no physics, `swipe`, portrait | Sokoban, 3 BFS-verified levels, 90 ms tweens, undo/restart, input buffering |
| `card-golf` | pointer, no physics, `pointer`, portrait | Golf solitaire with SVG cards, seeded deal (Daily/Endless), streak scoring |
| `physics-stack` | physics, Matter, `pointer`, landscape | Drag-and-throw stones to topple idols off 3 towers, impact sounds/dust, settle detection |
| `bike-trials` | physics, Matter, `dpad`, landscape | "Dune Rider": dirt bike on spring-suspension wheels, gas/brake/lean, flips, 3 desert tracks from smoothed curves with kickers and rocks, checkpoints, helmet-touch crashes, vector art with 3 parallax layers and a projected shadow |
| `story-short` | story, no physics, `none`, landscape | "The Lantern Keeper": ~5 min branching dialogue over 4 location scenes, items/courage, 4 endings |

### Adding an example
1. Create `examples/<name>/` with `game.config.ts`, `scenes/index.ts` (Boot first), and `data/tuning.ts`
   (+ `entities/`, `art/` as needed). Import the foundation via `@/game/core/...`, your own files relatively.
2. `pnpm check:game` (examples are checked in place), then `pnpm game:use <name> && pnpm smoke --profile all`.
3. Examples are what generated games copy, art included: draw them to the art bar in `GAME_TEMPLATE_RULES.md` §8b.
   The generator picks the reference per style in `generator/examples.ts` (physics: `bike-trials` for d-pad games,
   `physics-stack` for pointer games).

Online add-ons (leaderboard, daily board, cloud save, accounts) are reserved in `game.config.addons` and will plug in
through `core/` (the storage API is already async).
