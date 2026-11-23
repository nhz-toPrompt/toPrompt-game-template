/**
 * pnpm replay [--url http://localhost:3000] [--levels 1,2] [--attempts N] [--json out.json] [--headed]
 * Replays src/game/data/solutions.ts level by level through __GAME_DEBUG__.replay (dev server only).
 * A level passes when its levelComplete (or the winning gameOver) fires before the time limit.
 * Also replays the gameplay proofs (R15): `demo` must raise its HUD stat to `min`, `lose` must end in a lost game over.
 * Physics-style games may vary between runs: they get 3 attempts by default (others 1).
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import type { DemoSpec, LoseSpec, SolutionStep } from '../src/game/core/types';
import { startDev, stopDev } from './dev-server';

const ROOT = resolve(__dirname, '..');

interface LevelResult { level: number; completed: boolean; attempts: number; results: Array<{ completed: boolean; ms: number; reason: string }>; debug?: unknown }
interface ProofResult { completed: boolean; attempts: number; results: Array<{ completed: boolean; ms: number; reason: string; trace?: unknown }>; debug?: unknown; stat?: string; min?: number }
export interface ReplayReport {
  game: string; passed: boolean; required: boolean; levels: LevelResult[]; errors: string[]; note?: string;
  /** Written while the replay runs (after every level/proof); removed in the final report. A report that still says
   *  partial means the replay was killed before it finished. */
  partial?: boolean;
  /** Endless games: the demo raised its stat (the core mechanic works). */
  demo?: ProofResult;
  /** The lose script ended in a lost game over (the game can be lost). `null` = the game declared `lose = null`. */
  lose?: ProofResult | null;
}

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
  let mod: { solutions?: unknown; replaySeed?: unknown; demo?: DemoSpec | null; lose?: LoseSpec | null };
  try {
    mod = await import(pathToFileURL(solPath).href);
  } catch (e) {
    report.passed = false;
    report.errors.push(`importing data/solutions.ts threw: ${(e as Error).message.split('\n')[0]}`);
    return finish(report, get('--json'));
  }
  const solutions = (mod.solutions ?? {}) as Record<number, SolutionStep[]>;
  const seed = typeof mod.replaySeed === 'string' ? mod.replaySeed : undefined;
  const levels = get('--levels')?.split(',').map(Number) ?? Object.keys(solutions).map(Number).sort((x, y) => x - y);
  const attempts = Number(get('--attempts') ?? (gameConfig.style === 'physics' ? 3 : 1));

  const dev = get('--url') ? null : await startDev(['/']);
  const url = get('--url') ?? dev!.url;
  const browser = await chromium.launch({ headless: !a.includes('--headed') });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    // Message + the top game frames (file:line) so a fixer can find the cause.
    page.on('pageerror', (e) => {
      const all = (e.stack ?? '').split('\n').slice(1).map((l) => l.trim().replace(/\(https?:\/\/[^/]+\/_next\/static\/chunks\//, '(')).filter(Boolean);
      const game = all.filter((l) => /src[_/]game/.test(l) && !/[_/]core[_/]/.test(l)).slice(0, 3);
      const frames = [...all.slice(0, 2), ...game.filter((l) => !all.slice(0, 2).includes(l))].join(' | ');
      report.errors.push(`pageerror: ${e.message}${frames ? ` — at ${frames}` : ''}`);
    });
    page.on('console', (m) => { if (m.type() === 'error') report.errors.push(`console.error: ${m.text()}`); });
    await page.addInitScript({ content: 'window.__name = window.__name || ((f) => f);' });
    await page.goto(url, { timeout: 120_000 });
    await page.waitForFunction(() => window.__GAME_DEBUG__?.status === 'menu', null, { timeout: 120_000 });
    const hasReplay = await page.evaluate(() => typeof window.__GAME_DEBUG__?.replay === 'function');
    const out = get('--json');
    const writePartial = () => { if (out) writeFileSync(resolve(out), JSON.stringify({ ...report, passed: false, partial: true }, null, 2) + '\n'); };
    writePartial();
    // Every replay call gets a Node-side limit: a page frozen by an infinite loop cannot run the in-page watchdog.
    let pageDead = false;
    type Run = { completed: boolean; ms: number; reason: string; trace?: unknown };
    const runReplay = async (level: number, steps: SolutionStep[], opts: Record<string, unknown>, gameLimitMs: number): Promise<Run> => {
      if (pageDead) return { completed: false, ms: 0, reason: 'not run: the page stopped responding earlier' };
      const limitMs = gameLimitMs * 4 + 60_000; // the in-page watchdog normally ends a stuck replay long before this
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<Run>((res) => { timer = setTimeout(() => { pageDead = true; res({ completed: false, ms: 0, reason: `the page stopped responding for ${Math.round(limitMs / 1000)} s (an infinite loop in the game?)` }); }, limitMs); });
      const call = page.evaluate(({ level, steps, opts }) => window.__GAME_DEBUG__!.replay!(level, steps, opts as never), { level, steps, opts })
        .catch((e: Error) => ({ completed: false, ms: 0, reason: `replay call failed: ${e.message.split('\n')[0]}` }));
      try { return await Promise.race([call, timeout]); } finally { clearTimeout(timer); }
    };
    const lastAtOf = (steps: SolutionStep[]) => steps.reduce((m, st) => Math.max(m, st.at), 0);
    const debugState = () => (pageDead ? Promise.resolve(null) : Promise.race([
      page.evaluate(() => ({ status: window.__GAME_DEBUG__?.status, scenes: window.__GAME_DEBUG__?.inspect?.(), lastError: window.__GAME_DEBUG__?.lastError })).catch(() => null),
      new Promise<null>((res) => setTimeout(() => res(null), 5000)),
    ]));
    if (!hasReplay) throw new Error('__GAME_DEBUG__.replay is missing (production build?)');

    for (const level of levels) {
      const steps = solutions[level];
      const lr: LevelResult = { level, completed: false, attempts: 0, results: [] };
      if (!Array.isArray(steps)) {
        lr.results.push({ completed: false, ms: 0, reason: 'no solution for this level' });
      } else {
        for (let i = 0; i < attempts && !lr.completed; i++) {
          lr.attempts++;
          const r = await runReplay(level, steps, { seed }, lastAtOf(steps) + 15_000);
          lr.results.push(r);
          lr.completed = r.completed;
        }
        if (!lr.completed) lr.debug = await debugState();
      }
      report.levels.push(lr);
      writePartial();
      console.log(`${lr.completed ? '✓' : '✗'} level ${level}: ${lr.results.map((r) => `${r.reason} @${r.ms}ms`).join(' | ')}`);
    }
    // R15 gameplay proofs: same input path, same seed, level 1.
    const proof = async (label: string, steps: SolutionStep[], opts: Record<string, unknown>, gameLimitMs: number, extra: Partial<ProofResult> = {}): Promise<ProofResult> => {
      const pr: ProofResult = { completed: false, attempts: 0, results: [], ...extra };
      for (let i = 0; i < attempts && !pr.completed; i++) {
        pr.attempts++;
        const r = await runReplay(1, steps, { seed, ...opts }, gameLimitMs);
        pr.results.push(r);
        pr.completed = r.completed;
      }
      if (!pr.completed) pr.debug = await debugState();
      console.log(`${pr.completed ? '✓' : '✗'} ${label}: ${pr.results.map((r) => `${r.reason} @${r.ms}ms`).join(' | ')}`);
      return pr;
    };
    if (mod.demo) {
      const d = mod.demo;
      report.demo = await proof(`demo (${d.stat} ≥ ${d.min})`, d.steps, { until: { stat: d.stat, min: d.min } }, lastAtOf(d.steps) + 15_000, { stat: d.stat, min: d.min });
      writePartial();
    }
    if (mod.lose === null) report.lose = null;
    else if (mod.lose) {
      const l = mod.lose;
      const loseLimit = lastAtOf(l.steps) + Math.min(90_000, l.withinMs ?? 45_000);
      report.lose = await proof('lose (ends in a lost game over)', l.steps, { until: 'lose', timeoutMs: loseLimit }, loseLimit);
    }
    report.passed = report.levels.every((l) => l.completed) && (report.demo?.completed ?? true) && (report.lose ? report.lose.completed : true) && report.errors.length === 0;
  } catch (e) {
    report.passed = false;
    report.errors.push(`replay: ${(e as Error).message.split('\n')[0]}`);
  } finally {
    await Promise.race([browser.close(), new Promise((res) => setTimeout(res, 10_000))]); // a frozen page must not block closing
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
