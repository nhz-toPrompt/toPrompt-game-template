# Generator reliability loop — status report (paused)

Written 2026-12-02. Loop started 2026-12-01 ~07:09 (run-folder clock), paused 2026-12-02 after the last run (`6ylz`) was stopped.

## Headline (read this first)

- **Nothing in this loop is browser-verified playable.** No run here has a passing browser replay of its levels, and no human or browser session has confirmed any of these builds as playable.
- Every Astro Quest build produced in this loop (`fyfj`, `rb3q`, `epso`, `6ylz`, `xu4v`) passes the smoke test and **fails the replay**.
- Both ice-sokoban builds that reached the end (`89pw`, `ecy7`) fail the checks step.
- The only Astro build that exists as a runnable artifact is the original `20261201-112249-gen-fyfj`, still served on `:3301`. It failed its own replay (level 1-3 timeouts), so it is "runs and renders", not "verified playable".
- `:3300` serves a different game, a Neon Gunner build (`20261201-094458-gen-t1xe`). It is unrelated to Astro.
- The `status: playable` that `report.json` shows for `0s26`, `jk2q` and `t1xe` is the generator's own verdict on other prompts (BMX runner, Lantern Path, Neon Gunner). I have not checked it in a browser.

## 1. Root cause of each failure

| # | Failure | Evidence | Cause |
|---|---|---|---|
| 1 | **Finding A — solution timing** (`fyfj`; `a46c` also timed out) | `ARCHITECTURE_NOTES.md` (verified root cause); `fyfj` replay: 16/16, 22/22 and 24/24 steps fed, all three levels time out | `data/solutions.ts` was LLM-written timed key holds. For diagonal moves the LLM used per-axis velocity (`speed*0.707`) as the path speed and then padded +50%. Level 1's first leg should take ~2.06 s, but the script held 4 s and overshot. |
| 2 | **Finding B — plan-to-level drift** (`fyfj`, `nbv0`) | Notes; `nbv0` errors R16 x7 / R14 / R15 | The plan's `layout` was free prose with no structured geometry. `code-art-data` wrote grids that only roughly matched. The runtime fixer then rewrote `levels.ts` into a different arena. `nbv0` deadlocked: the plan sealed the portal behind walls, the fixer opened one wall, and that broke the R16 exact match. |
| 3 | **Connection deaths** (`uhxv`, `3k8i`, `0gaa`) | `report.failure` = "Connection error." `0gaa` stalled ~130 min of event time before dying. `xu2k` and `txpd` ended "terminated" | Anthropic stream drops and hangs. Before `da19c35` a connection error counted as a failed validation attempt; after it, connection errors are retried without burning attempts. **`b6b1237` added a stream timeout. The hang itself is not fixed upstream.** `xu4v` and `fyfj` end with no `report.json`, stopped mid-fixer. I could not tell from the logs whether they hung, were killed, or lost the connection. |
| 4 | **Fixer `write_files` crash** (`01a8`) | `fix-static-1: invalid output after retry — files: expected array, received undefined` | The model called `write_files` without a `files` array and the strict schema rejected it twice. `133331a` added tool-input normalization and a Sonnet fallback for the fixer. |
| 5 | **Replay game-over from hazard-blind pathing** (`rb3q`, `epso`) | All 3 levels end `game-over (lost)`; `REPLAY:not-completed` x9. `6ylz`, which has the hazard-aware solver, still ends `game-over (lost)` on all three levels. | `solveTopDownGrid` treated only `#` as solid. The solver therefore routed through enemy/hazard tiles (`A`, `E`, `H`), so the open-loop replay ran into aliens and died. `8084fcc` tries `solidChars='#AEH'` first. |
| 6 | **Ice level-4 unsolvable** (`89pw`, `ecy7`) | R14: "level 4: unsolvable… all 102106 (89pw) / 106804 (ecy7) reachable states searched, none is a goal" | The LLM-authored level 4 has no solution under the game's own rules. The BFS proves this exhaustively. The generator reports it but cannot repair it. The fixer rounds ran out (3/3). In `0gaa`, level 5 was "no solution within 2,000,000 states" (too open). |
| 7 | **TS2352** (`89pw`) | `solutions.ts:37` "Conversion of type 'Board' to type '{canMove…}'" | The solutions-gen template cast `Board` to a narrower type directly. Fixed in `8dba7e3`. `ecy7` no longer shows TS2352. |

