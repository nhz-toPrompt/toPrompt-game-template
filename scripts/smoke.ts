/**
 * pnpm smoke [--url http://localhost:3000] [--profile normal|headless|ci|cpu4x|nogpu|all] [--seconds 10] [--out smoke-report.json]
 * pnpm smoke --url https://orbital-eat.base44.app --profile normal --baseline   (frame timing only)
 *
 * Runtime + smoothness test with Playwright (as a library). Starts `next dev` itself when no --url is given.
 *
 * Profiles
 *   normal    headed Chromium, GPU on, DPR 2      pass: avg ≥ 58 fps and ≤ 2 frames > 25 ms (after a 2 s warm-up)
 *   headless  headless Chromium + SwiftShader WebGL, DPR 1 (zero X11/$DISPLAY; alias: ci)
 *             pass: avg ≥ 35 fps, p95 ≤ 45 ms, ≤ 5 frames > 50 ms
 *   cpu4x     normal + CDP CPU throttling ×4      report only (target avg ≥ 50 fps; warns when under)
 *   nogpu     headless, --disable-gpu, DPR 1      pass: renderer 'canvas', avg ≥ 30 fps, ≤ 5 frames > 50 ms
 *   cpu6x     normal + CPU ×6 on /dev-harness/stress (3000 particles, 400 sprites; dev server only)
 *             pass: quality auto-downgrades to 'low' and avg ≥ 30 fps from 1 s after the switch
 * `all` = normal, cpu4x, nogpu (the game). Run cpu6x on its own: it tests the foundation, not the game.
 * --shots <dir>  also save gameplay screenshots look-1.jpg / look-2.jpg (CSS size, JPEG) for the looks review;
 *                taken outside the measured frame window so they never cost a frame-time check.
 */
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createRng, type Rng } from '../src/game/core/rng';
import { launchPlaywrightBrowser, resolvePlaytestProfile } from './browser-profile';
import { startDev, stopDev } from './dev-server';

type ProfileName = 'normal' | 'headless' | 'cpu4x' | 'nogpu' | 'cpu6x';
const ROOT = resolve(__dirname, '..');
const WARMUP_MS = 2000;

interface Args { url?: string; profiles: ProfileName[]; seconds: number; out: string; baseline: boolean; seed: number; shots?: string }

function parseArgs(): Args {
  const a = process.argv.slice(2);
  const get = (k: string) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const raw = get('--profile') ?? resolvePlaytestProfile();
  const profile = raw === 'ci' ? 'headless' : raw;
  const profiles: ProfileName[] = profile === 'all' ? ['normal', 'cpu4x', 'nogpu'] : [profile as ProfileName];
  if (!profiles.every((p) => ['normal', 'headless', 'cpu4x', 'nogpu', 'cpu6x'].includes(p))) throw new Error(`unknown profile "${raw}"`);
  const baseline = a.includes('--baseline');
  return {
    url: get('--url'),
    profiles,
    seconds: Number(get('--seconds') ?? 10),
    out: get('--out') ?? (baseline ? 'baseline-orbital-eat.json' : 'smoke-report.json'),
    baseline,
    seed: Number(get('--seed') ?? 1234),
    shots: get('--shots'),
  };
}

// ── page helpers ────────────────────────────────────────────────────────────
interface Dbg { renderer: string; quality: string; status: string; fps: number; events: Record<string, number>; canvases: number; lastError: string | null }
const readDbg = (page: Page) => page.evaluate(() => {
  const d = window.__GAME_DEBUG__!;
  return { renderer: d.renderer, quality: d.quality, status: d.status, fps: d.fps, events: { ...d.events }, canvases: d.canvases(), lastError: d.lastError } as Dbg;
});

async function waitStatus(page: Page, status: string, timeout = 5000): Promise<boolean> {
  try {
    await page.waitForFunction((s) => window.__GAME_DEBUG__?.status === s, status, { timeout });
    return true;
  } catch {
    return false;
  }
}

