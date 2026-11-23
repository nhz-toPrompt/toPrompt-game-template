/**
 * pnpm replay [--url http://localhost:3000] [--levels 1,2] [--attempts N] [--json out.json] [--headed]
 * Replays src/game/data/solutions.ts level by level through __GAME_DEBUG__.replay (dev server only).
 * A level passes when its levelComplete (or the winning gameOver) fires before the time limit.
 * Physics-style games may vary between runs: they get 3 attempts by default (others 1).
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import type { SolutionStep } from '../src/game/core/types';
import { startDev, stopDev } from './dev-server';

const ROOT = resolve(__dirname, '..');

interface LevelResult { level: number; completed: boolean; attempts: number; results: Array<{ completed: boolean; ms: number; reason: string }>; debug?: unknown }
export interface ReplayReport { game: string; passed: boolean; required: boolean; levels: LevelResult[]; errors: string[]; note?: string }

async function main() {
  const a = process.argv.slice(2);
  const get = (k: string) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const { gameConfig } = await import(pathToFileURL(join(ROOT, 'src/game/game.config.ts')).href);
  const solPath = join(ROOT, 'src/game/data/solutions.ts');
  const report: ReplayReport = { game: gameConfig.id, passed: true, required: gameConfig.levels > 1, levels: [], errors: [] };

  if (!existsSync(solPath)) {
    report.passed = !report.required;
    report.note = 'no src/game/data/solutions.ts';
    return finish(report, get('--json'));
  }
  let mod: { solutions?: unknown; replaySeed?: unknown };
  try {
    mod = await import(pathToFileURL(solPath).href);
  } catch (e) {
    report.passed = false;
    report.errors.push(`importing data/solutions.ts threw: ${(e as Error).message.split('\n')[0]}`);
    return finish(report, get('--json'));
  }
  const solutions = mod.solutions as Record<number, SolutionStep[]>;
  const seed = typeof mod.replaySeed === 'string' ? mod.replaySeed : undefined;
  const levels = get('--levels')?.split(',').map(Number) ?? Object.keys(solutions).map(Number).sort((x, y) => x - y);
  const attempts = Number(get('--attempts') ?? (gameConfig.style === 'physics' ? 3 : 1));

  const dev = get('--url') ? null : await startDev(['/']);
  const url = get('--url') ?? dev!.url;
  const browser = await chromium.launch({ headless: !a.includes('--headed') });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('pageerror', (e) => report.errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') report.errors.push(`console.error: ${m.text()}`); });
    await page.addInitScript({ content: 'window.__name = window.__name || ((f) => f);' });
    await page.goto(url, { timeout: 120_000 });
    await page.waitForFunction(() => window.__GAME_DEBUG__?.status === 'menu', null, { timeout: 120_000 });
    const hasReplay = await page.evaluate(() => typeof window.__GAME_DEBUG__?.replay === 'function');
    if (!hasReplay) throw new Error('__GAME_DEBUG__.replay is missing (production build?)');

    for (const level of levels) {
      const steps = solutions[level];
      const lr: LevelResult = { level, completed: false, attempts: 0, results: [] };
      if (!Array.isArray(steps)) {
        lr.results.push({ completed: false, ms: 0, reason: 'no solution for this level' });
      } else {
        for (let i = 0; i < attempts && !lr.completed; i++) {
          lr.attempts++;
          const r = await page.evaluate(({ level, steps, seed }) => window.__GAME_DEBUG__!.replay!(level, steps, { seed }), { level, steps, seed });
          lr.results.push(r);
          lr.completed = r.completed;
        }
        if (!lr.completed) lr.debug = await page.evaluate(() => ({ status: window.__GAME_DEBUG__?.status, scenes: window.__GAME_DEBUG__?.inspect?.(), lastError: window.__GAME_DEBUG__?.lastError })).catch(() => null);
      }
      report.levels.push(lr);
      console.log(`${lr.completed ? '✓' : '✗'} level ${level}: ${lr.results.map((r) => `${r.reason} @${r.ms}ms`).join(' | ')}`);
    }
    report.passed = report.levels.every((l) => l.completed) && report.errors.length === 0;
  } catch (e) {
    report.passed = false;
    report.errors.push(`replay: ${(e as Error).message.split('\n')[0]}`);
  } finally {
    await browser.close();
    if (dev) stopDev(dev.proc);
  }
  finish(report, get('--json'));
}

function finish(report: ReplayReport, out?: string) {
  if (out) writeFileSync(resolve(out), JSON.stringify(report, null, 2) + '\n');
  if (report.errors.length) report.errors.slice(0, 5).forEach((e) => console.log('  ' + e));
  console.log(`replay ${report.passed ? 'PASSED' : 'FAILED'} — ${report.game}${report.note ? ` (${report.note})` : ''}`);
  process.exit(report.passed ? 0 : 1);
}

void main();