## 2. Generator changes — `git log 03ccc0c..HEAD` (11 commits)

| Commit | Files |
|---|---|
| `b6b09e0` Generate top-down solutions, validate plan-level geometry | `ARCHITECTURE_NOTES.md`; `generator/level-geometry.ts` (new); `generator/steps/solutions-gen.ts` (new); `generator/run.ts`; `schemas.ts`; `steps/code.ts`, `fixer.ts`, `plan.ts`; `prompts/code-art-data.md`, `code-solutions.md`, `fix.md`, `plan.md` |
| `8c3a094` Reject unsolvable plan grids; pad ragged rows | `steps/plan.ts`; `prompts/plan.md` |
| `4f8dbfa` Harden plan padding, crystal-gated solutions | `level-geometry.ts`; `steps/plan.ts`, `solutions-gen.ts`; `ARCHITECTURE_NOTES.md` |
| `da19c35` Retry Anthropic "Connection error." without burning attempts | `generator/llm.ts` |
| `2a92cf2` Skip continuous solutions when Board/tile-step is planned | `level-geometry.ts`; `steps/solutions-gen.ts`; `prompts/plan.md` |
| `6f9ba03` Separate tile-step Board BFS from continuous solutions | `level-geometry.ts`; `steps/solutions-gen.ts`, `code.ts`; `prompts/code-common.md`, `code-entities.md`, `fix.md` |
| `ef401f6` Architecture notes | `ARCHITECTURE_NOTES.md` |
| `8dba7e3` Fix Board BFS TS2352, collectible walkability, crystalGate, large-file fixer model | `steps/fixer.ts`, `plan.ts`, `solutions-gen.ts`; `prompts/plan.md` |
| `133331a` Harden write_files normalization, fixer Sonnet fallback, plan grid checks | `llm.ts`; `steps/fixer.ts`, `plan.ts`, `code.ts`, `looks.ts`, `solutions-gen.ts`; `level-geometry.ts`; `prompts/fix.md` |
| `b6b1237` Board-BFS comment false positive, stream timeout, multi-heart lose pacing | `level-geometry.ts`; `llm.ts`; `steps/plan.ts`, `solutions-gen.ts` |
| `8084fcc` Hazard-aware continuous solver; keep runtime-fixer solution edits | `steps/solutions-gen.ts`; `run.ts` |

## 3. New deterministic logic

- **SoT geometry:** plan levels carry a structured `grid[]` and `tileSize`. Code must copy them exactly (`schemas.ts`, `level-geometry.ts`).
- **`solutions-gen` step:** `data/solutions.ts` is now generated rather than LLM-written. There are two modes: continuous top-down, and tile-step Board BFS with `keySteps`/`justDown`. An unsolvable level is a hard failure.
- **Pathfinding:** A* over the plan grid for `solveTopDownGrid` (hold durations come from `speed` and `diagonalFactor`), and `solveBfs` for Board games.
- **Plan walkability:** plan-time reachability from `S` to `N`/`P`/`G`/collectibles, with ragged-row padding. Crystal-gated portals are inferred as `C->P`.
- **Hazard-aware `solveTopDownGrid`** (`8084fcc`): tries `solidChars='#AEH'` first and falls back to `#`.
- **Fixer normalization** (`133331a`): `write_files` input normalization, a Sonnet fallback, and a bigger model for large files.
- **Run-loop change** (`8084fcc`): if the runtime fixer edited only `solutions.ts`, solutions are not regenerated over its edit.

## 4. New validation rules