/** Inject a rAF sampler; returns frame deltas recorded after `skipMs`. */
async function startSampler(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __SMOKE__: { t: number[]; run: boolean } };
    if (w.__SMOKE__) w.__SMOKE__.run = false;
    const state = { t: [] as number[], run: true };
    w.__SMOKE__ = state;
    const tick = (t: number) => {
      if (!state.run) return;
      state.t.push(t);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
async function stopSamplerRaw(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __SMOKE__: { t: number[]; run: boolean } };
    w.__SMOKE__.run = false;
    return w.__SMOKE__.t;
  });
}
async function stopSampler(page: Page, skipMs: number): Promise<number[]> {
  return page.evaluate((skip) => {
    const w = window as unknown as { __SMOKE__?: { t: number[]; run: boolean } };
    if (!w.__SMOKE__) throw new Error('the page reloaded during measurement (frame sampler lost)');
    w.__SMOKE__.run = false;
    const t = w.__SMOKE__.t;
    const start = (t[0] ?? 0) + skip;
    const d: number[] = [];
    for (let i = 1; i < t.length; i++) if (t[i - 1] >= start) d.push(t[i] - t[i - 1]);
    return d;
  }, skipMs);
}

export interface FrameStats { frames: number; avgFps: number; medianMs: number; p95Ms: number; p99Ms: number; maxMs: number; over25: number; over50: number }
function frameStats(d: number[]): FrameStats {
  const s = [...d].sort((a, b) => a - b);
  const q = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0);
  const mean = d.reduce((a, b) => a + b, 0) / Math.max(1, d.length);
  const r = (v: number) => Math.round(v * 100) / 100;
  return {
    frames: d.length,
    avgFps: r(mean ? 1000 / mean : 0),
    medianMs: r(q(0.5)),
    p95Ms: r(q(0.95)),
    p99Ms: r(q(0.99)),
    maxMs: r(s[s.length - 1] ?? 0),
    over25: d.filter((x) => x > 25).length,
    over50: d.filter((x) => x > 50).length,
  };
}

// ── input driver ─────────────────────────────────────────────────────────────
type Scheme = 'dpad' | 'dpad+1' | 'dpad+2' | 'pointer' | 'swipe' | 'none';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function inputLoop(page: Page, scheme: Scheme, rng: Rng): { stop: () => Promise<void> } {
  let running = true;
  const loop = (async () => {
    const box = await page.locator('canvas').boundingBox({ timeout: 5000 }).catch(() => null);
    if (!box) return;
    const inBox = (fx: number, fy: number) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
    while (running) {
      try {
        if (scheme === 'pointer') {
          const p = inBox(rng.float(0.08, 0.92), rng.float(0.15, 0.95));
          if (rng.chance(0.85)) await page.mouse.click(p.x, p.y);
          else {
            await page.mouse.move(p.x, p.y); await page.mouse.down();
            await page.mouse.move(p.x + rng.float(-80, 80), p.y + rng.float(-80, 80), { steps: 6 });
            await page.mouse.up();
          }
          await sleep(rng.int(120, 450));
        } else if (scheme === 'swipe') {
          if (rng.chance(0.5)) {
            const p = inBox(rng.float(0.3, 0.7), rng.float(0.3, 0.7));
            const dir = rng.pick([[1, 0], [-1, 0], [0, 1], [0, -1]]);
            const len = rng.float(90, 160);
            await page.mouse.move(p.x, p.y); await page.mouse.down();
            await page.mouse.move(p.x + dir[0] * len, p.y + dir[1] * len, { steps: 5 });
            await page.mouse.up();
          } else {
            await page.keyboard.press(rng.pick(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowRight', 'KeyZ']));
          }
          await sleep(rng.int(140, 380));
        } else if (scheme === 'none') {
          // Dialogue-driven games: pick a random story choice when one is offered, otherwise advance with Space.
          // Only the story dialog is touched (never the game-over / settings overlays).
          const status = await page.evaluate(() => window.__GAME_DEBUG__?.status);
          const choices = page.getByTestId('dialog-choice');
          const n = status === 'playing' ? await choices.count() : 0;
          if (n > 0) await choices.nth(rng.int(0, n - 1)).click({ timeout: 1000 });
          else await page.keyboard.press('Space');
          await sleep(rng.int(250, 600));
        } else {
          // Keyboard schemes: walk (biased right so side-scrollers progress), jump, act.
          const dir = rng.chance(0.75) ? 'ArrowRight' : 'ArrowLeft';
          await page.keyboard.down(dir);
          const hold = rng.int(200, 900);
          const t0 = Date.now();
          while (running && Date.now() - t0 < hold) {
            if (rng.chance(0.5)) {
              await page.keyboard.down('Space'); await sleep(rng.int(60, 260)); await page.keyboard.up('Space');
            }
            if (scheme !== 'dpad' && rng.chance(0.1)) await page.keyboard.press('KeyX');
            if (rng.chance(0.15)) await page.keyboard.press(rng.pick(['ArrowUp', 'ArrowDown']));
            await sleep(rng.int(60, 200));
          }
          await page.keyboard.up(dir);
        }
      } catch {
        if (!running) break;
      }
    }
  })().catch(() => {});
  return { stop: async () => { running = false; await loop; } };
}

// ── profiles ─────────────────────────────────────────────────────────────────
async function launch(profile: ProfileName): Promise<{ browser: Browser; ctx: BrowserContext }> {
  const browser = await launchPlaywrightBrowser(profile);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: profile === 'nogpu' || profile === 'headless' ? 1 : 2 });
  // tsx/esbuild wraps named functions with __name(); functions passed to page.evaluate need it in the page.
  await ctx.addInitScript({ content: 'window.__name = window.__name || ((f) => f);' });
  return { browser, ctx };
}

