/**
 * Synthesized sound — Web Audio only, no audio files. LOCKED. No Phaser import.
 *
 * - One shared AudioContext, created lazily and unlocked on the first pointerdown/keydown/touchstart.
 * - master → (sfx bus, music bus). Mute ramps the master gain over 30 ms (no clicks) and persists via settings.
 * - Every voice has an envelope, disconnects itself when done, and at most 24 voices play at once (oldest dropped).
 */
import { settings } from './settings';

export type Wave = 'sine' | 'square' | 'triangle' | 'sawtooth';

export interface ToneOptions {
  freq: number;
  type?: Wave;
  /** Seconds, including attack, excluding release. */
  duration: number;
  /** Glide to this frequency over the duration. */
  slideTo?: number;
  /** 0..1, default 0.3. */
  volume?: number;
  /** Seconds, default 0.005. */
  attack?: number;
  /** Seconds, default 0.04. */
  release?: number;
  /** Start after this many seconds (for arpeggios). */
  delay?: number;
}

export interface NoiseOptions {
  duration: number;
  filter?: 'lowpass' | 'highpass' | 'bandpass';
  freq?: number;
  /** Filter frequency glide target. */
  slideTo?: number;
  volume?: number;
  attack?: number;
  release?: number;
  delay?: number;
}

export interface SequenceNote { freq: number | null; beats: number }
export interface SequenceOptions {
  bpm?: number;
  type?: Wave;
  volume?: number;
  loop?: boolean;
  /** 'music' (default) follows the Music setting; 'sfx' follows Sound only. */
  bus?: 'music' | 'sfx';
}

export const PRESETS = ['jump', 'collect', 'hit', 'shoot', 'explosion', 'powerUp', 'click', 'win', 'gameOver', 'levelUp'] as const;
export type PresetName = (typeof PRESETS)[number];

const MAX_VOICES = 24;
const MASTER_VOLUME = 0.7;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let sfxBus: GainNode | null = null;
let musicBus: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let paused = false;

interface Voice { gain: GainNode; sources: AudioScheduledSourceNode[]; end: number; done: boolean }
const voices: Voice[] = [];

function getCtx(): AudioContext | null {
  if (ctx) return ctx;
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor({ latencyHint: 'interactive' });
  } catch {
    return null;
  }
  master = ctx.createGain();
  master.gain.value = settings.get().muted ? 0 : MASTER_VOLUME;
  master.connect(ctx.destination);
  sfxBus = ctx.createGain();
  sfxBus.connect(master);
  musicBus = ctx.createGain();
  musicBus.gain.value = settings.get().music ? 1 : 0;
  musicBus.connect(master);
  // 1 s of white noise, reused by every noise voice.
  noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return ctx;
}

function ramp(param: AudioParam, to: number, seconds: number) {
  if (!ctx) return;
  const t = ctx.currentTime;
  param.cancelScheduledValues(t);
  param.setValueAtTime(param.value, t);
  param.linearRampToValueAtTime(to, t + seconds);
}

// ── unlock on first gesture ──────────────────────────────────────────────
let unlockInstalled = false;
function installUnlock() {
  if (unlockInstalled || typeof window === 'undefined') return;
  unlockInstalled = true;
  const events = ['pointerdown', 'keydown', 'touchstart'] as const;
  const unlock = () => {
    const c = getCtx();
    if (!c) return;
    if (c.state !== 'running' && !paused) void c.resume().catch(() => {});
    // A silent one-sample buffer fully unlocks iOS Safari.
    try {
      const b = c.createBuffer(1, 1, c.sampleRate);
      const src = c.createBufferSource();
      src.buffer = b;
      src.connect(c.destination);
      src.start(0);
      src.onended = () => src.disconnect();
    } catch { /* ignore */ }
    if (c.state === 'running' || c.state === 'suspended') {
      events.forEach((e) => window.removeEventListener(e, unlock, true));
    }
  };
  events.forEach((e) => window.addEventListener(e, unlock, { capture: true, passive: true }));
}
installUnlock();

