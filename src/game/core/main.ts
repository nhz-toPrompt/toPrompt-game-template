/**
 * Creates the Phaser game and wires the shell events. LOCKED.
 * Only reached through the dynamic import() in components/game/PhaserGame.tsx.
 */
import * as Phaser from 'phaser';
import { gameConfig } from '../game.config';
import { scenes as gameScenes } from '../scenes';
import { installHiDpiPatches } from './camera';
import { gameSize, type GameConfig } from './configSchema';
import { computeRenderScale, detectRenderer, measureRefreshRate } from './renderer';
import { EventBus } from './EventBus';
import { startQualityMonitor } from './quality';
import { settings } from './settings';
import { sound } from './soundSynth';
import { installDebug } from './debug';

interface Instance { host: HTMLElement; destroy: () => void }
declare global {
  interface Window { __TP_GAME__?: Instance }
}

export interface StartOptions {
  /** Dev harnesses only: run these scenes instead of src/game/scenes (the first one auto-starts). */
  scenes?: Phaser.Types.Scenes.SceneType[];
  /** Dev harnesses only: override parts of game.config (e.g. physics). */
  config?: Partial<GameConfig>;
}

/** core/camera.ts ports Phaser 3.90.0 internals (Camera.preRender, CameraManager, Tileset UVs). */
export const SUPPORTED_PHASER = '3.90.0';

export function startGame(parent: HTMLElement, opts: StartOptions = {}): { game: Phaser.Game; destroy: () => void } {
  if (Phaser.VERSION !== SUPPORTED_PHASER) {
    throw new Error(
      `[game] Phaser ${Phaser.VERSION} is installed but this foundation is pinned to Phaser ${SUPPORTED_PHASER}. ` +
      'core/camera.ts (hi-DPI cameras: a port of Camera.preRender plus CameraManager.add/fromJSON/onResize patches) and ' +
      `the Tileset.setImage patch are tied to ${SUPPORTED_PHASER} internals. Pin "phaser": "${SUPPORTED_PHASER}" again, ` +
      'or update core/camera.ts for the new version and re-verify with `pnpm test:camera` before changing SUPPORTED_PHASER.',
    );
  }
  // Exactly one game per page, whatever React or HMR do.
  window.__TP_GAME__?.destroy();
  installHiDpiPatches();
  const cfg: GameConfig = { ...gameConfig, ...opts.config };
  const scenes = opts.scenes ?? gameScenes;
  const { width, height } = gameSize(cfg);
  const renderer = detectRenderer();
  const renderScale = computeRenderScale(renderer);

  const physics: Phaser.Types.Core.PhysicsConfig | undefined =
    cfg.physics.engine === 'arcade'
      ? { default: 'arcade', arcade: { gravity: { x: 0, y: cfg.physics.gravityY }, debug: false } }
      : cfg.physics.engine === 'matter'
      ? { default: 'matter', matter: { gravity: { x: 0, y: cfg.physics.gravityY }, debug: false } }
      : undefined;

  const game = new Phaser.Game({
    type: renderer === 'canvas' ? Phaser.CANVAS : Phaser.AUTO,
    parent,
    // Sharpness approach B: the canvas is logical × renderScale; cameras are patched in core/camera.ts.
    width: Math.round(width * renderScale),
    height: Math.round(height * renderScale),
    backgroundColor: cfg.theme.background,
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    render: {
      antialias: !cfg.pixelArt,
      pixelArt: cfg.pixelArt,
      roundPixels: cfg.pixelArt,
      powerPreference: 'high-performance',
    },
    physics,
    input: { activePointers: 3 },
    disableContextMenu: true,
    audio: { noAudio: true },          // all sound goes through soundSynth
    banner: false,
    scene: scenes,
    // Registry values must exist before the first scene boots.
    callbacks: {
      preBoot: (g) => {
        g.registry.set('renderer', renderer);
        g.registry.set('renderScale', renderScale);
        g.registry.set('quality', 'high');
        g.registry.set('refreshRate', 60);
        g.registry.set('mode', 'endless');
        g.registry.set('seedOverride', null);
        g.registry.set('startSceneKey', cfg.startScene);
      },
    },
  });

  void settings.load();

  const off: Array<() => void> = [];
  off.push(EventBus.on('set-mode', (mode) => game.registry.set('mode', mode)));
  off.push(EventBus.on('start-level', ({ level, seed }) => {
    game.registry.set('seedOverride', seed ?? null);
    startFresh(game, cfg.startScene, level);
  }));
  off.push(EventBus.on('start-game', () => startFresh(game, cfg.startScene)));
  off.push(EventBus.on('restart-game', () => startFresh(game, cfg.startScene)));
  off.push(EventBus.on('toggle-pause', (paused) => {
    sound.setPaused(paused);
    if (paused) game.loop.sleep();
    else game.loop.wake();
  }));
  off.push(EventBus.on('toggle-mute', (muted) => sound.setMuted(muted)));
  off.push(startQualityMonitor(game));
  off.push(installDebug(game));

  // Match the Arcade fixed step to the display (60/120/144 Hz) so motion is smooth on high-refresh screens.
  let alive = true;
  measureRefreshRate().then((hz) => {
    if (!alive) return;
    game.registry.set('refreshRate', hz);
    if (cfg.physics.engine !== 'arcade') return;
    game.scene.getScenes(true).forEach((s) => (s.physics?.world as Phaser.Physics.Arcade.World | undefined)?.setFPS(hz));
  });

  let destroyed = false;
  const instance: Instance = {
    host: parent,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      alive = false;
      off.forEach((f) => f());
      sound.setPaused(false);
      game.destroy(true);
      if (window.__TP_GAME__ === instance) delete window.__TP_GAME__;
    },
  };
  window.__TP_GAME__ = instance;

  return {
    game,
    // Destroys whichever game currently lives in this host (it may have been replaced by HMR).
    destroy: () => {
      const current = window.__TP_GAME__;
      if (current && current.host === parent) current.destroy();
      else instance.destroy();
    },
  };
}

/** Stop every running gameplay scene (not 'Boot') and start the first one fresh. */
function startFresh(game: Phaser.Game, key: string, level = 1) {
  if (!game.loop.running) game.loop.wake();
  sound.setPaused(false);
  // Stop through the SceneManager, not each scene's ScenePlugin: ScenePlugin.stop() is queued until the next
  // step, so it would shut down the scene we are about to start (a dead, empty scene after Restart/Play again).
  // SceneManager.stop/start run immediately outside a game step and are queued in order inside one.
  game.scene.getScenes(false).forEach((s) => {
    if (s.scene.key !== 'Boot' && (s.scene.isActive() || s.scene.isPaused() || s.scene.isSleeping())) game.scene.stop(s.scene.key);
  });
  game.scene.start(key, { level, score: 0 });
}
