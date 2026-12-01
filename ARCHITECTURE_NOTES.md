# Game-generation reliability — architecture notes (Astro Quest findings)

## Pipeline (existing)

```
triage → plan → config → code (art/data → entities → scenes → solutions)
      → checks ⇄ static fixer → playtest ⇄ runtime fixer → looks → report
```

Artifacts live in `runs/<id>/`. Editable game code is only under `src/game/{scenes,entities,data,art}/`; `core/` is locked.

## Verified root causes (Astro Quest `20261201-112249-gen-fyfj`)

### Finding A — wrong solution durations

`data/solutions.ts` was LLM-authored timed key holds. For diagonal moves it treated **per-axis** velocity (`speed * 0.707 ≈ 155`) as **path** speed, then padded +50%.

Real path speed with `diagonalFactor ≈ 1/√2` is `speed` (220). Level 1 first leg ≈ 452 px → **~2.06 s**; script held **4 s** and overshot to ~(718, 83). Replay timed out with nodes never activated at the right place.

This is systemic: any real-time top-down game gets guessed timings.

### Finding B — plan ↔ levels drift

- Plan Level 1: nodes `(5,5)`, `(14,8)`; portal `(10,7)`; start `(2,7)` (tile coords in prose).
- `code-art-data` wrote grids that only roughly matched (e.g. one node at `(5,5)`, portal elsewhere).
- Runtime fixer then **rewrote** `levels.ts` into a different open arena (nodes at col6/row2 etc.) and re-guessed solutions — **away from the approved plan**.

There is no structured geometry in the plan schema (`layout` is free prose) and no plan-to-code check before playtest.

## Proposed changes (smallest robust set)

1. **SSOT geometry** — Plan levels may carry structured `grid[]` + `tileSize`. Tile-based action/grid plans should emit exact grids; `levels.ts` must copy them. Prose `layout` remains for humans/art.

2. **Deterministic solutions (two modes)** —
   - **Continuous** velocity top-down: `solveTopDownGrid` (A* + hold durations from speed / diagonalFactor).
   - **Tile-step / Board / tweenMs**: `solveBfs` + `keySteps`; player must use `justDown` (not axis buffering). Never apply continuous holds to Board games — that caused Astro Quest timeouts after a “successful” solutions-gen.
   Unsolvable → hard fail, no fake success. Platformer/physics/story keep LLM or existing patterns.

3. **Plan-to-code validation** — Before playtest: level count, grid dims, spawn/nodes/portal/enemy/collectible counts (and exact grids when present), walkability of goals. Mismatch → check errors → fixer; **never** rewrite the plan to match bad code.

4. **Fixer** — Full plan level geometry + richer replay traces (expected vs actual). Instruct: preserve plan grids; re-validate; never claim playable if completion fails.

5. **Replay traces** — Snapshot on releases / objective-relevant stats; surface player position clearly for the fixer.

6. **Regenerate solutions after level edits** — If the fixer changes `levels.ts`, re-run deterministic solution generation before the next playtest.

## Follow-up (regen `20261201-125116-gen-nbv0`)

Failure mode: plan L1 sealed the portal behind walls → solutions-gen / R16 reported unsolvable → fixer opened one wall → R16 exact-match failed (code ≠ plan). Deadlock.

Hardening: **plan-time** A* reachability of `N`/`P`/`G`/… from `S` (reject walled-in exits before code); pad ragged ASCII rows; solutions-gen infers `C→P` when crystals gate the portal. Re-runs must pass plan validation with walkable grids, then R16 exact match + browser replay.