// React to settings (mute / music) from anywhere: shell buttons, Settings dialog, storage load.
if (typeof window !== 'undefined') {
  settings.subscribe((s) => {
    if (master) ramp(master.gain, s.muted ? 0 : MASTER_VOLUME, 0.03);
    if (musicBus) ramp(musicBus.gain, s.music ? 1 : 0, 0.03);
  });
}

// ── voices ───────────────────────────────────────────────────────────────
function prune(now: number) {
  for (let i = voices.length - 1; i >= 0; i--) if (voices[i].done || voices[i].end < now) voices.splice(i, 1);
}

function claimVoice(v: Voice) {
  if (!ctx) return;
  prune(ctx.currentTime);
  while (voices.length >= MAX_VOICES) {
    const oldest = voices.shift()!;
    try {
      const t = ctx.currentTime;
      oldest.gain.gain.cancelScheduledValues(t);
      oldest.gain.gain.setValueAtTime(oldest.gain.gain.value, t);
      oldest.gain.gain.linearRampToValueAtTime(0, t + 0.01);
      oldest.sources.forEach((s) => s.stop(t + 0.015));
    } catch { /* already stopped */ }
  }
  voices.push(v);
}

function envelope(g: GainNode, start: number, attack: number, duration: number, release: number, volume: number) {
  const p = g.gain;
  p.setValueAtTime(0, start);
  p.linearRampToValueAtTime(volume, start + attack);
  const sustainEnd = Math.max(start + attack, start + duration);
  p.setValueAtTime(volume, sustainEnd);
  p.linearRampToValueAtTime(0, sustainEnd + release);
  return sustainEnd + release;
}

function tone(o: ToneOptions, bus: GainNode | null = sfxBus): void {
  const c = getCtx();
  if (!c || !bus) return;
  const start = c.currentTime + (o.delay ?? 0) + 0.001;
  const attack = o.attack ?? 0.005;
  const release = o.release ?? 0.04;
  const osc = c.createOscillator();
  osc.type = o.type ?? 'square';
  osc.frequency.setValueAtTime(Math.max(1, o.freq), start);
  if (o.slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.slideTo), start + o.duration);
  const g = c.createGain();
  // Square/saw are perceptually louder; tame them so presets sit at the same level.
  const typeGain = osc.type === 'square' || osc.type === 'sawtooth' ? 0.5 : 1;
  const end = envelope(g, start, attack, o.duration, release, (o.volume ?? 0.3) * typeGain);
  osc.connect(g).connect(bus);
  const v: Voice = { gain: g, sources: [osc], end, done: false };
  osc.onended = () => { v.done = true; osc.disconnect(); g.disconnect(); };
  claimVoice(v);
  osc.start(start);
  osc.stop(end + 0.02);
}

function noise(o: NoiseOptions): void {
  const c = getCtx();
  if (!c || !sfxBus || !noiseBuffer) return;
  const start = c.currentTime + (o.delay ?? 0) + 0.001;
  const src = c.createBufferSource();
  src.buffer = noiseBuffer;
  src.loop = true;
  const g = c.createGain();
  const end = envelope(g, start, o.attack ?? 0.003, o.duration, o.release ?? 0.05, o.volume ?? 0.3);
  let last: AudioNode = src;
  let filter: BiquadFilterNode | null = null;
  if (o.filter) {
    filter = c.createBiquadFilter();
    filter.type = o.filter;
    filter.frequency.setValueAtTime(o.freq ?? 1000, start);
    if (o.slideTo) filter.frequency.exponentialRampToValueAtTime(Math.max(20, o.slideTo), start + o.duration);
    last.connect(filter);
    last = filter;
  }
  last.connect(g).connect(sfxBus);
  const v: Voice = { gain: g, sources: [src], end, done: false };
  src.onended = () => { v.done = true; src.disconnect(); filter?.disconnect(); g.disconnect(); };
  claimVoice(v);
  src.start(start, Math.random() * 0.5);
  src.stop(end + 0.02);
}