export interface ProfileResult extends FrameStats {
  profile: ProfileName;
  renderer: string | null;
  quality: string | null;
  errors: string[];
  checks: Record<string, boolean>;
  pass: boolean;
  warnings: string[];
  /** cpu6x only. */
  stress?: { switchedAfterMs: number | null; before: FrameStats; after: FrameStats; particlesBefore: number; particlesAfter: number; sprites: number; requestedParticles: number };
  /** cpu6x only: every load level tried (spec load first, escalated until the downgrade fires). */
  attempts?: Array<NonNullable<ProfileResult['stress']> & { pass: boolean }>;
}

/** Spec load (3000 particles, 400 sprites) first; if this machine never drops below 50 fps, escalate particles. */
const STRESS_LEVELS = [3000, 6000, 9000, 12000, 18000];

async function runStress(url: string, seconds: number): Promise<ProfileResult> {
  const attempts: NonNullable<ProfileResult['attempts']> = [];
  let last: ProfileResult | null = null;
  for (const particles of STRESS_LEVELS) {
    const r = await runStressOnce(url, seconds, particles);
    if (r.stress) attempts.push({ ...r.stress, pass: r.pass });
    last = r;
    console.log(`  · ${particles} particles: quality → ${r.quality}, ${r.stress?.switchedAfterMs != null ? `switched after ${r.stress.switchedAfterMs} ms, after avg ${r.avgFps} fps` : `no downgrade (avg ${r.stress?.before.avgFps} fps)`}`);
    if (r.stress?.switchedAfterMs != null || r.errors.length) break;
  }
  return { ...last!, attempts };
}