- **R13, R14, R16** (all fire in the data): R14 is "importing `data/solutions.ts` threw", which includes the unsolvable-level check. R16 is exact plan-grid versus `levels.ts` match. I did not re-read the rule sources to confirm R13's exact wording.
- **Plan-to-code checks before playtest:** level count, grid dimensions, and counts of spawn, nodes, portal, enemies and collectibles.
- **Plan-time checks:** plan grids must be walkable and solvable, or the plan is rejected.
- **solutions-gen checks:** the plan is rejected or the check fails when a level is unsolvable. The ice runs show this working (R14 level 4).

## 5. Astro Quest: before and after

| Run | Generator state | Smoke | Replay | Cost | Outcome |
|---|---|---|---|---|---|
| `fyfj` (original) | pre-`03ccc0c..HEAD` | pass (60 fps) | **fail**: L1-3 timeouts | $2.90 | No report. Served on :3301. |
| `rb3q` | partway through the changes | pass | **fail**: all levels game-over (lost) | $1.45 | failed @playtest |
| `epso` | includes hazard-aware solver | pass | **fail**: all levels game-over (lost) | $1.19 | failed @playtest |
| `xu4v` | includes hazard-aware solver | pass | L1 completed; L2-3 timeout; lose check failed (game could not be lost) | $0.87 | no report |
| `6ylz` | includes hazard-aware solver | pass | **fail**: L1-3 game-over (lost) in r0 | $0.76 | **stopped mid-fixer by me** |

Net result: smoke passes, replay fails, **not playable**. The failure mode moved from timeouts (timing) to deaths (hazards). `xu4v` is the only run where a replay level completed, and I have not confirmed it in a browser.

## 6. Other styles — ice-sokoban

| Run | Result |
|---|---|
| `0gaa` | error @fixer, Connection error (R14 level 5, no solution within 2M states) |
| `89pw` | failed @checks: TS2352 plus R14 level 4 unsolvable |
| `ecy7` | failed @checks: TS2352 **cleared**, R14 level 4 unsolvable (**remains**) |

Other styles in the period (not part of the reliability target): BMX runner `0s26` ($1.17), Lantern Path `jk2q` ($1.50) and Neon Gunner `t1xe` ($2.27) have generator status "playable". Two earlier Neon Gunner runs (`xu2k`, `txpd`) were "terminated". All of these are unverified in a browser.

## 7. API cost and time (Dec 1-2)

Cost is the sum of `usd` over `runs/<id>/calls/*.json`. It matches `report.json` `cost.totalUsd` wherever a report exists. **It is a lower bound:** the in-flight fixer stream that I killed in `6ylz` was not recorded.

| Group | Runs | Cost |
|---|---|---|
| Astro Quest (13 folders; 5 are real attempts) | 13 | **$11.81** |
| ice-sokoban | 8 | **$3.08** |
| Other prompts (BMX, Lantern, Neon Gunner x3) | 5 | **$5.30** |
| **Total Dec 1-2** | **26** | **$20.18** |

For context, the 14 earlier runs (Nov 23) cost about $10.14, so the whole effort is ~$30.3. That earlier figure comes from a quick sum of the `calls` folders.

**Time:** active run time is about 7 h 40 min (union of run intervals from `events.jsonl`; some runs overlapped in pairs). The sum of per-run time is 8.6 h. Elapsed wall clock was ~26 h, from Dec 1 07:09 to Dec 2 ~09:14, including idle gaps. One run (`0gaa`) alone logged ~130 min before it died.

### Every run folder

