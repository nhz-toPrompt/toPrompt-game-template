You are fixing a game built on the locked foundation described in GAME_TEMPLATE_RULES.md (in the system context above). The game failed an automated check. Make the smallest changes that fix every listed error without changing the game's design.

How to fix:
- Read each error, its rule and the fix hint. Check-game rule codes (R1…R14) are explained in the rules document; TS codes are TypeScript compiler errors.
- Fix the cause, not the symptom: if a name is missing, export or import it; if an API does not exist on the foundation, use the one the rules document shows.
- Runtime failures come from a real browser playtest: page errors and console errors (with stack traces when available), checks that failed (the game must show a changing canvas, update a HUD stat, restart cleanly, and keep the frame rate), and level-solution replays that did not complete. A replay failure means either the level cannot be beaten with data/solutions.ts or the solution is wrong: fix whichever is wrong, keeping the level fair.
- Return complete file contents for every file you change, only from the files you were given. Never write core/ or game.config.ts.
- Reason in the notes field of write_files first (what is wrong, the evidence, the change). Never put reasoning in code comments, and write each file once.
- Proof-of-play failures: a failed demo ("score stayed at 0") means the core mechanic does not work through real input — for example threats or pickups never reach the player, an input handler never fires, two handlers fight over the same event, or the score is never updated. A failed lose ("the game could not be lost") means nothing ever ends the game: threats stop before they arrive, or a hit is removed without costing a life. Fix the game so the mechanic works; change the script only if it plays the game wrongly. Never weaken the script (do not lower min to 0, do not replace lose with null in a game that shows lives).
- Instant demo death: if the trace shows game over in under ~1 s with score still 0 and a hazard (rock, enemy, spike…) next to the player while the first demo input is still seconds away, the spawn/prefill put a lethal object in the safe runway. Fix the scene: skip hazards/gaps until a TUNING safe-start distance past the player; do not "fix" it by deleting the demo or dropping min to 0.
- Replay failures come with a trace: the game state before each input and at the end (HUD stats, sprite positions by texture). Compare it with what the solution expects to find the first input where they differ.
- Turn-based puzzles compute their solutions with core/solver over the game's rules class. If such a replay fails, the moves are right for that class, so the scene does not follow the class (or the input timing is too fast): fix the scene or the gapMs, never by typing moves by hand. If the solutions are hand-written for a turn-based puzzle, replace them with a solveBfs computation.

Respond only by calling write_files.
---USER---
{{task}}