async function runStressOnce(url: string, seconds: number, particles: number): Promise<ProfileResult> {
  const { browser, ctx } = await launch('cpu6x');
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const checks: Record<string, boolean> = {};
  let stress: ProfileResult['stress'];
  let renderer: string | null = null;
  let quality: string | null = null;
  let after: FrameStats = frameStats([]);
  try {
    await page.goto(`${url}/dev-harness/stress?particles=${particles}`, { waitUntil: 'load', timeout: 120_000 });
    await page.bringToFront();
    await page.waitForFunction(() => window.__STRESS__ && window.__GAME_DEBUG__, null, { timeout: 90_000 });
    await sleep(1500);
    const particlesBefore = await page.evaluate(() => window.__STRESS__!.particles());
    checks.startsHigh = (await page.evaluate(() => window.__STRESS__!.quality())) === 'high';
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    await page.evaluate(() => {
      const w = window as unknown as { __SWITCH__: number | null };
      w.__SWITCH__ = null;
      const id = setInterval(() => { if (window.__STRESS__?.quality() === 'low') { w.__SWITCH__ = performance.now(); clearInterval(id); } }, 100);
    });
    await startSampler(page);
    const total = Math.max(seconds, 12) * 1000;
    await sleep(total);
    const t = await stopSamplerRaw(page);
    const switchAt = await page.evaluate(() => (window as unknown as { __SWITCH__: number | null }).__SWITCH__);
    const particlesAfter = await page.evaluate(() => window.__STRESS__!.particles());
    const dbg = await readDbg(page);
    renderer = dbg.renderer; quality = dbg.quality;
    const deltas = (from: number, to: number) => { const d: number[] = []; for (let i = 1; i < t.length; i++) if (t[i - 1] >= from && t[i] <= to) d.push(t[i] - t[i - 1]); return d; };
    const before = frameStats(deltas(t[0] ?? 0, switchAt ?? Infinity));
    after = frameStats(switchAt == null ? [] : deltas(switchAt + 1000, Infinity));
    stress = { requestedParticles: particles, switchedAfterMs: switchAt == null ? null : Math.round(switchAt - t[0]), before, after, particlesBefore, particlesAfter, sprites: await page.evaluate(() => window.__STRESS__!.sprites) };
    checks.downgradedToLow = switchAt != null && quality === 'low';
    checks.fpsAfterDowngrade = after.frames > 60 && after.avgFps >= 30;
    checks.noErrors = errors.length === 0;
  } catch (e) {
    errors.push(`smoke: ${(e as Error).message.split('\n')[0]}`);
    checks.completed = false;
  } finally {
    await browser.close().catch(() => {});
  }
  const pass = Object.values(checks).every(Boolean) && errors.length === 0;
  return { profile: 'cpu6x', ...after, renderer, quality, errors, checks, pass, warnings: [], stress };
}

