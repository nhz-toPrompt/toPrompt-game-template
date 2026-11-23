# Local game generator (test bench)

Turns a game prompt into a working game on this template's locked foundation, then measures how often that works.
It is a test bench for toPrompt's future `GAME` pipeline: every step is written to be ported as a LangGraph node.

## Setup

Create `.env.generator` in the repo root (git-ignored; values are never printed or logged):

```
ANTHROPIC_API_KEY=…
TP_MODEL_SONNET=<the Sonnet 4.6 model id toPrompt uses in production>
TP_MODEL_HAIKU=<the Haiku 4.5 model id toPrompt uses in production>
```

The generator never guesses model ids and exits with a clear message if any of the three is missing.
Check the wiring with one tiny call per model: `pnpm gen:llm-check`.

## Run

### In the browser (easiest)

```bash
pnpm gen:ui        # → http://127.0.0.1:4600
```

- **New game:** paste any prompt (no shell quoting), press Generate. Triage questions appear as a form (defaults pre-selected).
- **Live view:** the pipeline (triage → plan → config → code → checks → fixer → playtest → looks → result) with per-step time,
  the same log lines as the terminal, cost by step, files as they are written, every check error per round and what each
  fix round changed (and whether it was undone), smoke checks and level replays, the looks review (scores, problems,
  gameplay screenshots before and after the art fix), screenshots, and every AI call (tokens, cost, raw request/response JSON).
- **Stop run:** cancels the AI call in flight and kills running checks/playtests; the run ends as `cancelled`.
- **Build anyway:** on a run triage marked unsupported, starts a new run of the same prompt that overrides the verdict;
  the plan builds the closest single-player 2D version and lists what it changed in its choices (CLI: `--force`).
- **Play:** starts the generated game's dev server on a free port and embeds it (or open it in a new tab).
- **History:** every run in `runs/` (including CLI and gen:test runs), rebuilt from its saved `events.jsonl`.

Local only (binds 127.0.0.1); the API key never reaches the page. Ctrl+C stops the UI and any game previews.

### In the terminal

```bash
pnpm gen "A cat jumps across rooftops collecting fish. 3 levels."   # one run, live output
pnpm gen "…" --answers '{"q1":"Endless"}' --screens --keep        # preset answers, start-screen PNG, keep node_modules
pnpm gen "…" --no-playtest                                         # stop after checks (status "compiles")
pnpm gen --prompt-file my-prompt.md --screens --keep                 # long prompts with quotes: put them in a file
pnpm gen "…" --force                                              # build even if triage says unsupported
pnpm gen:test --label baseline                                     # the whole test set (30 builds + 3 triage cases); stops on the first failed build
pnpm gen:test --label baseline --keep-going                        # … run every build even after failures
pnpm gen:test --ids rooftop-cat,gem-match --concurrency 1 --budget 10
pnpm gen:test --style physics --label physics-only
```

Limits: $8 per run (status `cost_cap`), `--budget` per test-set run (default $60; no new runs start after it).
`gen:test` stops on the first failed build by default: no new builds start, running builds finish, and the summary says
which build stopped it and why (`--keep-going` runs everything). Playtests of concurrent runs take turns, so frame-rate
measurements never compete for the CPU; the AI steps of other runs keep going meanwhile.
In single-run mode triage questions are asked in the terminal (Enter = default).

## The flow

| # | Step | Model | File | Future LangGraph node |
|---|---|---|---|---|
| ① | Triage: supported? style? clear? ≤3 questions with defaults, add-ons | Haiku | `steps/triage.ts`, `prompts/triage.md` | `triage_game` (pause point when questions are returned) |
| ② | Game plan: config + design + files + choices (streamed) | Sonnet | `steps/plan.ts`, `prompts/plan.md` | `plan_game` (locked spec, like `plan_features`) |
| ③ | Config: run app, `game.config.ts` from the plan, stub Boot, `defineGame` validation, optional start-screen PNG | none | `steps/config.ts` | `emit_game_config` + sandbox scaffold (start screen visible early) |
| ④ | Code: art + data → entities → scenes → level solutions (3–5 calls, shared cached prefix; a call that leaves out planned files gets one follow-up for just those) | Sonnet | `steps/code.ts`, `prompts/code-*.md` | `generate_game_art_data`, `generate_game_entities`, `generate_game_scenes`, `generate_game_solutions` |
| ⑤ | Checks: restore locked files, `tsc --noEmit`, `check:game --json` | none | `steps/checks.ts` | `game_checks` (+ restore from `foundation.lock.json`) |
| ⑥ | Fixer: static rounds Haiku, Haiku, Sonnet (a round that adds errors is undone); runtime rounds Sonnet (≤2), with per-input replay traces | Haiku → Sonnet | `steps/fixer.ts`, `prompts/fix.md` | like `validate_and_fix` (deterministic first, Haiku, Sonnet fallback) |
| ⑦ | Playtest: dev server → smoke `normal` → replay every level solution | none | `steps/playtest.ts` (uses `pnpm smoke`, `pnpm replay`) | the convergence gate after delivery |
| ⑦b | Looks: an art director reviews 2 gameplay screenshots from the smoke test against rules §8b and the plan's art direction (scores /20 + concrete problems); if anything is major or scores ≤ 3, one art-fix call redraws art/ (scenes/entities only for layers, scale, particles), then checks + playtest again. Kept only if every proof still passes and a second review scores at least as high; otherwise the verified files are put back. Never changes the playable verdict. `--no-looks` / UI checkbox turns it off (~$0.30 when it fixes) | Sonnet (vision) | `steps/looks.ts`, `prompts/looks-*.md` | a node after the playtest gate, with an undo edge |
| ⑧ | Report: `runs/<id>/report.json` | none | `run.ts` | final state / `project_traces` |

