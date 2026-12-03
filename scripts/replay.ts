/**
 * pnpm replay [--url http://localhost:3000] [--levels 1,2] [--attempts N] [--json out.json] [--headed] [--profile normal|headless|ci]
 * Replays src/game/data/solutions.ts level by level through __GAME_DEBUG__.replay (dev server only).
 * A level passes when its levelComplete (or the winning gameOver) fires before the time limit.
 * Also verifies real UI-driven Next level / Play again / Pause→Restart button transitions,
 * gameplay proofs (R15: non-trivial demo & lose), and story alternates.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AlternateSpec, DemoSpec, LoseSpec, SolutionStep } from '../src/game/core/types';
import { launchPlaywrightBrowser, resolvePlaytestProfile } from './browser-profile';
import { startDev, stopDev } from './dev-server';

const ROOT = resolve(__dirname, '..');

interface LevelResult { level: number; completed: boolean; attempts: number; results: Array<{ completed: boolean; ms: number; reason: string }>; debug?: unknown }
interface ProofResult { completed: boolean; attempts: number; results: Array<{ completed: boolean; ms: number; reason: string; trace?: unknown }>; debug?: unknown; stat?: string; min?: number }
interface UiTransitionCheck { ok: boolean; reason?: string }
export interface ReplayReport {
  game: string; passed: boolean; required: boolean; levels: LevelResult[]; errors: string[]; note?: string;
  partial?: boolean;
  demo?: ProofResult;
  lose?: ProofResult | null;
  alternates?: Array<ProofResult & { label: string; expect: string }>;
  uiTransitions?: {
    nextLevel?: UiTransitionCheck;
    playAgain?: UiTransitionCheck;
    pauseRestart?: UiTransitionCheck;
  };
}

const HEALTH_STAT_KEY = /^(lives?|hearts?|shields?|health|hp)$/i;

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
  let mod: { solutions?: unknown; replaySeed?: unknown; demo?: DemoSpec | null; lose?: LoseSpec | null; alternates?: AlternateSpec[] };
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
  const headed = a.includes('--headed');
  const explicitProfile = get('--profile');
  const profile = headed
    ? 'normal'
    : explicitProfile !== undefined || process.env.TP_PLAYTEST_PROFILE !== undefined
      ? resolvePlaytestProfile(explicitProfile)
      : 'headless';

  const dev = get('--url') ? null : await startDev(['/']);
  const url = get('--url') ?? dev!.url;
  const browser = await launchPlaywrightBrowser(profile, headed);
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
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

    let pageDead = false;
    type Run = { completed: boolean; ms: number; reason: string; trace?: unknown };
    const runReplay = async (level: number, steps: SolutionStep[], opts: Record<string, unknown>, gameLimitMs: number): Promise<Run> => {
      if (pageDead) return { completed: false, ms: 0, reason: 'not run: the page stopped responding earlier' };
      const limitMs = gameLimitMs * 4 + 60_000;
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<Run>((res) => { timer = setTimeout(() => { pageDead = true; res({ completed: false, ms: 0, reason: `the page stopped responding for ${Math.round(limitMs / 1000)} s (an infinite loop in the game?)` }); }, limitMs); });
      const call = page.evaluate(({ level, steps, opts }) => window.__GAME_DEBUG__!.replay!(level, steps, opts as never), { level, steps, opts })
        .catch((e: Error) => ({ completed: false, ms: 0, reason: `replay call failed: ${e.message.split('\n')[0]}` }));
      try { return await Promise.race([call, timeout]); } finally { clearTimeout(timer); }
    };
    const lastAtOf = (steps: SolutionStep[]) => steps.reduce((m, st) => Math.max(m, 'steer' in st ? st.at + (st.steer.timeoutMs ?? 45_000) : st.at), 0);
    const debugState = () => (pageDead ? Promise.resolve(null) : Promise.race([
      page.evaluate(() => ({ status: window.__GAME_DEBUG__?.status, stats: window.__GAME_DEBUG__?.stats, scenes: window.__GAME_DEBUG__?.inspect?.(), lastError: window.__GAME_DEBUG__?.lastError })).catch(() => null),
      new Promise<null>((res) => setTimeout(() => res(null), 5000)),
    ]));
    if (!hasReplay) throw new Error('__GAME_DEBUG__.replay is missing (production build?)');

    const uiTransitions: NonNullable<ReplayReport['uiTransitions']> = {};
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const readSnapshot = () => page.evaluate(() => ({
      status: window.__GAME_DEBUG__?.status,
      stats: { ...(window.__GAME_DEBUG__?.stats ?? {}) },
      scenes: window.__GAME_DEBUG__?.inspect?.() ?? [],
      canvases: window.__GAME_DEBUG__?.canvases?.() ?? 0,
    }));

    const verifyNextLevelUi = async () => {
      if (pageDead || uiTransitions.nextLevel) return;
      const errBefore = report.errors.length;
      try {
        await page.waitForFunction(() => window.__GAME_DEBUG__?.status === 'levelcomplete', null, { timeout: 4000 });
        const btn = page.getByTestId('next-level').or(page.getByRole('button', { name: /next level/i })).first();
        await btn.waitFor({ state: 'visible', timeout: 3000 });
        await btn.click();
        await page.waitForFunction(() => window.__GAME_DEBUG__?.status === 'playing', null, { timeout: 5000 });
        await sleep(350);
        const snap = await readSnapshot();
        const active = snap.scenes.filter((s) => s.status === 5 && s.objects > 0 && !s.ended);
        const rightLevel = active.some((s) => s.level == null || s.level === 2);
        if (!active.length || !rightLevel || snap.canvases !== 1 || report.errors.length > errBefore) {
          uiTransitions.nextLevel = {
            ok: false,
            reason: `after clicking Next level: status=${snap.status}, scenes=${JSON.stringify(snap.scenes)}, errors=${report.errors.length - errBefore}`,
          };
        } else {
          uiTransitions.nextLevel = { ok: true };
        }
      } catch (e) {
        uiTransitions.nextLevel = { ok: false, reason: `Next level button transition failed: ${(e as Error).message.split('\n')[0]}` };
      }
      console.log(`${uiTransitions.nextLevel.ok ? '✓' : '✗'} ui: Next level → level 2${uiTransitions.nextLevel.ok ? '' : ` (${uiTransitions.nextLevel.reason})`}`);
    };

    const verifyPlayAgainUi = async () => {
      if (pageDead || uiTransitions.playAgain) return;
      const statusNow = await page.evaluate(() => window.__GAME_DEBUG__?.status).catch(() => null);
      if (statusNow !== 'gameover') return;
      const errBefore = report.errors.length;
      try {
        const before = await readSnapshot();
        const btn = page.getByTestId('play-again').or(page.getByRole('button', { name: /play again/i })).first();
        await btn.waitFor({ state: 'visible', timeout: 3000 });
        await btn.click();
        await page.waitForFunction(() => window.__GAME_DEBUG__?.status === 'playing', null, { timeout: 5000 });
        await sleep(350);
        const after = await readSnapshot();
        const active = after.scenes.filter((s) => s.status === 5 && s.objects > 0 && !s.ended);
        const levelReset = active.some((s) => s.level == null || s.level === 1);
        const beforeScore = Number(before.stats.score);
        const afterScore = Number(after.stats.score);
        const scoreResetOk = !('score' in before.stats) || !Number.isFinite(beforeScore) || beforeScore <= 20 || (Number.isFinite(afterScore) && afterScore < beforeScore);
        const livesOk = Object.entries(after.stats).every(([k, v]) => !HEALTH_STAT_KEY.test(k) || Number(v) > 0);
        if (!active.length || !levelReset || !scoreResetOk || !livesOk || after.canvases !== 1 || report.errors.length > errBefore) {
          uiTransitions.playAgain = {
            ok: false,
            reason: `after clicking Play again: levelReset=${levelReset}, score=${before.stats.score}→${after.stats.score}, livesOk=${livesOk}, scenes=${JSON.stringify(after.scenes)}, errors=${report.errors.length - errBefore}`,
          };
        } else {
          uiTransitions.playAgain = { ok: true };
        }
      } catch (e) {
        uiTransitions.playAgain = { ok: false, reason: `Play again button transition failed: ${(e as Error).message.split('\n')[0]}` };
      }
      console.log(`${uiTransitions.playAgain.ok ? '✓' : '✗'} ui: Play again → reset${uiTransitions.playAgain.ok ? '' : ` (${uiTransitions.playAgain.reason})`}`);
    };

    const verifyPauseRestartUi = async () => {
      if (pageDead || uiTransitions.pauseRestart) return;
      const statusNow = await page.evaluate(() => window.__GAME_DEBUG__?.status).catch(() => null);
      if (statusNow !== 'playing') return;
      const errBefore = report.errors.length;
      try {
        const pauseBtn = page.getByRole('button', { name: 'Pause' });
        if (await pauseBtn.isVisible().catch(() => false)) await pauseBtn.click();
        else await page.keyboard.press('KeyP');
        await page.waitForFunction(() => window.__GAME_DEBUG__?.status === 'paused', null, { timeout: 3000 });
        const restartBtn = page.getByTestId('restart').or(page.getByRole('button', { name: /^restart$/i })).first();
        await restartBtn.waitFor({ state: 'visible', timeout: 3000 });
        await restartBtn.click();
        await page.waitForFunction(() => window.__GAME_DEBUG__?.status === 'playing', null, { timeout: 5000 });
        await sleep(350);
        const after = await readSnapshot();
        const active = after.scenes.filter((s) => s.status === 5 && s.objects > 0 && !s.ended);
        const levelReset = active.some((s) => s.level == null || s.level === 1);
        const livesOk = Object.entries(after.stats).every(([k, v]) => !HEALTH_STAT_KEY.test(k) || Number(v) > 0);
        if (!active.length || !levelReset || !livesOk || after.canvases !== 1 || report.errors.length > errBefore) {
          uiTransitions.pauseRestart = {
            ok: false,
            reason: `after clicking Pause→Restart: levelReset=${levelReset}, livesOk=${livesOk}, scenes=${JSON.stringify(after.scenes)}, errors=${report.errors.length - errBefore}`,
          };
        } else {
          uiTransitions.pauseRestart = { ok: true };
        }
      } catch (e) {
        uiTransitions.pauseRestart = { ok: false, reason: `Pause→Restart transition failed: ${(e as Error).message.split('\n')[0]}` };
      }
      console.log(`${uiTransitions.pauseRestart.ok ? '✓' : '✗'} ui: Pause → Restart${uiTransitions.pauseRestart.ok ? '' : ` (${uiTransitions.pauseRestart.reason})`}`);
    };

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

      // Real UI transition checks: click Next level after L1, Play again + Restart after final level gameover.
      if (lr.completed && level === 1 && gameConfig.levels > 1 && levels.includes(2)) {
        await verifyNextLevelUi();
      }
      if (lr.completed && level === levels[levels.length - 1]) {
        await page.waitForFunction(() => window.__GAME_DEBUG__?.status === 'gameover', null, { timeout: 2500 }).catch(() => {});
        await verifyPlayAgainUi();
        await verifyPauseRestartUi();
      }
    }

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
      const minActiveMs = 4500;
      const demoLimit = Math.max(lastAtOf(d.steps), minActiveMs) + 15_000;
      report.demo = await proof(
        `demo (${d.stat} ≥ ${d.min})`,
        d.steps,
        { until: { stat: d.stat, min: d.min }, minActiveMs, requireAllSteps: true },
        demoLimit,
        { stat: d.stat, min: d.min },
      );
      writePartial();
    }
    if (mod.lose === null) report.lose = null;
    else if (mod.lose) {
      const l = mod.lose;
      const loseLimit = lastAtOf(l.steps) + Math.min(90_000, l.withinMs ?? 45_000);
      report.lose = await proof('lose (ends in a lost game over)', l.steps, { until: 'lose', timeoutMs: loseLimit }, loseLimit);
      if (report.lose.completed) {
        await page.waitForFunction(() => window.__GAME_DEBUG__?.status === 'gameover', null, { timeout: 2500 }).catch(() => {});
        await verifyPlayAgainUi();
        await verifyPauseRestartUi();
      }
    }
    if (Array.isArray(mod.alternates) && mod.alternates.length > 0) {
      report.alternates = [];
      for (let i = 0; i < mod.alternates.length; i++) {
        const alt = mod.alternates[i];
        const expect = alt.expect ?? 'any';
        const until = expect === 'lost' ? 'lose' : expect === 'won' ? 'level' : 'any';
        const label = alt.label || `alternate ${i + 1}`;
        const pr = await proof(`alternate (${label}, expect=${expect})`, alt.steps, { until }, lastAtOf(alt.steps) + 15_000);
        report.alternates.push({ ...pr, label, expect });
      }
    }

    if (Object.keys(uiTransitions).length) report.uiTransitions = uiTransitions;
    const uiOk = (!uiTransitions.nextLevel || uiTransitions.nextLevel.ok)
      && (!uiTransitions.playAgain || uiTransitions.playAgain.ok)
      && (!uiTransitions.pauseRestart || uiTransitions.pauseRestart.ok);

    report.passed = report.levels.every((l) => l.completed)
      && (report.demo?.completed ?? true)
      && (report.lose ? report.lose.completed : true)
      && (report.alternates ? report.alternates.every((x) => x.completed) : true)
      && uiOk
      && report.errors.length === 0;
  } catch (e) {
    report.passed = false;
    report.errors.push(`replay: ${(e as Error).message.split('\n')[0]}`);
  } finally {
    await Promise.race([browser.close(), new Promise((res) => setTimeout(res, 10_000))]);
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
