'use client';
/**
 * The screen around the game: HUD, overlays, settings, touch controls. LOCKED.
 * Reads gameConfig (never Phaser) and talks to the game only through EventBus.
 *
 * Status machine: loading → menu → playing ⇄ paused → levelcomplete | gameover → playing
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Maximize, Minimize, Pause, Volume2, VolumeX } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { EventBus } from '@/game/core/EventBus';
import { settings } from '@/game/core/settings';
import { storage, type ScoreEntry } from '@/game/core/storage';
import type { DialogPayload, GameOverPayload, GameStatus, LevelCompletePayload } from '@/game/core/types';
import { gameConfig } from '@/game/game.config';
import { cn } from '@/lib/utils';
import { PhaserGame } from './PhaserGame';
import { Hud } from './Hud';
import { TouchControls } from './TouchControls';
import { readableOn, useCoarsePointer, useSettings } from './hooks';
import { DialogOverlay } from './overlays/DialogOverlay';
import { GameOverOverlay } from './overlays/GameOverOverlay';
import { LevelCompleteOverlay } from './overlays/LevelCompleteOverlay';
import { PauseOverlay } from './overlays/PauseOverlay';
import { SettingsDialog } from './overlays/SettingsDialog';
import { StartOverlay } from './overlays/StartOverlay';

const cfg = gameConfig;
const noSubscribe = () => () => {};
const landscape = cfg.orientation === 'landscape';

/** Map config.theme onto the shadcn tokens so every component takes the game's colours. */
function themeVars(): Record<string, string> {
  const t = cfg.theme;
  const card = `color-mix(in oklch, ${t.background} 86%, ${t.text})`;
  return {
    '--background': t.background,
    '--foreground': t.text,
    '--card': card,
    '--card-foreground': t.text,
    '--popover': card,
    '--popover-foreground': t.text,
    '--primary': t.primary,
    '--primary-foreground': readableOn(t.primary),
    '--secondary': `color-mix(in oklch, ${t.background} 78%, ${t.text})`,
    '--secondary-foreground': t.text,
    '--muted': `color-mix(in oklch, ${t.background} 80%, ${t.text})`,
    '--muted-foreground': `color-mix(in oklch, ${t.text} 62%, ${t.background})`,
    '--accent': t.accent,
    '--accent-foreground': readableOn(t.accent),
    '--border': `color-mix(in oklch, ${t.text} 14%, transparent)`,
    '--input': `color-mix(in oklch, ${t.text} 18%, transparent)`,
    '--ring': t.primary,
    '--hud-heart': '#ff4d6d',
  };
}

const THEME_VARS = themeVars();

