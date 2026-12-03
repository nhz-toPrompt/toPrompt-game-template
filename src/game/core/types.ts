/**
 * Shared game types. LOCKED — part of the foundation.
 * No Phaser import: the React shell imports this file.
 */
export type GameStatus = 'loading' | 'menu' | 'playing' | 'paused' | 'levelcomplete' | 'gameover';
export type Action = 'left' | 'right' | 'up' | 'down' | 'action1' | 'action2' | 'pause';
export type Quality = 'high' | 'low';
export type RendererKind = 'webgl' | 'canvas';
export type Stats = Record<string, string | number>;
/** The seeded random generator type (this.rng). Defined in ./rng; re-exported here because game code looks for it here. */
export type { Rng } from './rng';

export interface GameOverPayload {
  score: number;
  won: boolean;
  stats?: Stats;
  /** Filled in by BaseScene.gameOver after saving the score — games don't set these. */
  rank?: number | null;
  isBest?: boolean;
  at?: number;
}
export interface LevelCompletePayload { level: number; score: number; stats?: Stats }
export interface DialogPayload {
  id: string;
  speaker?: string;
  text: string;
  choices?: { id: string; label: string }[];
}

/** Every event and its payload. `void` = no payload. */
export type GameEvents = {
  // game → shell
  'ready': { renderer: RendererKind };
  'stat': { key: string; value: string | number };
  'game-over': GameOverPayload;
  'level-complete': LevelCompletePayload;
  'dialog': DialogPayload;
  'toast': { text: string };
  'quality-changed': Quality;
  // shell → game
  'start-game': void;
  'restart-game': void;
  'next-level': void;
  'toggle-pause': boolean;   // true = paused
  'toggle-mute': boolean;    // true = muted
  'dialog-choice': { id: string; choiceId?: string };
  'touch-input': { action: Action; down: boolean };
  'set-mode': 'daily' | 'endless';  // sent before 'start-game' when features.dailyChallenge
  // dev/test (__GAME_DEBUG__.startLevel / replay): start the start scene at this level
  'start-level': { level: number; seed?: string | null };
  // shell-internal (mirrored to __GAME_DEBUG__.status)
  'status': GameStatus;
};

/**
 * Declarative closed-loop top-down navigation/combat specification for __GAME_DEBUG__.replay.
 * Serializable JSON (safe for Playwright page.evaluate and Node R14 validation).
 */
export interface TopDownSteerSpec {
  mode: 'win' | 'lose';
  grid: string[];
  tileSize: number;
  speed: number;
  diagonalFactor?: number;
  solidChars?: string;
  objectiveChars?: string[];
  interactChars?: string;
  interactAction?: Action;
  hazardChars?: string;
  fireAction?: Action;
  timeoutMs?: number;
}

/**
 * One timed input of a level solution (src/game/data/solutions.ts), replayed by __GAME_DEBUG__.replay.
 * `at` = ms of game time from the level start.
 *  - action: pressed/released through the same path as the on-screen touch controls
 *  - pointer: logical WORLD coordinates (converted to a real mouse event on the canvas)
 *  - choice: answers the next open dialog with this choice id ('' = continue a dialog without choices)
 *  - steer: closed-loop state-aware steering/combat controller using live scene telemetry
 */
export type SolutionStep =
  | { at: number; action: Action; down: boolean }
  | { at: number; pointer: { x: number; y: number; kind: 'down' | 'move' | 'up' } }
  | { at: number; choice: string }
  | { at: number; steer: TopDownSteerSpec };

/** data/solutions.ts `demo` (endless games, R15): steps that raise a numeric HUD stat to at least `min` through real input. */
export interface DemoSpec { steps: SolutionStep[]; stat: string; min: number }

/**
 * data/solutions.ts `lose` (R15): steps (often none: idling) after which the game ends in a LOST game over within
 * `withinMs` (default 45 000, at most 90 000) of the last step. Required for games that show lives and for endless games;
 * an endless game without lives that truly cannot be lost (idle, sandbox) exports `lose = null`.
 */
export interface LoseSpec { steps: SolutionStep[]; withinMs?: number }

/** Optional alternate / branch proof (e.g. story losing/alternate ending). */
export interface AlternateSpec {
  label?: string;
  steps: SolutionStep[];
  expect?: 'won' | 'lost' | 'any';
  withinMs?: number;
}
