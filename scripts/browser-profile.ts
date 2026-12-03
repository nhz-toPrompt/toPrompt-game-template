/** Shared Playwright Chromium launch options & playtest profile resolution (normal vs headless CI). */
import { chromium, type Browser } from '@playwright/test';

export type PlaytestProfile = 'normal' | 'headless';

export const HEADLESS_SWIFTSHADER_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-webgl',
  '--enable-unsafe-swiftshader',
  // detectRenderer() selects Phaser.CANVAS when WebGL is SwiftShader; keep 2D canvas on CPU so Chromium
  // doesn't bounce every 1280×720 Canvas2D frame through SwiftShader software GL at ~30 fps.
  '--disable-accelerated-2d-canvas',
  '--ignore-gpu-blocklist',
  '--disable-dev-shm-usage',
  '--no-sandbox',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
];

export const NORMAL_GPU_ARGS = [
  '--ignore-gpu-blocklist',
  '--enable-gpu-rasterization',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
];

export function resolvePlaytestProfile(explicit?: string): PlaytestProfile {
  const raw = (explicit ?? process.env.TP_PLAYTEST_PROFILE ?? '').trim().toLowerCase();
  if (raw === 'headless' || raw === 'ci') return 'headless';
  return 'normal';
}

export async function launchPlaywrightBrowser(profile: 'normal' | 'cpu4x' | 'nogpu' | 'cpu6x' | 'headless', headed = false): Promise<Browser> {
  if (profile === 'nogpu') {
    return chromium.launch({
      headless: true,
      args: ['--disable-gpu', '--disable-dev-shm-usage', '--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
    });
  }
  if (profile === 'headless') {
    return chromium.launch({ headless: true, args: HEADLESS_SWIFTSHADER_ARGS });
  }
  return chromium.launch({ headless: !headed && profile === 'normal' ? false : false, args: NORMAL_GPU_ARGS });
}