/** Simple step sequencer for music loops. Returns stop(). */
function sequence(notes: SequenceNote[], opts: SequenceOptions = {}): () => void {
  const c = getCtx();
  if (!c || notes.length === 0) return () => {};
  const bus = opts.bus === 'sfx' ? sfxBus : musicBus;
  const beat = 60 / (opts.bpm ?? 120);
  const type = opts.type ?? 'triangle';
  const volume = opts.volume ?? 0.12;
  let i = 0;
  let next = c.currentTime + 0.05;
  let stopped = false;
  const LOOKAHEAD = 0.15;
  const schedule = () => {
    if (stopped || !ctx) return;
    while (next < ctx.currentTime + LOOKAHEAD) {
      if (i >= notes.length) {
        if (!opts.loop) { stop(); return; }
        i = 0;
      }
      const n = notes[i++];
      const dur = n.beats * beat;
      if (n.freq != null && n.freq > 0 && next >= ctx.currentTime) {
        tone({ freq: n.freq, type, duration: Math.max(0.03, dur * 0.85), volume, attack: 0.01, release: 0.05, delay: next - ctx.currentTime }, bus);
      }
      next += dur;
    }
  };
  const timer = window.setInterval(schedule, 25);
  schedule();
  function stop() {
    if (stopped) return;
    stopped = true;
    window.clearInterval(timer);
  }
  return stop;
}

function play(name: PresetName): void {
  switch (name) {
    case 'jump':
      tone({ freq: 280, slideTo: 620, type: 'square', duration: 0.11, volume: 0.28 });
      break;
    case 'collect':
      tone({ freq: 880, type: 'triangle', duration: 0.05, volume: 0.3 });
      tone({ freq: 1320, type: 'triangle', duration: 0.09, volume: 0.3, delay: 0.05 });
      break;
    case 'hit':
      noise({ duration: 0.09, filter: 'lowpass', freq: 1800, slideTo: 300, volume: 0.35 });
      tone({ freq: 170, slideTo: 60, type: 'square', duration: 0.12, volume: 0.3 });
      break;
    case 'shoot':
      tone({ freq: 950, slideTo: 220, type: 'square', duration: 0.09, volume: 0.22 });
      break;
    case 'explosion':
      noise({ duration: 0.24, filter: 'lowpass', freq: 1400, slideTo: 120, volume: 0.45, release: 0.05 });
      tone({ freq: 120, slideTo: 38, type: 'sine', duration: 0.24, volume: 0.45 });
      break;
    case 'powerUp':
      tone({ freq: 380, slideTo: 1240, type: 'triangle', duration: 0.22, volume: 0.3 });
      tone({ freq: 570, slideTo: 1860, type: 'sine', duration: 0.22, volume: 0.12 });
      break;
    case 'click':
      tone({ freq: 1250, type: 'sine', duration: 0.025, volume: 0.18, release: 0.02 });
      break;
    case 'win':
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone({ freq: f, type: 'triangle', duration: 0.08, volume: 0.28, delay: i * 0.055 }));
      break;
    case 'gameOver':
      tone({ freq: 440, slideTo: 110, type: 'square', duration: 0.26, volume: 0.26 });
      break;
    case 'levelUp':
      [659.25, 880, 1318.5].forEach((f, i) => tone({ freq: f, type: 'triangle', duration: 0.08, volume: 0.28, delay: i * 0.07 }));
      break;
  }
}

export const sound = {
  tone: (o: ToneOptions) => tone(o),
  noise,
  sequence,
  play,
  /** Mute/unmute everything (ramped, persisted). */
  setMuted(muted: boolean) {
    settings.set('muted', muted);
  },
  isMuted(): boolean {
    return settings.get().muted;
  },
  /** Music on/off (persisted). */
  setMusic(on: boolean) {
    settings.set('music', on);
  },
  /** Suspend audio while the game is paused (stops music mid-note), resume after. */
  setPaused(p: boolean) {
    paused = p;
    if (!ctx) return;
    if (p) void ctx.suspend().catch(() => {});
    else void ctx.resume().catch(() => {});
  },
  /** For diagnostics/tests. */
  get state(): AudioContextState | 'none' {
    return ctx?.state ?? 'none';
  },
};
