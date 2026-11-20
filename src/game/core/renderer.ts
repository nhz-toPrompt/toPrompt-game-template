/**
 * Renderer choice and render scale. LOCKED. No Phaser import.
 */
import type { RendererKind } from './types';

/** Pick WebGL unless the browser is software-rendering it (SwiftShader etc.) — then Canvas is faster. */
export function detectRenderer(): RendererKind {
  const forced = new URLSearchParams(window.location.search).get('renderer');
  if (forced === 'canvas' || forced === 'webgl') return forced;
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return 'canvas';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name) ? 'canvas' : 'webgl';
  } catch {
    return 'canvas';
  }
}

/**
 * Canvas pixels per logical unit (sharpness approach B).
 * WebGL: min(devicePixelRatio, 2). Canvas renderer (software path): always 1 — a 4× larger
 * backing store is not affordable without a GPU.
 */
export function computeRenderScale(renderer: RendererKind): number {
  // ?renderScale=1|2 forces a value (dev/test aid, e.g. pnpm test:camera compares 2 against 1).
  const forced = typeof window !== 'undefined' ? Number(new URLSearchParams(window.location.search).get('renderScale')) : NaN;
  if (forced === 1 || forced === 1.5 || forced === 2) return forced;
  if (renderer === 'canvas') return 1;
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  return Math.max(1, Math.min(dpr, 2));
}

/** Measure the display refresh rate with requestAnimationFrame (≈60, 90, 120, 144…). */
export function measureRefreshRate(frames = 20): Promise<number> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'undefined') return resolve(60);
    const times: number[] = [];
    const tick = (t: number) => {
      times.push(t);
      if (times.length <= frames) return void requestAnimationFrame(tick);
      const deltas = times.slice(1).map((v, i) => v - times[i]).sort((a, b) => a - b);
      const median = deltas[Math.floor(deltas.length / 2)] || 16.67;
      const hz = 1000 / median;
      // Snap to common refresh rates; anything odd falls back to 60.
      const common = [60, 75, 90, 100, 120, 144, 165, 240];
      const snapped = common.reduce((best, c) => (Math.abs(c - hz) < Math.abs(best - hz) ? c : best), 60);
      resolve(Math.abs(snapped - hz) < 6 ? snapped : 60);
    };
    requestAnimationFrame(tick);
  });
}