| Run | Style/prompt | Status | Step | Cost | Min |
|---|---|---|---|---|---|
| 20261201-070950-gen-0s26 | BMX runner | playable* | — | $1.174 | 14.1 |
| 20261201-091203-gen-jk2q | Lantern Path | playable* | — | $1.501 | 17.6 |
| 20261201-093559-gen-xu2k | Neon Gunner | error | code | $0.123 | 3.5 |
| 20261201-093943-gen-txpd | Neon Gunner | error | code | $0.227 | 4.8 |
| 20261201-094458-gen-t1xe | Neon Gunner | playable* | — | $2.271 | 41.1 |
| 20261201-112249-gen-fyfj | Astro | no report (replay failed r1) | playtest | $2.901 | 47.0 |
| 20261201-125116-gen-nbv0 | Astro | failed | checks | $1.132 | 14.5 |
| 20261201-125116-ice-sokoban-2mj2 | ice | error | plan | $0.330 | 4.4 |
| 20261201-130704-gen-uhxv | Astro | error | code | $0.141 | 2.2 |
| 20261201-130704-ice-sokoban-3k8i | ice | error | code | $0.089 | 2.2 |
| 20261201-130758-gen-o1q5 | Astro | aborted at triage | — | $0.004 | 0.1 |
| 20261201-130759-ice-sokoban-76gd | ice | aborted | — | $0.003 | 1.5 |
| 20261201-130926-gen-8z9m | Astro | aborted | — | $0.004 | 0.2 |
| 20261201-131005-gen-a46c | Astro | failed | playtest | $2.442 | 39.6 |
| 20261201-131006-gen-6675 | Astro | aborted | — | $0.004 | 0.1 |
| 20261201-135023-ice-sokoban-pkhm | ice | aborted (no calls) | — | $0 | 0 |
| 20261201-135033-ice-sokoban-0gaa | ice | error | fixer | $0.734 | 129.7 |
| 20261201-135221-gen-942h | Astro | aborted (no calls) | — | $0 | 0 |
| 20261201-135223-ice-sokoban-moog | ice | aborted | — | $0.003 | 0.0 |
| 20261202-062641-gen-01a8 | Astro | error | fixer | $0.911 | 13.6 |
| 20261202-062641-ice-sokoban-89pw | ice | failed | checks | $0.815 | 9.4 |
| 20261202-064148-gen-rb3q | Astro | failed | playtest | $1.451 | 22.2 |
| 20261202-064148-ice-sokoban-ecy7 | ice | failed | checks | $1.104 | 22.4 |
| 20261202-064519-gen-xu4v | Astro | no report (replay failed r1) | playtest | $0.870 | 20.2 |
| 20261202-072523-gen-epso | Astro | failed | playtest | $1.186 | 95.8 |
| 20261202-090207-gen-6ylz | Astro | **stopped by me** mid runtime-fixer r1 | playtest | $0.761 | 12.0 |

\* Generator's own verdict, not browser-verified.

## 8. Remaining limitations

- Hazard-aware pathing landed (`8084fcc`), but the replay still dies on level 1 in `6ylz` r0. The root cause of that death is not yet established. Candidates are enemy movement, projectiles, spawn adjacency, or open-loop timing against live enemies.
- Ice level 4 is unsolvable and the generator cannot repair it within the fixer rounds. Level 5 can also be too open (`0gaa`).
- **No browser-verified playable build exists.** The only Astro artifact (`fyfj` on :3301) failed its own replay.
- Anthropic stream hangs and connection drops still kill runs (`0gaa`, `uhxv`, `3k8i`). A timeout and retry exist, but the root cause is upstream. Some runs (`fyfj`, `xu4v`) ended with no report, so I cannot say why.
- Cost accounting does not capture the call in flight when a run is killed.
- Working tree has untracked `generator/.t-review.ts` and `.claude/`. They are not part of this report.

## Next step (only if you want verification later)

Smallest step: open `runs/20261202-090207-gen-6ylz/app` (or `xu4v`, the one with a level-1 completion) in a browser and hand-play Astro Quest level 1. That settles whether the game is playable or the replay driver is the failing part. It costs $0 and is about 10 minutes. If a human can complete level 1, the problem is the open-loop replay and its enemy handling, and the next fix is a closed-loop or enemy-aware replay. If a human cannot, the game itself is broken and needs another generation attempt.
