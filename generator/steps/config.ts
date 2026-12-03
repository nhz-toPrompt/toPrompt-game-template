/**
 * ③ Config (no AI): create the run app, write game.config.ts from plan.config plus a stub Boot scene,
 * validate it with defineGame, and (with --screens) prove the start screen renders.
 * LangGraph port: deterministic node `emit_game_config` (+ sandbox scaffold); the start screen is the
 * first thing the user sees in the preview, long before the game code exists.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { RunContext } from '../context';
import { launchPlaywrightBrowser } from '../../scripts/browser-profile';
import { exec, startDevServer } from '../proc';
import type { GamePlan } from '../schemas';
import { EDITABLE_DIRS } from '../workspace';

export interface ConfigOutput { configValid: true; screenshot?: string; installMs: number }

/** Repo entries never copied into a run app. */
const EXCLUDE_TOP = new Set(['examples', 'runs', '.next', 'node_modules', '.git', 'generator', 'smoke-artifacts', 'test-results', '.claude', '.turbo', 'tsconfig.tsbuildinfo', 'smoke-report.json']);

export function prepareApp(repoRoot: string, appDir: string): void {
  mkdirSync(appDir, { recursive: true });
  // Copy top-level entries one by one (runs/ lives inside the repo, so the repo can't be copied as a whole).
  for (const name of readdirSync(repoRoot)) {
    if (EXCLUDE_TOP.has(name) || name.startsWith('.env') || name.endsWith('-tmp.mjs')) continue;
    cpSync(join(repoRoot, name), join(appDir, name), {
      recursive: true,
      filter: (src) => {
        const rel = relative(repoRoot, src);
        if (!rel) return true;
        const segs = rel.split(sep);
        if (segs.includes('node_modules')) return false;
        // Repo-level generator unit tests import ../generator/*, which is excluded from run apps.
        if (segs.length === 2 && segs[0] === 'scripts' && segs[1] === 'test-stage0.ts') return false;
        return true;
      },
    });
  }
  for (const d of EDITABLE_DIRS) rmSync(join(appDir, 'src/game', d), { recursive: true, force: true });
  rmSync(join(appDir, 'src/game/game.config.ts'), { force: true });
}

export function configSource(plan: GamePlan): string {
  const c = plan.config;
  const obj = {
    id: c.id, title: c.title, tagline: c.tagline, style: c.style, orientation: c.orientation, pixelArt: c.pixelArt,
    physics: c.physics, controls: c.controls, hud: c.hud, startScene: c.startScene, levels: c.levels,
    theme: c.theme, features: c.features, addons: c.addons,
  };
  return [
    '// Generated from the game plan by the generator (step ③). Not written by the AI.',
    "import { defineGame } from '@/game/core/configSchema';",
    '',
    `export const gameConfig = defineGame(${JSON.stringify(obj, null, 2)});`,
    '',
  ].join('\n');
}

const STUB_BOOT = `// Stub written by step ③ so the start screen can render before the game code exists.
import { BaseScene } from '@/game/core/BaseScene';

export class BootScene extends BaseScene {
  constructor() {
    super('Boot');
  }

  protected onCreate(): void {}
}
`;
const STUB_INDEX = `import { BootScene } from './BootScene';\n\nexport const scenes = [BootScene];\n`;

export async function step(input: { plan: GamePlan }, ctx: RunContext): Promise<ConfigOutput> {
  ctx.emit('nodeProgress', { step: 'config', status: 'start' });
  ctx.emit('stage', { name: 'preparing app' });
  prepareApp(ctx.repoRoot, ctx.appDir);
  const install = await exec('pnpm', ['install', '--offline', '--frozen-lockfile', '--reporter=silent'], ctx.appDir, undefined, ctx.options.signal);
  ctx.checkCancelled();
  if (install.code !== 0) throw new Error(`pnpm install --offline failed:\n${(install.stderr || install.stdout).slice(-2000)}`);

  ctx.workspace.write('src/game/game.config.ts', configSource(input.plan), 'config');
  ctx.workspace.write('src/game/scenes/BootScene.ts', STUB_BOOT, 'config');
  ctx.workspace.write('src/game/scenes/index.ts', STUB_INDEX, 'config');
  ctx.workspace.flush(ctx.appDir);

  // Validate with the real defineGame (zod) through tsx.
  const v = await exec('pnpm', ['exec', 'tsx', '-e', "import('./src/game/game.config.ts').then((m) => console.log('CONFIG_OK ' + m.gameConfig.id)).catch((e) => { console.error(e.message); process.exit(1); })"], ctx.appDir, 120_000);
  if (v.code !== 0 || !v.stdout.includes('CONFIG_OK')) throw new Error(`game.config.ts failed defineGame validation: ${(v.stderr || v.stdout).trim().slice(0, 1000)}`);

  let screenshot: string | undefined;
  if (ctx.options.screens) {
    ctx.emit('stage', { name: 'start screen' });
    ctx.checkCancelled();
    const dev = await startDevServer(ctx.appDir, ctx.options.signal);
    const browser = await launchPlaywrightBrowser('headless');
    try {
      const page = await browser.newPage({ viewport: input.plan.config.orientation === 'portrait' ? { width: 720, height: 1280 } : { width: 1280, height: 720 } });
      await page.addInitScript({ content: 'window.__name = window.__name || ((f) => f);' });
      await page.goto(dev.url, { timeout: 180_000 });
      await page.waitForFunction(() => window.__GAME_DEBUG__?.status === 'menu', null, { timeout: 120_000 });
      await page.waitForTimeout(400); // let the start overlay finish fading in
      screenshot = join(ctx.runDir, 'start-screen.png');
      await page.screenshot({ path: screenshot });
    } finally {
      await browser.close();
      dev.stop();
    }
  }
  ctx.emit('nodeProgress', { step: 'config', status: 'done', installMs: install.ms });
  return { configValid: true, screenshot, installMs: install.ms };
}

export function appExists(appDir: string): boolean {
  return existsSync(join(appDir, 'package.json'));
}