async function runProfile(url: string, profile: ProfileName, seconds: number, seed: number, baseline: boolean, artifacts: string, shots?: string): Promise<ProfileResult> {
  const { browser, ctx } = await launch(profile);
  const page = await ctx.newPage();
  const errors: string[] = [];
  const warnings: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }); // headed window may not have OS focus
  if (profile === 'cpu4x') await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  const checks: Record<string, boolean> = {};
  let input: { stop: () => Promise<void> } | null = null;
  let dbg: Dbg | null = null;
  let deltas: number[] = [];

  try {
    await page.goto(url, { waitUntil: 'load', timeout: 120_000 });
    await page.bringToFront();

    if (baseline) {
      await sleep(1500);
      await startSampler(page);
      await sleep(WARMUP_MS + seconds * 1000);
      deltas = await stopSampler(page, WARMUP_MS);
    } else {
      await page.waitForFunction(() => window.__GAME_DEBUG__?.status === 'menu', null, { timeout: 90_000 });
      checks.startOverlay = (await page.getByRole('dialog', { name: 'Start' }).count()) === 1;
      await page.keyboard.press('Space');
      checks.playingAfterSpace = await waitStatus(page, 'playing');
      const scheme = (await page.evaluate(() => window.__GAME_DEBUG__?.scheme)) as Scheme | undefined;
      input = inputLoop(page, scheme ?? 'dpad+1', createRng(seed));
      await startSampler(page);
      await sleep(WARMUP_MS);
      // Two canvas screenshots 1 s apart must differ (the game is alive) — taken while the game is being played.
      // If random input already finished a level or the game (a level-complete / game-over screen is a legitimate
      // still image), continue with Space (that also checks Next level / Play again) and retake the pair.
      // A pair that ends on such a screen is retaken; a pair taken entirely while playing is the verdict.
      const status = () => page.evaluate(() => window.__GAME_DEBUG__?.status);
      let shotA: Buffer = Buffer.alloc(0);
      let shotB: Buffer = Buffer.alloc(0);
      checks.canvasChanges = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const st = await status();
        if (st === 'levelcomplete' || st === 'gameover') {
          await sleep(400); // let the overlay mount
          await page.keyboard.press('Space');
          const ok = await waitStatus(page, 'playing');
          if (st === 'levelcomplete') checks.nextLevel = ok;
          else checks.restartWorks = ok;
          if (!ok) break;
          await sleep(300);
        }
        const sA = await status();
        shotA = await page.locator('canvas').screenshot();
        await sleep(1000);
        shotB = await page.locator('canvas').screenshot();
        const sB = await status();
        checks.canvasChanges = !shotA.equals(shotB);
        if (sA === 'playing' && sB === 'playing') break;
      }
      writeFileSync(join(artifacts, `${profile}-a.png`), shotA);
      writeFileSync(join(artifacts, `${profile}-b.png`), shotB);
      const look = async (name: string) => {
        if (!shots || (profile !== 'normal' && profile !== 'headless') || (await status()) !== 'playing') return;
        mkdirSync(shots, { recursive: true });
        await page.locator('canvas').screenshot({ path: join(shots, name), type: 'jpeg', quality: 85, scale: 'css' }).catch(() => {});
      };
      await look('look-1.jpg');
      await stopSampler(page, 0);
      // Measured window.
      await startSampler(page);
      await sleep(seconds * 1000);
      deltas = await stopSampler(page, 0);
      await look('look-2.jpg');
      await input.stop();
      for (const k of ['ArrowLeft', 'ArrowRight', 'Space']) await page.keyboard.up(k).catch(() => {});
      await sleep(300);
      dbg = await readDbg(page);
      checks.statEvents = (dbg.events.stat ?? 0) > 0;
      checks.oneCanvas = dbg.canvases === 1;
      if (dbg.status === 'levelcomplete') {
        await page.keyboard.press('Space');
        checks.nextLevel = checks.nextLevel !== false && (await waitStatus(page, 'playing'));
        dbg = await readDbg(page);
      }
      if (dbg.status === 'gameover') {
        await sleep(400); // let the game-over overlay mount before restarting
        await page.keyboard.press('Space');
        // The shell says "playing" AND a gameplay scene is really running (dev builds expose inspect()).
        const sceneRunning = await page.waitForFunction(
          () => !window.__GAME_DEBUG__?.inspect || window.__GAME_DEBUG__.inspect().some((s) => s.status === 5 && s.objects > 0),
          null, { timeout: 4000 },
        ).then(() => true, () => false);
        checks.restartWorks = checks.restartWorks !== false && (await waitStatus(page, 'playing')) && (await readDbg(page)).canvases === 1 && sceneRunning;
        dbg = await readDbg(page);
        if (!checks.restartWorks) warnings.push(`restart: status after Space = ${dbg.status}, canvases = ${dbg.canvases}`);
      }
      checks.noErrors = errors.length === 0;
    }
  } catch (e) {
    errors.push(`smoke: ${(e as Error).message.split('\n')[0]}`);
    checks.completed = false;
  } finally {
    await input?.stop().catch(() => {});
    await browser.close().catch(() => {});
  }

  const stats = frameStats(deltas);
  let pass = Object.values(checks).every(Boolean) && errors.length === 0;
  if (!baseline) {
    if (profile === 'normal') {
      checks.fps = stats.avgFps >= 58 && stats.over25 <= 2;
      pass = pass && checks.fps;
    } else if (profile === 'headless') {
      checks.fps = stats.frames > 0 && stats.avgFps >= 35 && stats.p95Ms <= 45 && stats.over50 <= 5;
      pass = pass && checks.fps;
      if (stats.avgFps < 50) warnings.push(`headless avg ${stats.avgFps} fps is under 50 fps`);
    } else if (profile === 'nogpu') {
      checks.canvasRenderer = dbg?.renderer === 'canvas';
      checks.fps = stats.avgFps >= 30 && stats.over50 <= 5;
      pass = pass && checks.canvasRenderer && checks.fps;
    } else if (stats.avgFps < 50) {
      warnings.push(`cpu4x avg ${stats.avgFps} fps is under the 50 fps target (report only)`);
    }
  } else {
    pass = errors.filter((e) => e.startsWith('smoke:')).length === 0 && stats.frames > 0;
  }
  return { profile, ...stats, renderer: dbg?.renderer ?? null, quality: dbg?.quality ?? null, errors, checks, pass, warnings };
}

