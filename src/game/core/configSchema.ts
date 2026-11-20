/**
 * game.config schema + defineGame(). LOCKED.
 * No Phaser import: the React shell and the server layout import this file.
 */
import { z } from 'zod';

const Hex = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'must be a hex colour like "#1a2b3c"');

export const HudItem = z.object({
  key: z.string().min(1),                // matches EventBus 'stat' key
  label: z.string(),
  format: z.enum(['number', 'time', 'hearts', 'bar', 'text']).default('number'),
  max: z.number().positive().optional(), // for hearts/bar
});

export const GameConfigSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, 'must be lowercase letters, digits and dashes'), // storage namespace
  title: z.string().min(1),
  tagline: z.string().optional(),
  style: z.enum(['action', 'physics', 'grid', 'pointer', 'story']),
  orientation: z.enum(['landscape', 'portrait']),
  pixelArt: z.boolean().default(false),
  physics: z.discriminatedUnion('engine', [
    z.object({ engine: z.literal('arcade'), gravityY: z.number().default(0) }),
    z.object({ engine: z.literal('matter'), gravityY: z.number().default(1) }),
    z.object({ engine: z.literal('none') }),
  ]),
  controls: z.object({
    scheme: z.enum(['dpad', 'dpad+1', 'dpad+2', 'pointer', 'swipe', 'none']),
    hint: z.string(),                    // shown on the start screen, e.g. "←→ move · Space jump"
    touchHint: z.string().optional(),    // shown instead of `hint` on touch devices, e.g. "◀ ▶ move · Ⓐ jump"
  }),
  hud: z.array(HudItem).max(6),
  startScene: z.string().min(1),         // key of the first gameplay scene
  levels: z.number().int().min(1).default(1),
  theme: z.object({
    background: Hex,
    primary: Hex,
    accent: Hex,
    text: Hex,
    font: z.enum(['sans', 'mono', 'rounded', 'pixel']).default('sans'),
  }),
  features: z.object({
    localLeaderboard: z.boolean().default(true),
    dailyChallenge: z.boolean().default(false),   // uses seeded rng; online board comes with add-ons later
  }).default({}),
  addons: z.array(z.enum(['leaderboard', 'daily', 'cloudSave', 'accounts'])).default([]), // reserved; ignored for now
});

export type GameConfig = z.infer<typeof GameConfigSchema>;
export type GameConfigInput = z.input<typeof GameConfigSchema>;

export function defineGame(input: GameConfigInput): GameConfig {
  const parsed = GameConfigSchema.safeParse(input);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new Error(`[game.config] invalid config — ${msg}`);
  }
  return parsed.data;
}

/** Logical game size. All game code works in these units. */
export function gameSize(cfg: Pick<GameConfig, 'orientation'>) {
  return cfg.orientation === 'landscape' ? { width: 1280, height: 720 } : { width: 720, height: 1280 };
}
