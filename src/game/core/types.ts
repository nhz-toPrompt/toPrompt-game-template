/**
 * Shared game types. LOCKED — part of the foundation.
 * No Phaser import: the React shell imports this file.
 */
export type GameStatus = 'loading' | 'menu' | 'playing' | 'paused' | 'levelcomplete' | 'gameover';
export type Action = 'left' | 'right' | 'up' | 'down' | 'action1' | 'action2' | 'pause';
export type Quality = 'high' | 'low';
export type RendererKind = 'webgl' | 'canvas';
export type Stats = Record<string, string | number>;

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
  // shell-internal (mirrored to __GAME_DEBUG__.status)
  'status': GameStatus;
};