function printTable(results: ProfileResult[], baseline?: ProfileResult | null) {
  const rows = results.map((r) => ({
    profile: r.profile, pass: r.pass ? 'PASS' : 'FAIL', renderer: r.renderer ?? '-', quality: r.quality ?? '-',
    frames: r.frames, avgFps: r.avgFps, median: r.medianMs, p95: r.p95Ms, p99: r.p99Ms, max: r.maxMs, '>25ms': r.over25, '>50ms': r.over50, errors: r.errors.length,
  }));
  if (baseline) {
    rows.push({ profile: 'orbital-eat' as ProfileName, pass: 'base', renderer: '-', quality: '-', frames: baseline.frames, avgFps: baseline.avgFps, median: baseline.medianMs, p95: baseline.p95Ms, p99: baseline.p99Ms, max: baseline.maxMs, '>25ms': baseline.over25, '>50ms': baseline.over50, errors: 0 });
  }
  console.table(rows);
  for (const r of results) {
    const failed = Object.entries(r.checks).filter(([, v]) => !v).map(([k]) => k);
    if (failed.length) console.log(`  ${r.profile}: failed checks → ${failed.join(', ')}`);
    r.errors.slice(0, 5).forEach((e) => console.log(`  ${r.profile}: ${e}`));
    r.warnings.forEach((w) => console.log(`  ⚠ ${w}`));
    if (r.stress) {
      const st = r.stress;
      console.log(`  cpu6x stress: ${st.sprites} sprites, ${st.requestedParticles} requested particles (alive ${st.particlesBefore} → ${st.particlesAfter}); quality → low after ${st.switchedAfterMs ?? '—'} ms`);
      console.log(`    before switch: avg ${st.before.avgFps} fps, p95 ${st.before.p95Ms} ms, ${st.before.over50} frames > 50 ms`);
      console.log(`    after switch (+1 s): avg ${st.after.avgFps} fps, p95 ${st.after.p95Ms} ms, ${st.after.over50} frames > 50 ms (table row = after)`);
    }
  }
}

async function main() {
  const args = parseArgs();
  let dev: { url: string; proc: ChildProcess } | null = null;
  const url = args.url ?? (dev = await startDev()).url;
  const artifacts = join(ROOT, 'smoke-artifacts');
  mkdirSync(artifacts, { recursive: true });
  const results: ProfileResult[] = [];
  try {
    if (!args.baseline && !(args.profiles.length === 1 && args.profiles[0] === 'cpu6x')) {
      // Warm-up: load the game once (all lazy chunks compiled) so the first profile measures the game,
      // not Turbopack compiling — a first-load compile can trigger a full page reload mid-measurement.
      const b = await launchPlaywrightBrowser('headless');
      try {
        const p = await b.newPage();
        await p.addInitScript({ content: 'window.__name = window.__name || ((f) => f);' });
        await p.goto(url, { timeout: 120_000 });
        await p.waitForFunction(() => window.__GAME_DEBUG__?.status === 'menu', null, { timeout: 120_000 }).catch(() => {});
        await sleep(1500);
      } finally {
        await b.close();
      }
    }
    for (const p of args.profiles) {
      console.log(`▶ ${p}${args.baseline ? ' (baseline)' : ''} — ${url}`);
      results.push(p === 'cpu6x' ? await runStress(url, args.seconds) : await runProfile(url, p, args.seconds, args.seed, args.baseline, artifacts, args.shots));
    }
  } finally {
    if (dev) stopDev(dev.proc);
  }

  const baselineFile = join(ROOT, 'baseline-orbital-eat.json');
  const baseline = !args.baseline && existsSync(baselineFile)
    ? ((JSON.parse(readFileSync(baselineFile, 'utf8')) as { results: ProfileResult[] }).results.find((r) => r.profile === 'normal') ?? null)
    : null;
  printTable(results, baseline);

  let game: string | undefined;
  try { game = (await import('../src/game/game.config')).gameConfig.id; } catch { /* baseline / external url */ }
  const report = {
    at: new Date().toISOString(),
    url: args.baseline ? url : url.replace(/:\d+$/, ':<port>'),
    game: args.baseline ? 'orbital-eat (baseline)' : game,
    seconds: args.seconds,
    results,
    ...(baseline ? { baselineNormal: { avgFps: baseline.avgFps, p95Ms: baseline.p95Ms, over25: baseline.over25, maxMs: baseline.maxMs } } : {}),
  };
  writeFileSync(resolve(ROOT, args.out), JSON.stringify(report, null, 2) + '\n');
  console.log(`report → ${args.out}`);
  process.exit(results.every((r) => r.pass) ? 0 : 1);
}

void main();
