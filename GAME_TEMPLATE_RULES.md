# GAME_TEMPLATE_RULES — contract for AI-written games

You write **one single-player 2D game** on a locked Phaser 3.90 foundation. The foundation already does boot,
React lifecycle, smoothness, input (keyboard + touch), sound, storage, effects, menus/HUD/overlays and checks.
You only write the game itself, in the editable paths below. `pnpm check:game` must pass.

## 1. Paths

| Path | Who |
|---|---|
| `src/game/game.config.ts` | **you** — `export const gameConfig = defineGame({...})` |
| `src/game/scenes/` | **you** — `index.ts` exports `scenes`; one class per scene |
| `src/game/entities/` `src/game/data/` `src/game/art/` | **you** — plain TypeScript |
| `src/game/data/tuning.ts` | **you, required** — every gameplay number (see §9) |
| `src/game/core/**`, `src/components/game/**`, `src/app/{layout,page}.tsx`, `src/app/globals.css` | LOCKED (hash-checked by `foundation.lock.json`) |

Imports: the foundation via `@/game/core/...`; your own files with relative paths (`../data/tuning`).
Phaser: `import * as Phaser from 'phaser'` (Phaser's ESM build has **no default export**).

## 2. Required structure

```ts
// game.config.ts — no phaser import (directly or through what it imports)
import { defineGame } from '@/game/core/configSchema';
import { TUNING } from './data/tuning';
export const gameConfig = defineGame({
  id: 'my-game',                // [a-z0-9-], storage namespace
  title: 'My Game', tagline: 'One line pitch',
  style: 'action',              // action | physics | grid | pointer | story
  orientation: 'landscape',     // landscape = 1280×720, portrait = 720×1280 logical units
  pixelArt: false,              // true = nearest-neighbour filtering + roundPixels
  physics: { engine: 'arcade', gravityY: TUNING.gravity }, // or { engine: 'matter', gravityY } or { engine: 'none' }
  controls: { scheme: 'dpad+1', hint: '← → move · Space jump', touchHint: '◀ ▶ move · Ⓐ jump' },
  hud: [{ key: 'score', label: 'Score' }, { key: 'lives', label: 'Lives', format: 'hearts', max: 3 }], // ≤ 6
  startScene: 'Game', levels: 1,
  theme: { background: '#0b1020', primary: '#7c9cff', accent: '#ffd166', text: '#ffffff', font: 'rounded' },
  features: { localLeaderboard: true, dailyChallenge: false },
});
```
- `controls.scheme`: `dpad` (4 dirs) · `dpad+1` (+A) · `dpad+2` (+A, B) · `pointer` · `swipe` · `none`. Touch buttons are drawn by the shell for dpad schemes only.
- `hud[].format`: `number` (count-up, separators) · `time` (seconds → mm:ss) · `hearts` (needs `max`) · `bar` (needs `max`) · `text`.
- `theme.font`: `sans | mono | rounded | pixel` (system font stacks, no downloads). Colours must be hex.
- `scenes/index.ts`: `export const scenes = [BootScene, GameScene, ...]` — **Boot first, key `'Boot'`**.
- Boot generates every texture in `onPreload()` (with `art.*`), may create global animations in `onCreate()`, then idles. The shell shows the start screen; **Play** starts `startScene`.
- Never build menus, pause screens, HUD, game-over or settings in Phaser — the shell does all of that.

## 3. Coordinates and sharpness (approach B — read this)

- All game code uses **logical units**: `this.W × this.H` = 1280×720 or 720×1280. Physics, cameras, tweens, text: logical.
- The canvas is rendered at `renderScale` × logical (min(devicePixelRatio, 2) on WebGL, 1 on Canvas). Every camera is
  patched to run **exactly like stock Phaser 3.90 at logical size** (verified by `pnpm test:camera`): scroll, zoom,
  `zoomTo`, `pan`, `shake`, `flash`, `fade`, `startFollow`, `setBounds`, `setDeadzone`, `centerOn`, `worldView`,
  `getWorldPoint`, `setScrollFactor(0)` UI, particles, hit-testing, and extra cameras —
  `this.cameras.add(x, y, w, h).setZoom(0.1)` takes logical units (minimaps work).
- **Pointers: read `pointer.worldX / pointer.worldY`.** `pointer.x / .y / downX` are canvas pixels (check rule R12).
- **Sizes: use `this.W / this.H`.** These return canvas pixels at renderScale 2 (measured) and are errors (R13):
  `camera.x / y / width / height / centerX / centerY` (any camera), `this.scale.width / height / gameSize / baseSize /
  displayScale`, `game.config.width / height`, `game.canvas.width / height`, `this.sys.canvas.*`, `renderer.width / height`.
  Common fixes: screen size → `this.W`, `this.H` · screen centre → `this.W / 2`, `this.H / 2` (or a `setScrollFactor(0)`
  object there) · what the camera looks at → `camera.worldView` / `camera.midPoint` · move/resize a camera →
  `setViewport(x, y, w, h)` in logical units. Safe (logical): `camera.displayWidth / displayHeight`, `worldView`,
  `midPoint`, `zoom`, `getBounds()`, `pointer.worldX / worldY`.
- Use `this.text(...)` for text (crisp). `art.*` textures are rasterised at renderScale and display at logical size;
  they work as Tilemap tilesets (`map.addTilesetImage('tiles', 'tiles', 64, 64, 0, 0)`). Not as TileSprite fills.

## 4. Scenes: hooks, never lifecycle methods

```ts
import { BaseScene, type SceneData } from '@/game/core/BaseScene';
export class GameScene extends BaseScene {
  constructor() { super('Game'); }
  protected onInit(data?: SceneData) {}            // optional
  protected onPreload() {}                          // optional (Boot uses it)
  protected onCreate(data?: SceneData) {}           // required: build everything, pools, colliders, timers
  protected onUpdate(time: number, dt: number) {}   // optional: dt in ms, clamped to 50
  protected onShutdown() {}                         // optional: stop music loops etc.
}
```
Never define `init`, `preload`, `create`, `update` (R4). `onUpdate` stops after `gameOver`/`levelComplete` and during `hitStop`.
`onShutdown` runs **after** Phaser's physics/input plugins have shut down (they drop their own listeners) — only stop
your own things there (music loops, timers you made outside the scene); guard plugin access with `?.`.
Shared base classes for several scenes are fine (`class LocationScene extends BaseScene`, `class Harbor extends LocationScene`).
`data` = `{ level, score }` when started by the shell or by `next-level`.

### BaseScene API
| Member | Example |
|---|---|
| `W`, `H` | `this.add.image(this.W / 2, this.H / 2, 'bg')` |
| `level` | `const def = LEVELS[this.level - 1]` |
| `rng` (seeded; daily seed in Daily mode) | `this.rng.int(1, 6)`, `this.rng.pick(list)`, `this.rng.shuffle(deck)`, `this.rng.chance(0.2)`, `this.rng.float(0, 1)` |
| `controls` | `if (this.controls.justDown('action1')) jump()` |
| `stat(key, value)` | `this.stat('score', this.score)` (cheap: only emits on change) |
| `gameOver({ score, won, stats? })` | `this.gameOver({ score, won: false, stats: { Time: '42s' } })` — saves score, plays sound, shows overlay |
| `levelComplete({ level, score, stats? })` | `this.levelComplete({ level: this.level, score })` — on the last level this becomes `gameOver({ won: true })` |
| `dialog({ speaker?, text, choices? })` | `const id = await this.dialog({ text: 'Open the door?', choices: [{ id: 'y', label: 'Yes' }] })` |
| `text(x, y, str, style?)` | `this.text(20, 20, 'Wave 3', { fontSize: '28px' })` |
| `listen(event, fn)` | `this.listen('quality-changed', (q) => ...)` (auto-removed on shutdown) |
| `fx`, `sfx`, `quality` | see below; `if (this.quality === 'high') ...` |

## 5. Controls (`this.controls`)
Keyboard: arrows + WASD; `action1` = Space/Z/J; `action2` = X/K/Shift; P/Esc pause (shell handles it).
Touch: the shell's on-screen pad feeds the same actions. Swipe scheme: a swipe = one-frame `justDown(<dir>)` and `controls.swipe`.
Story games: `controls.scheme: 'none'` and drive everything with `await this.dialog({ speaker, text, choices })` (Space/tap advances).
Matter games: `this.matter.add.image(x, y, key, undefined, { density, friction, shape })`; to throw/drag a body, create it
dynamic, `setStatic(true)` while held, `setStatic(false)` + `setVelocity()` on release (Matter can't un-static a body born static).
`isDown(a)` · `justDown(a)` (one frame, never misses short taps) · `justUp(a)` · `axis()` → `{ x: -1|0|1, y: -1|0|1 }`.
Pointer games: `obj.setInteractive().on('pointerdown', ...)` or `this.input.on('pointerdown', (p) => use(p.worldX, p.worldY))`.

## 6. Effects (`this.fx`) — the only place for preFX/postFX/tint
| Call | Use |
|---|---|
| `fx.burst(x, y, { color: 0xffd166, count: 16, speed: [80, 260], lifespan: 500, size: 6 })` | pickups, deaths, impacts (pooled per colour; half on low quality) |
| `fx.trail(obj, { color, length })` → `.stop()` | fast movers (off on low) |
| `fx.glow(obj, { color, strength })` → `.stop()` | power-ups (WebGL preFX; Canvas halo; off on low) |
| `fx.shake(0.006, 120)` · `fx.flash(80, 0xffffff)` · `fx.hitStop(60)` | hits (all respect Settings → Reduced motion) |
| `fx.popText(x, y, '+10', { color: '#ffe08a', size: 24 })` | floating score (pooled) |
| `fx.squash(obj, { x: 1.2, y: 0.8, ms: 90 })` · `fx.pulse(obj)` · `fx.fadeIn(obj)` · `fx.fadeOut(obj, 200, destroy?)` | juice |
Colour = pre-coloured textures. Never `setTint`, `preFX`, `postFX` in game code (R6).

## 7. Sound (`this.sfx`) — synthesized, no files
`sfx.play('jump' | 'collect' | 'hit' | 'shoot' | 'explosion' | 'powerUp' | 'click' | 'win' | 'gameOver' | 'levelUp')`
`sfx.tone({ freq: 440, type: 'square', duration: 0.1, slideTo: 880, volume: 0.3, attack, release, delay })`
`sfx.noise({ duration: 0.2, filter: 'lowpass', freq: 1200, slideTo: 200, volume: 0.3 })`
`const stop = sfx.sequence([{ freq: 523, beats: 0.5 }, { freq: null, beats: 0.5 }], { bpm: 120, type: 'triangle', volume: 0.08, loop: true })` → call `stop()` in `onShutdown()`.
Audio unlocks on the first tap/key; Sound/Music/mute are player settings (shell). `gameOver`/`levelComplete` already play a sound.

## 8. Art (`import * as art from '@/game/core/art'`, call in Boot `onPreload`)
| Call | |
|---|---|
| `art.fromCanvas(this, 'barrel', 56, 64, (ctx) => { /* Canvas 2D: paths, arcs, gradients */ })` | **default for objects**: shaded vector art |
| `art.spritesheetFromCanvas(this, 'rider', 96, 96, 4, (ctx, i) => { /* draw frame i */ })` | **default for animated characters and vehicles**: frames 0..n-1 → `anims.generateFrameNumbers` |
| `art.fromSVG(this, 'card-AS', svgString, 88, 124)` | SVG markup, `<linearGradient>` etc. (only the SVG namespace URL allowed) |
| `art.fromGraphics(this, 'ship', 64, 48, (g) => g.fillStyle(0x7cf).fillTriangle(0, 48, 32, 0, 64, 48))` | flat shapes (no gradients) |
| `art.gradientTexture(this, 'sky', this.W, this.H, ['#123', '#456'])` · `art.starfield(this, 'stars', w, h, 200, this.rng)` | backgrounds |
| `art.tone('#c86b2a', 0.3)` lighter · `art.tone(c, -0.4)` darker · `art.mix(c, sky, 0.55)` | colour maths for shading and atmospheric depth |
| `art.fromPixels(this, 'hero', ['..kk..', '.kssk.'], { k: '#111', s: '#fc9' }, 4)` · `art.spritesheetFromPixels(this, 'hero-run', [frameA, frameB], palette, 4)` | pixel art (one char = one pixel): **only when the request asks for pixel/retro art** |
No image/audio/font files, no `http(s)://` (R1).
Art functions that need randomness take the scene's seeded generator as a parameter: `export function makeTextures(scene: Phaser.Scene, rng: Rng)` with `import type { Rng } from '@/game/core/rng'` (also exported from `@/game/core/types`), called from Boot as `makeTextures(this, this.rng)`. Never declare your own Rng type.

### 8b. Art quality bar (a looks review checks gameplay screenshots against this)
Art is drawn by code and nobody touches it up afterwards: draw it like an illustrator, never as placeholders.
- **Style.** Clean, shaded vector art by default (`fromCanvas` / `spritesheetFromCanvas` / `fromSVG`) with `pixelArt: false` and font `sans` or `rounded`. Pixel art (`fromPixels`, `pixelArt: true`, font `pixel`) only when the request asks for pixel, retro or 8-bit art: a character typed as a small pixel grid reads as a blob.
- **Light.** One light direction for the whole game (for example the sun at the top-left). Every solid object gets a gradient fill (lighter toward the light), a darker rim or outline on the shadow side (`art.tone(base, -0.45)`), one highlight (a thin light stroke or spot), and a soft contact shadow where it touches the ground (a dark ellipse at about 25% alpha).
- **Shape.** Build each object from parts so it reads at a glance: a bike is two spoked wheels with thick tyres, frame tubes, a fork, handlebars and a seat, with a rider (helmet, torso, arms, legs); a barrel is staves, metal hoops and a lit side; a character has a head, body and limbs with clear silhouettes. Use round joins (`ctx.lineJoin = 'round'`), closed paths and no stray single pixels.
- **Size.** The player must be easy to find: at least 1/8 of the screen's short side (90 logical px) in runners, vehicle and single-hero games, at least 1/14 (52 px) in platformers and games with many actors; hazards and pickups at least 40 px. Physics bodies may be smaller than the art (`setSize`, `setCircle`, body options).
- **Depth.** World games (action, physics) draw at least 3 layers behind the playfield: a sky gradient (with sun, moon or clouds), a far silhouette layer mixed toward the sky colour (`art.mix(color, sky, 0.5)`), and a mid layer, each scrolling at its own speed (parallax). Board, card and story games get a lit backdrop (gradient, vignette, felt or paper texture), never one flat colour.
- **Ground.** Terrain has a lit top edge (grass, sand or rock lip), a body with strata, stones or texture, and a darker base. Never a flat strip of one colour.
- **Colour.** One palette of 5–8 base hues plus their tones. The player contrasts with what is behind it in brightness; hazards use a warning colour that nothing harmless uses.
- **Composition.** The playfield fills the screen: ground in the lower third, a side-scroller's player in the left third, no large empty band. A camera may zoom (`this.cameras.main.setZoom`) to frame the action; draw textures at the size they are shown, so zoomed art stays sharp.
- **Motion.** Wheels spin, characters have 2–4 frame cycles, and dust, sparks or debris particles mark landings, hits and speed.

## 9. Tuning — every gameplay number in `data/tuning.ts`
`src/game/data/tuning.ts` exports **exactly one** const object; scenes and entities read from it:
```ts
export const TUNING = { gravity: 1300, player: { speed: 300, jumpVelocity: 640 }, spawn: { everyMs: 900 }, score: { coin: 10 } } as const;
```
Speeds, gravity, spawn rates, timings (cooldowns, tween/effect durations), scoring, lives → TUNING.
`as const` makes every value a literal type: `private lives = TUNING.lives` has type `3`, so `this.lives = 2` fails ("number is not assignable to type '3'"). Annotate mutable state: `private lives: number = TUNING.lives`, `let delay: number = TUNING.spawn.everyMs`. Read nested keys exactly as tuning.ts defines them. `check:game` errors if the file is missing or not a single exported object, or if no scene/entity imports it, and **warns** on numeric literals assigned to speed/gravity/spawn/delay/duration/score-like names or passed to `setVelocity*`, `setGravity*`, `setAcceleration*`, `setDrag*`, `setBounce*`, `delayedCall`. Layout pixels and colours may stay inline.

## 9b. Proof of play — `data/solutions.ts` (every game; R14, R15)
A playtest robot replays scripts from this file through the real input path. Running, rendering and 60 fps are not enough: the build passes only when the robot proves the game works. check:game (R14, R15) imports the file first and rejects missing, empty or malformed scripts.
- **Levels (R14):** a multi-level game has a solution for every level (`solutions[n]`); a winnable single-level game (a story, a puzzle) has `solutions[1]`.
- **Endless games (R15)** — one level, no `solutions[1]` — prove their core loop instead:
  ```ts
  import type { DemoSpec, LoseSpec } from '@/game/core/types';
  export const solutions = {};
  export const demo: DemoSpec = { steps: [/* play the core mechanic */], stat: 'score', min: 1 }; // the HUD stat must reach min
  export const lose: LoseSpec = { steps: [] };   // idling (or bad play) must end in a LOST gameOver within 45 s (withinMs ≤ 90 000)
  ```
  The demo passes when `this.stat(stat, value)` reports value ≥ min before any game over. Prefer a small `min` (usually 1). An endless game with no lives display that truly cannot be lost (idle, sandbox) exports `lose = null`.
- **Games whose HUD shows lives (R15)** — a `hearts` item, or a key/label like lives, hearts, shields, health, hp — also export a non-null `lose`: they must be losable.
- Threats must actually reach the player: if hazards drift toward the player, keep them moving (a velocity set once at spawn dies out under air friction), and let exactly one place decide a hit.
- **Safe runway (endless / auto-scroll):** prefills and early spawns leave several seconds of solid empty ground past the player's start before the first lethal rock, enemy or gap. A hazard that kills the player in the first second with score still at 0 fails the demo; idle lose must still fire within 45 s after that runway.
```ts
import type { SolutionStep } from '@/game/core/types';
export const solutions: Record<number, SolutionStep[]> = { 1: [/* steps */], 2: [/* … */] };
export const replaySeed = 'replay'; // optional: the seed this.rng uses during replays
```
- `at` = ms of **game time** from the moment the level's scene is created (sum of frame deltas; pauses with the game).
- `{ at, action, down }` presses/releases left/right/up/down/action1/action2 through the touch-controls path. Release what you press.
- `{ at, pointer: { x, y, kind: 'down' | 'move' | 'up' } }` is a real mouse event at logical **world** coordinates. Tap = down, then up 40 ms later. Drag = down, moves 16–30 ms apart, up.
- `{ at, choice }` answers the next open dialog (`''` continues a dialog without choices); it waits until a dialog is open.
- A level passes on its `levelComplete` (or the winning `gameOver` on the last level) within the last step + 15 s. Physics-style games get 3 attempts, others 1.
- Level content must be deterministic (hand-made data); replays seed `this.rng` with `replaySeed` (default `'replay'`).
- The file is imported in Node.js (by check:game R14 and the replay): plain TypeScript only, no Phaser imports (directly or through the files it imports).
- **Top-down real-time grid games (arcade `gravityY: 0`, char grids with `S` / objectives):** never invent key-hold durations. Compute them with `solveTopDownGrid` / `solveTopDownLose` from `core/solver` over `LEVELS[].grid` + `TUNING.world.tileSize` + `TUNING.player.speed` + `TUNING.player.diagonalFactor`. Path speed when both axes are held is `speed * diagonalFactor * √2` (≈ `speed` when `diagonalFactor ≈ 1/√2`) — do not treat the per-axis component as path speed. Unsolvable levels must throw; never ship a fake success. The generator writes this file for qualifying games.
- **Turn-based puzzles with deterministic rules (push, slide, swap, toggle, rotate…): never work moves out by hand.** Keep the rules in a pure class in `entities/` (no Phaser) with `clone()` and `key()`, use that same class in the scene, and compute every level's moves in solutions.ts:
  ```ts
  import { keySteps, solveBfs } from '@/game/core/solver';
  const moves = solveBfs({ label: 'level 1', start: new Board(LEVELS[0]), moves: ['left', 'right', 'up', 'down'] as const,
    next: (b, d) => { const c = b.clone(); return c.move(d).moved ? c : null; }, isGoal: (b) => b.solved, key: (b) => b.key() });
  export const solutions = { 1: keySteps(moves, { startMs: 800, gapMs: 400 }) }; // gapMs ≥ the longest move animation + input cooldown
  ```
  `solveBfs` returns the shortest move list or throws ("level 3: unsolvable with the game's own rules") — check:game reports that before any playtest. `examples/grid-puzzle` does exactly this.
- Real-time games (action, physics, pointer, story) write timed steps by hand from their level data, tuning and scene timings.
- Check it yourself: `pnpm replay` (dev server; `__GAME_DEBUG__.replay(n, steps)` / `startLevel(n)` / `inspect()` exist in dev builds only).

## 10. EventBus (`@/game/core/EventBus`) — you rarely need it directly
game → shell: `ready {renderer}` · `stat {key,value}` · `game-over {score,won,stats}` · `level-complete {level,score,stats}` · `dialog {id,speaker?,text,choices?}` · `toast {text}` · `quality-changed 'high'|'low'`
shell → game: `start-game` · `restart-game` · `next-level` · `toggle-pause boolean` · `toggle-mute boolean` · `dialog-choice {id,choiceId?}` · `touch-input {action,down}` · `set-mode 'daily'|'endless'`
Use the BaseScene helpers (`stat`, `gameOver`, `levelComplete`, `dialog`, `listen`). Toast: `EventBus.emit('toast', { text: 'Combo x5!' })`.

## 11. Hard rules (checked)
1. No external URLs (except `http://www.w3.org/2000/svg`), no asset files — generate art, synthesize sound. (R1)
2. Phaser only inside `src/game/`; `game.config.ts` (and its imports) never import phaser. (R2)
3. No `@/lib/db`, `@/lib/auth`, `fetch(`, `XMLHttpRequest`, `WebSocket` in game code (online add-ons come through core later). (R3)
4. Scene classes extend `BaseScene`, use hooks only. (R4) Unique keys, Boot first, `startScene` exists. (R5)
5. `this.rng`, never `Math.random()`. No `preFX`/`postFX`/`setTint`. (R6)
6. In `onUpdate`: no `this.add.*`, `this.physics.add.*`, `this.matter.add.*`, `this.make.*`, `this.text(`, `new …`, `this.tweens.add(`. (R7)
7. Something calls `gameOver`/`levelComplete`; every `hud` key gets a `this.stat('<key>', …)`. (R8)
8. Config validates (R9); locked files untouched (R10); tuning file (R11); pointers via worldX/worldY (R12);
   sizes via `this.W / this.H`, never camera/scale/config/canvas/renderer sizes (R13); every level of a multi-level game has
   a replayable solution in `data/solutions.ts` (R14); endless games ship `demo` + `lose`, games showing lives ship `lose` (R15).

## 12. Performance rules
- Create everything in `onCreate`; **pool** bullets/enemies/particles (`group.get()`, `disableBody(true, true)`), never destroy/create per frame.
- No allocation inside `onUpdate` (objects, arrays, closures, tweens). Reuse vectors.
- Non-physics motion is dt-based: `obj.x += TUNING.speed * dt / 1000`.
- Merge static colliders (one body per horizontal run of tiles), keep particles modest, prefer one texture per sprite type.
- Respect `this.quality === 'low'`: fewer spawns/particles, no glow/trails (fx already does this).

## 13. Feel checklist (every game)
- [ ] Every player action has feedback **in the same frame**: a sound + a visual (squash, burst, flash, popText).
- [ ] Hits: `fx.shake` + `fx.hitStop` (+ `flash` for player damage). Deaths/explosions: `burst` + `explosion`/`hit` sound.
- [ ] Pickups: `fx.burst` + `fx.popText('+N')` + `collect`. Jumps and landings: `fx.squash` (+ dust burst on hard landings).
- [ ] Platformers: coyote time + jump buffer + variable jump height. Grid games: tween moves (~90 ms) and buffer one input.
- [ ] Nothing ever waits for `click`/`pointerup` when `pointerdown`/`justDown` will do. No input debouncing.
- [ ] A start, a goal and a clear lose/win condition; score that rewards skill (streaks, time bonus, par).
- [ ] The screen is never completely still while playing (idle animation, ambient motion).

## 14. Commands
`pnpm game:use <platformer|grid-puzzle|card-golf|physics-stack|bike-trials|story-short>` · `pnpm check:game` (+ tsc) · `pnpm replay` ·
`pnpm smoke --profile all` · `pnpm smoke --profile cpu6x` · `pnpm test:camera` · `pnpm lock:foundation` (after
intended foundation edits) · `pnpm dev:resilient` · `pnpm typecheck` · `pnpm lint` · `pnpm build`.

## 15. Decisions and deviations (for maintainers)
**Sharpness — approach B.** Spike at DPR 2 (Playwright `deviceScaleFactor: 2`, 1280 px window): A (logical canvas + `Text.setResolution`) is visibly soft — the canvas backing store is 1×, so even resolution-2 text is upscaled by the browser. B is crisp for text, live Graphics and generated textures. Making B invisible: (1) `core/camera.ts` patches every camera (via `CameraManager.add`, incl. boot/restart and minimaps) so all camera maths is the stock 3.90 code evaluated at logical size with a logical zoom, and only the final view matrix carries renderScale; shake intensity is rescaled; Phaser's own resize/boot paths (`fromJSON`, `onResize`) pass canvas px and are left unscaled. (2) `art.applyHiDpi` re-maps hi-res texture frames to logical size; `Tileset.setImage` gets a logical-size texture view so hi-DPI tilesets sample correctly. (3) Canvas renderer uses renderScale 1. Pointer `x/y` stay canvas pixels (Phaser hit-testing depends on them) → R12. **`pnpm test:camera`** runs `/dev-harness/camera` at renderScale 1 (unpatched = stock) and 2 and compares 10 scenarios (follow+scroll, bounds at both corners, zoomTo, pan, setZoom, minimap viewport+zoom, fade, flash): 117 points × getWorldPoint / hit-test (sprite, container + child, text, scrollFactor(0) UI) / pointer.worldX/Y / tile index, 121 pixel samples, culled-tile counts, particle counts, camera + minimap state, plus real-mouse probes — fails on any mismatch > 1 logical px (it does: disabling the tileset fix → 617 mismatches).
**Refresh rate.** No 120 Hz screen was available (MacBook Liquid Retina, 60 Hz) — not visually verified. Arcade's default fixed step is 60 Hz, which judders on 120 Hz displays (0/1/2 steps per frame). `main.ts` measures the display rate with rAF (snapped to 60/75/90/100/120/144/165/240) and calls `world.setFPS(hz)` so there is one physics step per frame; BaseScene applies it to every new arcade world.
**Deviations from the spec code.**
- `import * as Phaser from 'phaser'` instead of the default import (no default export in `phaser.esm.js`).
- `game.loop.sleeping` doesn't exist in 3.90 → `!game.loop.running`.
- `ready` is emitted by BaseScene when the **Boot** scene finishes `create` (Phaser's `Core.Events.READY` does fire, but before Boot's async SVG loads finish, so Play could start with missing textures).
- Registry values are set in `callbacks.preBoot` (they must exist before Boot runs).
- `PhaserGame.tsx` uses `next/dynamic(() => import('@/game/core/GameCanvas'))` instead of `import('@/game/core/main')`: with a plain dynamic import, Turbopack Fast Refresh rebuilt scene modules but never re-ran `startGame`, so edits didn't show until a reload (and Turbopack exposes no `module.hot` to ESM). `GameCanvas.tsx` imports `startGame` statically and lists it as an effect dependency → each edit destroys the old game and boots a new one in the same element. `startGame` also destroys any previous instance (`window.__TP_GAME__`) so there is always exactly one canvas.
- Shell → game extras: `set-mode` (Daily/Endless) and `status` (mirrors the shell state into `__GAME_DEBUG__`). `GameOverPayload` gains `rank/isBest/at` (filled by BaseScene after saving) so the overlay can highlight this run.
- `levelComplete` on the last level (`level >= levels`) becomes `gameOver({ won: true })`; with `levels: 1` the shell skips the level overlay.
- `storage.clear()` added (Settings → Reset my local data). `core/settings.ts` added (sound/music/quality/reduced-motion store shared by shell, sound, quality monitor and fx).
- `fromSVG` base64-encodes and writes non-ASCII as XML character references (Phaser's loader `atob`s every data URI and reads it as Latin-1).
- Grid-puzzle undo: **Z/Space/J (action1) or the ↶ button**; restart level: **X/K/Shift (action2) or the ⟲ button** — buttons are Phaser images so swipe/touch players can use them.
- Card golf: an idle "breathing" highlight on the play pile keeps the table alive (and satisfies the smoke "canvas changes" check).
- Quality/stress: at the spec load (3000 particles + 400 sprites) an M-series Mac holds 60 fps even at CPU ×6, so the
  `cpu6x` smoke profile escalates particles (3000 → 6000 → 9000 → 12000 → 18000, sprites fixed at 400) until the
  automatic downgrade fires, and reports every level it tried.
- Dev harnesses (`/dev-harness/camera`, `/dev-harness/stress`) live in `src/game/core/dev/` and 404 in production.
- `startGame` refuses to run on any Phaser other than 3.90.0: `core/camera.ts` (camera/CameraManager/Tileset patches)
  ports 3.90 internals. After an upgrade: update the patches, run `pnpm test:camera`, then bump the pinned version.
- Turbopack's persistent dev cache is opt-in (`TP_TURBO_DEV_CACHE=1`); `pnpm dev:resilient` restarts after its panic.
- Replay/solutions (dev and test builds only, `process.env.NODE_ENV !== 'production'`): `core/replay.ts` adds `__GAME_DEBUG__.startLevel(n)`, `replay(n, steps)`, `inspect()` (scene status/flags for failure reports), and the bot helpers `input(action, down)`, `pointer(kind, x, y)`, `scene()`. `start-level` is a new shell→game event; the shell closes a dialog answered outside its overlay. `SolutionStep` lives in `core/types.ts` (not in the editable `solutions.ts`) so there is one definition. Example solutions: computed at import by `core/solver.ts` `solveBfs` over the game's own Board rules (grid-puzzle), a seeded deal solved by DFS (card-golf), story choices, and bot recordings verified by open-loop replays (platformer, physics-stack, bike-trials). Failed replays return a per-input state trace (HUD stats + sprites by texture, or a scene's own `debugState()`) for fix reports. check:game R14 imports solutions.ts in a child process (`scripts/load-solutions.ts`, 60 s limit) — added after generated ice-puzzle solutions worked out by hand failed every replay. R15 + `replay(…, { until: { stat, min } | 'lose' })` — added after a generated endless game passed the smoke test (it ran at 60 fps) while its planets stalled before the capture ring: nothing could be captured, scored or lost. Its demo now fails with "score stayed at 0" and its lose script with "the game could not be lost".
- **Bug found by the replay work:** `startFresh` stopped running scenes via each scene's `ScenePlugin.stop()`, which Phaser queues until the next step — it then shut down the scene just started, so **Pause → Restart and Play again left a dead, empty scene** while the shell said "playing". Now stops through the SceneManager. The smoke "restart works" check now also requires a running scene (`inspect()`).
- Platformer: stacked tile rows are merged into one collider (a wall-hugging player snagged on the seam between rows), and level 2 lost three floating platforms that sat directly over pit take-offs (jumping the pit from the ground hit their underside); their coins became arcs over the pits.
- **Art bar (§8b) and the vector examples.** Generated games looked like placeholders: a BMX bike typed blind as a 32×24 pixel grid, flat ground, an empty sky. The model copies the reference game's art conventions, and the action reference (platformer) was pixel art. Now the platformer is shaded vector art (same texture sizes and bodies, so its replays are unchanged), `bike-trials` is the physics reference for d-pad games, `art.spritesheetFromCanvas` makes animated vector sprites and `art.tone`/`art.mix` do shading and atmospheric fade. The generator's plan carries an art direction (palette, light, layers, sized sprites) and is rejected when it picks pixel art for a request that does not ask for it; after a passing playtest an AI art director reviews gameplay screenshots and one art-fix round may redraw (kept only if every proof still passes and it scores at least as high).
- **Leaning a Matter vehicle:** setting the chassis' angular velocity alone does nothing while its wheels are attached (the constraints pull it straight back); `bike-trials` turns the whole bike, giving each wheel the velocity of the rotation (ω × r).
