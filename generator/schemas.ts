/**
 * Typed contracts between generator steps (zod v4 → JSON Schema for tool use).
 * When ported, these become the LangGraph state annotation fields for the GAME graph.
 */
import { z } from 'zod/v4';

export const STYLES = ['action', 'physics', 'grid', 'pointer', 'story'] as const;
export const ADDONS = ['leaderboard', 'daily', 'cloudSave', 'accounts'] as const;
export const ACTIONS = ['left', 'right', 'up', 'down', 'action1', 'action2', 'pause'] as const;
export const ART_METHODS = ['fromCanvas', 'spritesheetFromCanvas', 'fromSVG', 'fromGraphics', 'gradientTexture', 'starfield', 'fromPixels', 'spritesheetFromPixels'] as const;
export const ART_ROLES = ['player', 'enemy', 'hazard', 'pickup', 'terrain', 'background', 'prop', 'effect', 'ui'] as const;

// ── ① Triage ─────────────────────────────────────────────────────────────────
export const TriageQuestion = z.object({
  id: z.string().describe('short id, e.g. "q1"'),
  question: z.string(),
  options: z.array(z.string()).min(2).max(5),
  default: z.string().describe('must be one of options'),
});

export const TriageResult = z.object({
  supported: z.boolean(),
  reason: z.string().optional().describe('when not supported: why, in one sentence'),
  offer: z.string().optional().describe('when not supported: the closest single-player 2D version'),
  style: z.enum(STYLES),
  clarity: z.enum(['clear', 'vague']),
  questions: z.array(TriageQuestion).max(3),
  addons: z.array(z.enum(ADDONS)),
});
export type TriageResult = z.infer<typeof TriageResult>;

// ── ② Game plan ───────────────────────────────────────────────────────────────
const Hex = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);

/** Mirrors core/configSchema.ts GameConfigSchema (zod v3); ③ re-validates with the real defineGame. */
export const PlanConfig = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1),
  tagline: z.string(),
  style: z.enum(STYLES),
  orientation: z.enum(['landscape', 'portrait']),
  pixelArt: z.boolean(),
  physics: z.union([
    z.object({ engine: z.literal('arcade'), gravityY: z.number() }),
    z.object({
      engine: z.literal('matter'),
      gravityY: z.number().min(-5).max(5).describe('Matter gravity scale (~1 = Earth gravity, typical 0.5–2.5; NEVER Arcade px/s² values like 1000)'),
    }),
    z.object({ engine: z.literal('none') }),
  ]),
  controls: z.object({
    scheme: z.enum(['dpad', 'dpad+1', 'dpad+2', 'pointer', 'swipe', 'none']),
    hint: z.string(),
    touchHint: z.string(),
  }),
  hud: z.array(z.object({
    key: z.string().min(1),
    label: z.string(),
    format: z.enum(['number', 'time', 'hearts', 'bar', 'text']),
    max: z.number().positive().optional(),
  })).max(6),
  startScene: z.string().min(1),
  levels: z.number().int().min(1),
  theme: z.object({ background: Hex, primary: Hex, accent: Hex, text: Hex, font: z.enum(['sans', 'mono', 'rounded', 'pixel']) }),
  features: z.object({ localLeaderboard: z.boolean(), dailyChallenge: z.boolean() }),
  addons: z.array(z.enum(ADDONS)),
});
export type PlanConfig = z.infer<typeof PlanConfig>;

export const PlanFile = z.object({
  path: z.string().describe('relative to src/game/, e.g. "scenes/GameScene.ts"'),
  purpose: z.string(),
  exports: z.array(z.string()),
});

export const GamePlan = z.object({
  config: PlanConfig,
  design: z.object({
    coreLoop: z.string(),
    entities: z.array(z.object({ name: z.string(), role: z.string(), behaviour: z.string() })),
    content: z.object({
      levels: z.array(z.object({
        n: z.number().int().min(1),
        name: z.string(),
        goal: z.string(),
        layout: z.string().describe('human-readable description (counts, feel); must agree with grid when grid is set'),
        /** Exact char grid copied into data/levels.ts — single source of truth for tile games. */
        grid: z.array(z.string().min(1)).min(1).optional()
          .describe('row strings of equal length; # wall, . floor, S spawn, and game markers (N/P/C/A/…); required for tile-grid action/grid games'),
        tileSize: z.number().positive().optional().describe('logical px per tile; must match TUNING.world.tileSize'),
      })).default([]).describe('hand-made levels; empty for endless games'),
      endless: z.string().optional().describe('rules for endless games (no hand-made levels)'),
    }),
    scoring: z.string(),
    difficulty: z.string(),
    feel: z.array(z.object({ moment: z.string(), fx: z.string(), sound: z.string() })),
    art: z.object({
      style: z.string().describe('one sentence: the look and mood, e.g. "Sunny desert canyon, shaded vector art, warm sand against a teal sky"'),
      palette: z.array(Hex).min(4).max(10).describe('the base colours; shades come from art.tone / art.mix'),
      light: z.string().describe('where the light comes from and how solid objects are shaded (gradient, rim, highlight, contact shadow)'),
      layers: z.array(z.string()).describe('back to front, what is drawn behind and around the playfield and its parallax scroll factor, e.g. "sky gradient with sun (0)", "far mesas mixed toward the sky (0.2)"'),
      sprites: z.array(z.object({
        key: z.string(),
        role: z.enum(ART_ROLES),
        method: z.enum(ART_METHODS),
        w: z.number().positive().describe('displayed width in logical px'),
        h: z.number().positive().describe('displayed height in logical px'),
        frames: z.number().int().min(1).optional().describe('animation frames (spritesheet methods)'),
        description: z.string().describe('the parts it is drawn from, their colours and shading'),
      })),
    }),
  }),
  scenes: z.array(z.object({ key: z.string(), file: z.string(), role: z.string() })).min(2),
  files: z.array(PlanFile).min(3),
  choices: z.array(z.string()).describe('decisions the AI made that the user did not specify, plain English'),
  solutionsRequired: z.boolean(),
});
export type GamePlan = z.infer<typeof GamePlan>;