Porting rules the code already follows:

- Every step is `async function step(input, ctx): Promise<output>` with typed input/output (`schemas.ts` = future state annotation).
- Steps read/write only the in-memory `Workspace` (`generatedFiles`); `run.ts` flushes it to `runs/<id>/app` for ⑤ and ⑦.
  Deleted paths are tombstones (`Workspace.deleted`), like `sweptFilePaths`.
- Progress goes through `ctx.emit(event, payload)` with the builder's SSE names: `nodeProgress`, `fileGenerated`, `costUpdate`, `stage` (↔ `postGenStage`).
- Every LLM call goes through `llm.ts` (one wrapper: forced tool use + zod validation + one retry with the errors, prompt caching,
  cost via `pricing.ts`, logs). In toPrompt this becomes the tracked wrapper that bills the user and enforces the cost cap.
  Streamed tool input is parsed once at the end (raw control characters inside strings are repaired; invalid JSON becomes the
  retry, never a crash).
- The fixer's `write_files` has a `notes` field before the files: diagnosis goes there, not into code comments. (Code calls
  have no notes field: there the model used it to hand-simulate levels, 2–3× the time and cost.) Files over 60 KB are
  rejected; a path written twice in one reply keeps its last version.
- Prompts live only in `prompts/*.md` (`---USER---` splits the static system part from the user template).

Caching: the code and fixer calls share one system prefix — `GAME_TEMPLATE_RULES.md` → `code-common.md` + the full example
game of the same style → the plan JSON — so calls 2–4 and the fixer read it from the cache (check `cache_read_input_tokens` in
the call logs).

## Statuses

`playable` (⑦ passed) · `compiles` (`--no-playtest`, checks passed — never called playable) · `failed` (with the failed step)
· `unsupported` (triage) · `cost_cap` · `cancelled` (Stop in the UI) · `error` (exception; the step is recorded). Every run keeps its folder.

## Reading a run folder: `runs/<id>/`

| File | What |
|---|---|
| `report.json` | status, failed step, firstTry, fixer rounds, error rules seen, locked files restored, cost per step, times, choices, playtest numbers |
| `plan.json` | the full game plan |
| `calls/NN-<step>.json` | every request (system, user, tool schema) and response (content, usage, stop reason) — how prompts get improved |
| `events.jsonl` | the event stream with timestamps |
| `smoke-r<N>.json`, `replay-r<N>.json` | playtest reports per round (`r looks` = the re-test after the art fix) |
| `shots/r<N>/look-1.jpg`, `look-2.jpg` | gameplay screenshots the looks review saw |
| `start-screen.png` | with `--screens` |
| `app/` | the generated app (source kept; `node_modules`/`.next` removed unless `--keep`) |

Re-run a kept app by hand: `cd runs/<id>/app && pnpm install --offline && pnpm dev`.

## The summary: `runs/summary-<label>-<timestamp>.md` / `.json`

Per style and overall: first-try %, after-fixes %, the ≥80% gate per style, average/max cost, average `t_startScreen` and
`t_playable`, average fixer rounds, triage style match; every run with its folder; the top 10 failure causes (check rule,
TypeScript error code, or runtime/replay failure) with run ids; locked-file restores; the triage extras; spend and wall time.

## Adding test cases

Append to `testset/prompts.json`: `{ "id", "style", "prompt", "answers"?, "notes"? }` (style = what triage should say).
Triage-only cases add `"triageOnly": true` and `"expect": { "supported"?, "clarity"?, "offerMatches"? }`.
Never edit a prompt to make it pass, special-case an id, or weaken a check, smoke bar or the replay rule.

## Proof of play (what "playable" means)

`playable` = the smoke test passed **and** the robot proved the game works by replaying `src/game/data/solutions.ts`
through the real input path on the game clock (rules §9b; check:game R14/R15 reject a missing or malformed file first):

| Game | Must export | Proves |
|---|---|---|
| levels > 1, or a winnable single level | `solutions[n]` for every level | every level can be beaten |
| endless (one level, no `solutions[1]`) | `demo = { steps, stat: 'score', min }` and `lose = { steps }` | the core mechanic raises the score; the game can be lost |
| HUD shows lives (hearts, shields, health…) | a non-null `lose` | the game can be lost |

An endless game without a lives display that truly cannot be lost (idle, sandbox) may export `lose = null`; the report
shows it as "declared cannot be lost". Running, rendering and 60 fps alone never make a run playable (an endless game
whose planets stalled before the capture ring passed the old smoke-only check; its demo now fails with "score stayed at
0" and its lose script with "the game could not be lost").

Solutions are written in the last code call, when the rules, levels and scenes exist. Turn-based puzzles compute them
with `core/solver` (`solveBfs` over the game's own rules class). The playtest replays every level, the demo and the
lose script; physics games get 3 attempts, others 1. A failed replay returns a per-input trace (HUD stats + sprite
positions) for the fixer. `pnpm replay` runs the same check by hand on any app.
