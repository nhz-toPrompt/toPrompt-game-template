/**
 * pnpm test:camera [--url http://localhost:3000] [--headed]
 * Camera conformance: runs /dev-harness/camera at renderScale 1 (no patches = stock Phaser 3.90) and
 * renderScale 2 (hi-DPI cameras/tilesets), steps through every scenario and fails on any mismatch > 1 logical px.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import type { Probe } from '../src/game/core/dev/CameraConformanceScene';
import { startDev, stopDev } from './dev-server';

const STEPS = ['initial', 'scrolled', 'bounds', 'origin-bounds', 'zoomTo', 'pan', 'zoomOut', 'minimap-move', 'fade', 'flash'];
const TOL_PX = 1;
const TOL_RGB = 28;
const TILE = 64;

async function collect(page: Page, url: string, scale: number) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript({ content: 'window.__name = window.__name || ((f) => f);' });
  await page.goto(`${url}/dev-harness/camera?renderer=webgl&renderScale=${scale}`, { timeout: 120_000 });
  await page.waitForFunction(() => window.__CC__?.ready, null, { timeout: 90_000 });
  const probes: Probe[] = [];
  const mouse: Array<{ x: number; y: number }> = [];
  for (const step of STEPS) {
    probes.push(await page.evaluate((s) => window.__CC__!.step(s), step));
    if (step === 'scrolled' || step === 'zoomTo') {
      // Real DOM → canvas → world path: move the OS-level mouse to fixed CSS points.
      const box = (await page.locator('canvas').boundingBox())!;
      for (const [fx, fy] of [[0.25, 0.3], [0.7, 0.8]]) {
        await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
        await page.waitForTimeout(80);
        mouse.push(await page.evaluate(() => window.__CC__!.pointerWorld()));
      }
    }
  }
  const renderScale = await page.evaluate(() => window.__CC__!.renderScale);
  return { probes, mouse, errors, renderScale };
}

const near = (a: number, b: number, t = TOL_PX) => Math.abs(a - b) <= t;
const onTileEdge = (v: number) => { const m = ((v % TILE) + TILE) % TILE; return m <= TOL_PX || m >= TILE - TOL_PX; };
const rgbClose = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) <= TOL_RGB);

async function main() {
  const a = process.argv.slice(2);
  const urlArg = a.includes('--url') ? a[a.indexOf('--url') + 1] : undefined;
  const dev = urlArg ? null : await startDev(['/dev-harness/camera']);
  const url = urlArg ?? dev!.url;
  const browser = await chromium.launch({ headless: !a.includes('--headed') });
  try {
    const runs = [];
    for (const scale of [1, 2]) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
      runs.push(await collect(await ctx.newPage(), url, scale));
      await ctx.close();
    }
    const [ref, hi] = runs;
    const mismatches: string[] = [];
    const coverage = { points: 0, hits: 0, colors: 0 };
    if (ref.renderScale !== 1 || hi.renderScale !== 2) mismatches.push(`renderScale override failed (${ref.renderScale}, ${hi.renderScale})`);
    [...ref.errors.map((e) => `scale 1 error: ${e}`), ...hi.errors.map((e) => `scale 2 error: ${e}`)].forEach((e) => mismatches.push(e));

    ref.probes.forEach((r, i) => {
      const h = hi.probes[i];
      const tag = r.step;
      for (const group of ['cam', 'minimap', 'ui'] as const) {
        for (const k of Object.keys(r[group])) {
          const tol = k === 'zoom' ? 1e-6 : TOL_PX;
          if (!near(r[group][k], h[group][k], tol)) mismatches.push(`${tag} ${group}.${k}: ${r[group][k]} vs ${h[group][k]}`);
        }
      }
      if (r.culled !== h.culled) mismatches.push(`${tag} tilemap culledTiles: ${r.culled} vs ${h.culled}`);
      if (r.particles !== h.particles) mismatches.push(`${tag} particles alive: ${r.particles} vs ${h.particles}`);
      r.points.forEach((p, j) => {
        const q = h.points[j];
        coverage.points++;
        if (p.hits.length) coverage.hits++;
        const at = `${tag} @(${p.lx},${p.ly})`;
        if (!near(p.wx, q.wx) || !near(p.wy, q.wy)) mismatches.push(`${at} getWorldPoint: (${p.wx.toFixed(2)},${p.wy.toFixed(2)}) vs (${q.wx.toFixed(2)},${q.wy.toFixed(2)})`);
        if (!near(p.pwx, q.pwx) || !near(p.pwy, q.pwy)) mismatches.push(`${at} pointer.worldX/Y: (${p.pwx.toFixed(2)},${p.pwy.toFixed(2)}) vs (${q.pwx.toFixed(2)},${q.pwy.toFixed(2)})`);
        if (p.hits.join() !== q.hits.join()) mismatches.push(`${at} hit-test: [${p.hits}] vs [${q.hits}]`);
        if (p.tile !== q.tile && !onTileEdge(p.wx) && !onTileEdge(p.wy)) mismatches.push(`${at} tile index: ${p.tile} vs ${q.tile}`);
      });
      r.colors.forEach((c, j) => {
        coverage.colors++;
        const d = h.colors[j];
        const ok = r.colors[j].n.some((n) => rgbClose(n, d.c)) || d.n.some((n) => rgbClose(n, c.c));
        if (!ok) mismatches.push(`${tag} pixel #${j}: rgb(${c.c}) vs rgb(${d.c})`);
      });
    });
    ref.mouse.forEach((m, i) => {
      const n = hi.mouse[i];
      if (!near(m.x, n.x) || !near(m.y, n.y)) mismatches.push(`real mouse #${i} pointer.world: (${m.x.toFixed(2)},${m.y.toFixed(2)}) vs (${n.x.toFixed(2)},${n.y.toFixed(2)})`);
    });

    const summary = STEPS.map((s) => ({ step: s, mismatches: mismatches.filter((m) => m.startsWith(s + ' ')).length }));
    console.table(summary);
    console.log(`coverage: ${coverage.points} world/pointer/hit probes (${coverage.hits} with hits), ${coverage.colors} pixel probes, ${ref.mouse.length} real-mouse probes × ${STEPS.length} steps`);
    mismatches.slice(0, 40).forEach((m) => console.log('  ✗ ' + m));
    writeFileSync(resolve(__dirname, '..', 'smoke-artifacts', 'camera-conformance.json'), JSON.stringify({ mismatches, ref: ref.probes, hi: hi.probes }, null, 1));
    console.log(mismatches.length ? `test:camera FAILED — ${mismatches.length} mismatch(es)` : 'test:camera passed — renderScale 2 matches stock renderScale 1 within 1 logical px');
    process.exitCode = mismatches.length ? 1 : 0;
  } finally {
    await browser.close();
    if (dev) stopDev(dev.proc);
  }
}

void main();