// ── ④/⑥ File writes ───────────────────────────────────────────────────────────
export const FileWrite = z.object({
  path: z.string().describe('relative to src/game/, e.g. "entities/Player.ts"'),
  content: z.string(),
});
export type FileWrite = z.infer<typeof FileWrite>;
/** Code calls: files only. (A notes field here made code calls 2–3× slower and costlier: the model used it to
 *  hand-simulate levels the solver checks anyway — 53 KB of notes for 15 KB of files in one call.) */
export const WriteFiles = z.object({ files: z.array(FileWrite).min(1) });
export type WriteFiles = z.infer<typeof WriteFiles>;

/** Fixer calls: notes first, so diagnosis happens there and not in the files (a runtime fix once wrote a 102 KB
 *  solutions.ts of comment-reasoning and duplicated modules). */
export const FixWriteFiles = z.object({
  notes: z.string().optional().describe('Diagnose here first: what is wrong, the evidence (errors, trace), and the smallest change. Never put this reasoning in code comments.'),
  files: z.array(FileWrite).min(1),
});
export type FixWriteFiles = z.infer<typeof FixWriteFiles>;

// ── ⑦b Looks review (vision) ─────────────────────────────────────────────────
const Score = z.number().int().min(1).max(5);
export const LooksScores = z.object({
  readability: Score.describe('player, hazards and pickups recognisable and easy to find at a glance'),
  craft: Score.describe('objects built from parts, shaded toward one light, clean edges; no blobs, placeholder boxes or stray pixels'),
  depth: Score.describe('layered background, detailed ground, the composition fills the screen'),
  cohesion: Score.describe('one palette and light direction; fits the setting and mood of the request'),
});
export type LooksScores = z.infer<typeof LooksScores>;
export const LooksReview = z.object({
  summary: z.string().describe('one or two sentences: how the game looks overall'),
  scores: LooksScores,
  problems: z.array(z.object({
    severity: z.enum(['major', 'minor']),
    target: z.string().describe('a texture key from the plan, or "background", "ground" or "composition"'),
    issue: z.string().describe('where it is ("Screenshot 2, bottom right: …") and what is wrong there'),
    fix: z.string().describe('the concrete change: parts to add, colours, shading, sizes in logical px, positions'),
  })).max(8).describe('most important first; only what the screenshots show'),
});
export type LooksReview = z.infer<typeof LooksReview>;

// ── ⑤ Checks ──────────────────────────────────────────────────────────────────
export const CheckError = z.object({
  file: z.string(),
  line: z.number(),
  rule: z.string().describe('check-game rule (R1…R14) or TS error code (TS2304…)'),
  message: z.string(),
});
export type CheckError = z.infer<typeof CheckError>;

// ── Level solutions (src/game/data/solutions.ts) ─────────────────────────────
export const TopDownSteerSpec = z.object({
  mode: z.enum(['win', 'lose']),
  grid: z.array(z.string().min(1)).min(1),
  tileSize: z.number().positive(),
  speed: z.number().positive(),
  diagonalFactor: z.number().positive().optional(),
  solidChars: z.string().optional(),
  objectiveChars: z.array(z.string()).optional(),
  interactChars: z.string().optional(),
  interactAction: z.enum(ACTIONS).optional(),
  hazardChars: z.string().optional(),
  fireAction: z.enum(ACTIONS).optional(),
  timeoutMs: z.number().positive().optional(),
});

export const SolutionStep = z.union([
  z.object({ at: z.number(), action: z.enum(ACTIONS), down: z.boolean() }),
  z.object({ at: z.number(), pointer: z.object({ x: z.number(), y: z.number(), kind: z.enum(['down', 'move', 'up']) }) }),
  z.object({ at: z.number(), choice: z.string() }),
  z.object({ at: z.number(), steer: TopDownSteerSpec }),
]);
export type SolutionStep = z.infer<typeof SolutionStep>;

/** JSON Schema for a tool's input_schema (strips the $schema key the API doesn't need). */
export function toolSchema(schema: z.ZodType): Record<string, unknown> {
  const js = z.toJSONSchema(schema, { target: 'draft-7' }) as Record<string, unknown>;
  delete js.$schema;
  return js;
}
