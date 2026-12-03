Last task of the code: the proof-of-play scripts.

Write data/solutions.ts now. A playtest robot replays it through the real game, and the build passes only when it proves the game works (rules §9b). Every other file of the game is already written and shown in the task (in full, except art/).

What to export:
- Games with levels (config.levels > 1), and a winnable single level (a story, a puzzle): `solutions` with a solution for every level from 1 to config.levels. It must actually beat each level.
- Endless games (one level that is never won, score chase): `export const solutions = {};` plus
  `export const demo: DemoSpec = { steps, stat: 'score', min }` — play the core mechanic actively past the opening runway (≥ 4.5 s of game time, steps spanning ≥ 4000 ms, exercising real movement / shooting / jump / pointer actions) so the HUD stat (a numeric hud key, usually score) reaches `min`. Always set `min >= 2` (e.g., `2` for per-pipe/obstacle counters or `50`–`100` for kill/distance score; `min <= 1` is forbidden as trivial), and never rely on passive 0-input distance/time ticks or getting hurt on contact to satisfy `demo`!
  `export const lose: LoseSpec = { steps: [] }` — usually idling is enough: the threats must end the game with a LOST gameOver within 45 s (withinMs, at most 90 000). If idling cannot lose, script bad play that does. Only an endless game with no lives display that truly cannot be lost (idle, sandbox) may export `lose = null`.
- Story games with multiple endings or a bad/losing ending: export `solutions[1]` for the winning path AND `alternates: AlternateSpec[]` (`Array<{ label: string; steps: SolutionStep[]; expect?: 'won' | 'lost' | 'any' }>`, and/or `lose: LoseSpec` if a branch calls `gameOver({ won: false })`) so BOTH winning and losing/alternate branches are verified by replay!
- Read the scene's spawn rules before scripting jumps: if the first gap/rock is N seconds ahead, jump before that. If a hazard can spawn on the player's start X, the scene is wrong (safe runway) — still write a demo that jumps early, but the scene must be fixed for the demo to pass.
- Any game whose HUD shows lives (hearts, shields, health…) also exports a non-null `lose`.
- Import the types: `import type { AlternateSpec, DemoSpec, LoseSpec, SolutionStep } from '@/game/core/types';`. Read the scene code: script the inputs it really listens to (keys, pointer down/up at world positions, holds), with the timings it really uses.

Shape: `import type { SolutionStep } from '@/game/core/types';` then `export const solutions: Record<number, SolutionStep[]> = { 1: [...], 2: [...], ... }` (the object may also be built with code). Optional: `export const replaySeed = '<text>'` chooses the seed this.rng uses during replays.

Each step has `at` = milliseconds of game time from the moment the level's scene is created (the clock pauses with the game):
- `{ at, action, down }`: press (down: true) or release (down: false) left, right, up, down, action1 or action2, like a player holding the key. Always release what you press.
- `{ at, pointer: { x, y, kind } }`: a mouse/touch event at logical WORLD coordinates; kind 'down', 'move' or 'up'. A tap is 'down' then 'up' 40 ms later at the same point. A drag is 'down', several 'move's 16–30 ms apart, then 'up'.
- `{ at, choice }`: answer the next open dialog with a choice id ('' continues a dialog without choices). It waits until a dialog is open.
A level passes when the game calls this.levelComplete for that level (or this.gameOver with won: true on the last level) within the last step's time + 15 seconds.

Turn-based puzzles with deterministic rules (moves on a grid: push, slide, swap, toggle, rotate…): never work the moves out yourself, even for easy levels. Compute them with the game's own rules class, exactly as examples/grid-puzzle/data/solutions.ts does:
- `import { keySteps, solveBfs } from '@/game/core/solver';` and the rules class from ../entities/ and the level data.
- solveBfs({ label: `level ${n}`, start, moves, next, isGoal, key }) returns the shortest move list or throws. `next(state, move)` must return a NEW state (use the class's clone(), then apply the move) or null when the move is impossible or changes nothing. `key(state)` must be equal for equal positions (player and every movable piece). If the class has no clone(), keep the state as the list of moves so far and rebuild the board by replaying them from the start.
- keySteps(moves, { startMs, gapMs }) turns moves into key presses. startMs: after the level's intro (fade-in, deal) has finished. gapMs: longer than the slowest single move in the scene (a slide across the whole board: cells × time per cell) plus its input cooldown, with a margin.
- The scene must use this same class for its moves, so the replay checks the real game.
- check:game imports this file in Node.js and reports a level the solver cannot solve; nothing to prove by hand.

Real-time games (action, physics, pointer, story): write timed steps from the level data, tuning and scene code you can see. Leave generous margins: wait for intro tweens and deals before the first input, space actions so each completes, and for movement games jump early rather than late. Never depend on random values you cannot predict.

Top-down grid games with arcade gravity 0 (Zelda-like, node/portal/combat maps): do **not** invent hold durations. Prefer importing `solveTopDownSteer` / `solveTopDownSteerLose` (or `solveTopDownGrid` / `solveTopDownLose`) from `@/game/core/solver` and computing steps from `LEVELS[].grid` + `TUNING.player.speed` + `TUNING.player.diagonalFactor` + `TUNING.world.tileSize`. Path speed when both axes are held is `speed * diagonalFactor * √2` (≈ `speed` when diagonalFactor is 1/√2) — never treat the per-axis component as the path speed. If this call still runs for such a game, write that computed form; the pipeline may overwrite the file with the same approach.

The file is imported in Node.js: plain TypeScript only, and it must not import Phaser or any file that imports Phaser (rules classes in entities/ must be plain TypeScript for this).

Write only data/solutions.ts in this call.
---USER---
{{task}}