export function GameShell() {
  const [status, setStatus] = useState<GameStatus>('loading');
  const [stats, setStats] = useState<Record<string, string | number>>({});
  const [over, setOver] = useState<GameOverPayload | null>(null);
  const [level, setLevel] = useState<LevelCompletePayload | null>(null);
  const [dialog, setDialog] = useState<DialogPayload | null>(null);
  const [best, setBest] = useState(0);
  const [top, setTop] = useState<ScoreEntry[]>([]);
  const [mode, setMode] = useState<'daily' | 'endless'>('daily');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const isTouch = useCoarsePointer();
  const { muted } = useSettings();

  // Latest values for event handlers without re-subscribing.
  const st = useRef({ status, dialog, settingsOpen });
  useEffect(() => { st.current = { status, dialog, settingsOpen }; }, [status, dialog, settingsOpen]);

  const vars = THEME_VARS;
  // Radix dialogs and Sonner portal into <body>, so the tokens go on <html> too.
  useEffect(() => {
    const root = document.documentElement;
    Object.entries(vars).forEach(([k, v]) => root.style.setProperty(k, v));
    return () => Object.keys(vars).forEach((k) => root.style.removeProperty(k));
  }, [vars]);

  const refreshScores = useCallback(
    () => Promise.all([storage.getBest(), storage.getTop(5)]).then(([b, t]) => { setBest(b); setTop(t); }),
    [],
  );

  // Mirror status into __GAME_DEBUG__ (and anyone else listening).
  useEffect(() => { EventBus.emit('status', status); }, [status]);

  // ── game → shell ──
  useEffect(() => {
    Promise.all([storage.getBest(), storage.getTop(5)]).then(([b, t]) => { setBest(b); setTop(t); });
    const offs = [
      // A fresh game instance (first boot or a hot reload) always starts at the menu.
      EventBus.on('ready', () => {
        setStats({});
        setOver(null);
        setLevel(null);
        setDialog(null);
        setStatus('menu');
      }),
      EventBus.on('stat', ({ key, value }) => setStats((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }))),
      EventBus.on('game-over', (p) => {
        setOver(p);
        setDialog(null);
        setStatus('gameover');
        void refreshScores();
      }),
      EventBus.on('level-complete', (p) => {
        if (cfg.levels === 1) { EventBus.emit('next-level'); return; }
        setLevel(p);
        setDialog(null);
        setStatus('levelcomplete');
      }),
      EventBus.on('dialog', (d) => setDialog(d)),
      // A dialog answered outside the overlay (dev replays) closes it here too.
      EventBus.on('dialog-choice', ({ id }) => setDialog((d) => (d && d.id === id ? null : d))),
      // dev/test: __GAME_DEBUG__.startLevel / replay start a level directly from any screen.
      EventBus.on('start-level', () => {
        setStats({});
        setOver(null);
        setLevel(null);
        setDialog(null);
        setStatus('playing');
      }),
      EventBus.on('toast', ({ text }) => { toast(text); }),
    ];
    return () => offs.forEach((f) => f());
  }, [refreshScores]);

  // ── shell → game ──
  const play = useCallback(() => {
    if (cfg.features.dailyChallenge) EventBus.emit('set-mode', mode);
    setStats({});
    setOver(null);
    setLevel(null);
    setDialog(null);
    EventBus.emit(st.current.status === 'menu' ? 'start-game' : 'restart-game');
    setStatus('playing');
  }, [mode]);

  const pause = useCallback(() => {
    if (st.current.status !== 'playing') return;
    EventBus.emit('toggle-pause', true);
    setStatus('paused');
  }, []);

  const resume = useCallback(() => {
    if (st.current.status !== 'paused') return;
    EventBus.emit('toggle-pause', false);
    setStatus('playing');
  }, []);

  const restart = useCallback(() => {
    setStats({});
    setOver(null);
    setLevel(null);
    setDialog(null);
    EventBus.emit('restart-game');
    setStatus('playing');
  }, []);

  const nextLevel = useCallback(() => {
    setLevel(null);
    EventBus.emit('next-level');
    setStatus('playing');
  }, []);

  const chooseDialog = useCallback((choiceId?: string) => {
    const d = st.current.dialog;
    if (!d) return;
    setDialog(null);
    EventBus.emit('dialog-choice', { id: d.id, choiceId });
  }, []);

  const toggleMute = useCallback(() => EventBus.emit('toggle-mute', !settings.get().muted), []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
  }, []);

  const resetLocalData = useCallback(async () => {
    await storage.clear();
    settings.reset();
    await refreshScores();
    toast('Local data cleared');
  }, [refreshScores]);

  // ── keyboard: Space/Enter confirm, P/Esc pause ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || st.current.settingsOpen) return;
      const { status: s, dialog: d } = st.current;
      const confirm = e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter';
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (s === 'playing') pause();
        else if (s === 'paused') resume();
        return;
      }
      if (!confirm) return;
      if (s === 'menu' || s === 'gameover') { e.preventDefault(); play(); }
      else if (s === 'levelcomplete') { e.preventDefault(); nextLevel(); }
      else if (s === 'paused' && e.code !== 'Space') { e.preventDefault(); resume(); }
      else if (s === 'playing' && d && !d.choices?.length) { e.preventDefault(); chooseDialog(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [play, pause, resume, nextLevel, chooseDialog]);

  // ── auto-pause when the tab is hidden or the window loses focus ──
  useEffect(() => {
    const onHidden = () => { if (document.visibilityState === 'hidden') pause(); };
    const onBlur = () => pause();
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('blur', onBlur);
    };
  }, [pause]);

  useEffect(() => {
    const onFs = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const canFullscreen = useSyncExternalStore(noSubscribe, () => !!document.fullscreenEnabled, () => false);
  const showHud = status === 'playing' || status === 'paused';

  return (
    <div
      className={cn('game-root fixed inset-0 flex items-center justify-center overflow-hidden bg-background text-foreground', `game-font-${cfg.theme.font}`)}
      style={{ ...(vars as React.CSSProperties), backgroundColor: cfg.theme.background, height: '100dvh' }}
      data-status={status}
    >
      <div
        className="relative"
        style={{
          width: landscape ? 'min(100vw, calc(100dvh * 16 / 9))' : 'min(100vw, calc(100dvh * 9 / 16))',
          aspectRatio: landscape ? '16 / 9' : '9 / 16',
        }}
      >
        <PhaserGame />

        {/* HUD floats over the top edge of the game area. */}
        {showHud && (
          <div
            className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-2"
            style={{
              paddingTop: 'max(0.5rem, env(safe-area-inset-top))',
              paddingLeft: 'max(0.5rem, env(safe-area-inset-left))',
              paddingRight: 'max(0.5rem, env(safe-area-inset-right))',
            }}
          >
            <Hud items={cfg.hud} stats={stats} />
            <div className="pointer-events-auto flex shrink-0 items-center gap-0.5 rounded-lg bg-background/45 backdrop-blur-sm">
              <Button variant="ghost" size="icon" aria-label="Pause" onClick={pause} disabled={status !== 'playing'}>
                <Pause />
              </Button>
              <Button variant="ghost" size="icon" aria-label={muted ? 'Unmute' : 'Mute'} onClick={toggleMute}>
                {muted ? <VolumeX /> : <Volume2 />}
              </Button>
              {canFullscreen && (
                <Button variant="ghost" size="icon" aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} onClick={toggleFullscreen}>
                  {fullscreen ? <Minimize /> : <Maximize />}
                </Button>
              )}
            </div>
          </div>
        )}

        {status === 'loading' && (
          <div className="absolute inset-0 z-20 flex items-center justify-center">
            <Spinner className="size-8 text-foreground/70" />
          </div>
        )}
        {status === 'menu' && (
          <StartOverlay best={best} mode={mode} onMode={setMode} onPlay={play} onSettings={() => setSettingsOpen(true)} />
        )}
        {status === 'paused' && <PauseOverlay onResume={resume} onRestart={restart} onSettings={() => setSettingsOpen(true)} />}
        {status === 'levelcomplete' && level && <LevelCompleteOverlay payload={level} onNext={nextLevel} />}
        {status === 'gameover' && over && (
          <GameOverOverlay payload={over} top={top} onAgain={play} onSettings={() => setSettingsOpen(true)} />
        )}
        {status === 'playing' && dialog && <DialogOverlay dialog={dialog} onChoose={chooseDialog} />}
      </div>

      {isTouch && status === 'playing' && !dialog && <TouchControls scheme={cfg.controls.scheme} />}

      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} onReset={resetLocalData} />
    </div>
  );
}
