/**
 * ⑦ Playtest (no AI, local only): dev server → smoke (normal or headless profile) → replay every level solution.
 * Only this step can make a run "playable". Failures become a runtime report for the ⑥ fixer.
 * LangGraph port: the convergence gate after delivery (smoke in the sandbox + solution replay).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolvePlaytestProfile, type PlaytestProfile } from '../../scripts/browser-profile';
import type { RunContext } from '../context';
import { exec, startDevServer } from '../proc';
import type { GamePlan } from '../schemas';

export interface SmokeSummary {
  pass: boolean; avgFps: number; p95Ms: number; over25: number; over50?: number; renderer: string | null;
  errors: string[]; failedChecks: string[]; profile?: PlaytestProfile;
}
export interface ProofSummary { completed: boolean; attempts: number; reasons: string[]; trace?: Array<{ after: string; t: number; state: unknown }>; stat?: string; min?: number }
export interface ReplaySummary {
  pass: boolean;
  levels: Array<{ level: number; completed: boolean; attempts: number; reasons: string[]; trace?: Array<{ after: string; t: number; state: unknown }> }>;
  /** R15: the endless game's demo raised its stat (core mechanic works). */
  demo?: ProofSummary;
  /** R15: the lose script ended in a lost game over; null = the game declared it cannot be lost. */
  lose?: ProofSummary | null;
  /** Alternate / story branch proofs. */
  alternates?: Array<ProofSummary & { label: string; expect: string }>;
  /** Real UI button transitions verified during replay. */
  uiTransitions?: {
    nextLevel?: { ok: boolean; reason?: string };
    playAgain?: { ok: boolean; reason?: string };
    pauseRestart?: { ok: boolean; reason?: string };
  };
  errors: string[];
  debug?: unknown;
}
export interface PlaytestOutput {
  passed: boolean; smoke: SmokeSummary | null; replay: ReplaySummary | null; report: string; ms: number;
  /** Gameplay screenshots for the looks review (runs/<id>/shots/<round>/look-N.jpg; may be empty). */
  shots: string[];
}

/**
 * Playtests of concurrent runs (gen:test --concurrency N) take turns: two smoke tests measuring frame times at
 * once would fail the fps bar because of each other. AI steps of other runs keep running meanwhile.
 */
let queue: Promise<unknown> = Promise.resolve();

let running = 0;

export function step(input: { plan: GamePlan; round: number | string }, ctx: RunContext): Promise<PlaytestOutput> {
  if (running > 0) ctx.emit('nodeProgress', { step: 'playtest', status: 'queued', round: input.round, waitingFor: running });
  running++;
  const turn = queue.then(() => runPlaytest(input, ctx)).finally(() => { running--; });
  queue = turn.catch(() => undefined);
  return turn;
}

async function runPlaytest(input: { plan: GamePlan; round: number | string }, ctx: RunContext): Promise<PlaytestOutput> {
  ctx.checkCancelled(); // a stopped run waiting in the playtest queue does not start its playtest
  const profile: PlaytestProfile = ctx.options.playtestProfile ?? resolvePlaytestProfile();
  ctx.emit('nodeProgress', { step: 'playtest', status: 'start', round: input.round, profile });
  const t0 = Date.now();
  const dir = ctx.runDir;
  const tag = `r${input.round}`;
  let dev;
  try {
    dev = await startDevServer(ctx.appDir, ctx.options.signal);
  } catch (e) {
    ctx.checkCancelled();
    const report = `The dev server did not start:\n${(e as Error).message.slice(-3000)}`;
    ctx.emit('nodeProgress', { step: 'playtest', status: 'done', passed: false });
    return { passed: false, smoke: null, replay: null, report, ms: Date.now() - t0, shots: [] };
  }
  try {
    ctx.emit('stage', { name: 'smoke' });
    const smokeOut = join(dir, `smoke-${tag}.json`);
    const shotDir = join(dir, 'shots', tag);
    await exec('pnpm', ['-s', 'smoke', '--url', dev.url, '--profile', profile, '--seconds', '6', '--out', smokeOut, '--shots', shotDir], ctx.appDir, 5 * 60 * 1000, ctx.options.signal);
    const shots = ['look-1.jpg', 'look-2.jpg'].map((f) => join(shotDir, f)).filter((f) => existsSync(f));
    ctx.checkCancelled();
    const smoke = readSmoke(smokeOut, profile);

    let replay: ReplaySummary | null = null;
    const hasSolutions = existsSync(join(ctx.appDir, 'src/game/data/solutions.ts'));
    if (input.plan.solutionsRequired || hasSolutions) {
      ctx.emit('stage', { name: 'replay' });
      const replayOut = join(dir, `replay-${tag}.json`);
      await exec('pnpm', ['-s', 'replay', '--url', dev.url, '--profile', profile, '--json', replayOut], ctx.appDir, 10 * 60 * 1000, ctx.options.signal);
      ctx.checkCancelled();
      replay = readReplay(replayOut, input.plan.solutionsRequired);
    }
    const passed = !!smoke?.pass && (replay ? replay.pass : true);
    const report = buildReport(smoke, replay, dev.log());
    ctx.emit('nodeProgress', { step: 'playtest', status: 'done', passed, profile, smoke: smoke?.pass ?? false, replay: replay?.pass ?? null });
    ctx.emit('nodeProgress', {
      step: 'playtest', status: 'detail', round: input.round, passed, profile,
      smoke: smoke && { pass: smoke.pass, avgFps: smoke.avgFps, p95Ms: smoke.p95Ms, over25: smoke.over25, over50: smoke.over50, failedChecks: smoke.failedChecks, errors: smoke.errors.slice(0, 5) },
      replay: replay && {
        pass: replay.pass, levels: replay.levels.map((l) => ({ level: l.level, completed: l.completed, attempts: l.attempts, reasons: l.reasons })), errors: replay.errors.slice(0, 5),
        demo: replay.demo && { completed: replay.demo.completed, attempts: replay.demo.attempts, reasons: replay.demo.reasons, stat: replay.demo.stat, min: replay.demo.min },
        lose: replay.lose === null ? null : replay.lose && { completed: replay.lose.completed, attempts: replay.lose.attempts, reasons: replay.lose.reasons },
        alternates: replay.alternates?.map((a) => ({ label: a.label, expect: a.expect, completed: a.completed, reasons: a.reasons })),
        uiTransitions: replay.uiTransitions,
      },
    });
    return { passed, smoke, replay, report, ms: Date.now() - t0, shots };
  } finally {
    dev.stop();
  }
}

function readSmoke(file: string, profile: PlaytestProfile): SmokeSummary | null {
  if (!existsSync(file)) return null;
  const j = JSON.parse(readFileSync(file, 'utf8')) as { results: Array<{ pass: boolean; avgFps: number; p95Ms: number; over25: number; over50?: number; renderer: string | null; errors: string[]; checks: Record<string, boolean> }> };
  const r = j.results[0];
  if (!r) return null;
  return {
    pass: r.pass, avgFps: r.avgFps, p95Ms: r.p95Ms, over25: r.over25, over50: r.over50, renderer: r.renderer, errors: r.errors,
    failedChecks: Object.entries(r.checks).filter(([, v]) => !v).map(([k]) => k),
    profile,
  };
}

export function readReplay(file: string, required: boolean): ReplaySummary | null {
  if (!existsSync(file)) return { pass: !required, levels: [], errors: ['replay produced no report'] };
  type RawProof = { completed: boolean; attempts: number; results: Array<{ reason: string; trace?: Array<{ after: string; t: number; state: unknown }> }>; debug?: unknown; stat?: string; min?: number };
  const j = JSON.parse(readFileSync(file, 'utf8')) as {
    passed: boolean;
    levels: Array<{ level: number; completed: boolean; attempts: number; results: Array<{ reason: string; trace?: Array<{ after: string; t: number; state: unknown }> }>; debug?: unknown }>;
    errors: string[];
    note?: string;
    demo?: RawProof;
    lose?: RawProof | null;
    alternates?: Array<RawProof & { label: string; expect: string }>;
    uiTransitions?: ReplaySummary['uiTransitions'];
    partial?: boolean;
  };
  const proof = (p: RawProof): ProofSummary => ({ completed: p.completed, attempts: p.attempts, reasons: p.results.map((r) => r.reason), trace: p.completed ? undefined : p.results[p.results.length - 1]?.trace, stat: p.stat, min: p.min });
  return {
    pass: j.passed && !j.partial,
    demo: j.demo ? proof(j.demo) : undefined,
    lose: j.lose === null ? null : j.lose ? proof(j.lose) : undefined,
    alternates: j.alternates?.map((a) => ({ ...proof(a), label: a.label, expect: a.expect })),
    uiTransitions: j.uiTransitions,
    levels: j.levels.map((l) => ({ level: l.level, completed: l.completed, attempts: l.attempts, reasons: l.results.map((r) => r.reason), trace: l.completed ? undefined : l.results[l.results.length - 1]?.trace })),
    errors: j.errors.concat(j.note ? [j.note] : [], j.partial ? ['the replay was killed before it finished (time limit); results above are what it got through'] : []),
    debug: j.levels.filter((l) => !l.completed).map((l) => ({ level: l.level, debug: l.debug })),
  };
}

const CHECK_MEANING: Record<string, string> = {
  startOverlay: 'the start screen did not appear',
  playingAfterSpace: 'pressing Space on the start screen did not start the game',
  canvasChanges: 'the canvas did not change for 1 s while playing (the game looks frozen: animate something or the game is stuck)',
  statEvents: 'no this.stat(...) call happened while playing',
  oneCanvas: 'more than one canvas exists',
  restartWorks: 'restarting after game over did not leave a running scene',
  noErrors: 'page or console errors happened',
  fps: 'the frame rate bar was missed: something heavy runs every frame',
  completed: 'the smoke run crashed',
};

export function buildReport(smoke: SmokeSummary | null, replay: ReplaySummary | null, devLog: string): string {
  const out: string[] = [];
  if (!smoke) out.push('- The smoke test produced no report (it crashed).');
  else if (!smoke.pass) {
    for (const c of smoke.failedChecks) {
      if (c === 'fps') {
        const bar = smoke.profile === 'headless'
          ? 'avg < 35 fps, p95 > 45 ms, or > 5 frames over 50 ms (headless SwiftShader)'
          : 'avg < 58 fps or > 2 frames over 25 ms';
        out.push(`- smoke: the frame rate bar was missed (${bar}): something heavy runs every frame`);
      } else {
        out.push(`- smoke: ${CHECK_MEANING[c] ?? c}`);
      }
    }
    for (const e of smoke.errors.slice(0, 8)) out.push(`- error: ${e.slice(0, 600)}`);
    out.push(`- frame timing: avg ${smoke.avgFps} fps, p95 ${smoke.p95Ms} ms, ${smoke.over25} frames > 25 ms${smoke.over50 != null ? `, ${smoke.over50} frames > 50 ms` : ''}`);
  }
  if (replay && !replay.pass) {
    for (const l of replay.levels.filter((x) => !x.completed)) out.push(`- replay level ${l.level}: not completed after ${l.attempts} attempt(s): ${l.reasons.join(' | ')}`);
    if (replay.demo && !replay.demo.completed) out.push(`- demo FAILED (the core mechanic does not work through real input): data/solutions.ts demo should raise ${replay.demo.stat} to ≥ ${replay.demo.min} (surviving ≥ 4.5s), but after ${replay.demo.attempts} attempt(s): ${replay.demo.reasons[replay.demo.reasons.length - 1]}`);
    if (replay.lose && !replay.lose.completed) out.push(`- lose FAILED (the game cannot be lost): data/solutions.ts lose should end in a lost game over, but after ${replay.lose.attempts} attempt(s): ${replay.lose.reasons[replay.lose.reasons.length - 1]}`);
    for (const a of (replay.alternates ?? []).filter((x) => !x.completed)) {
      out.push(`- alternate "${a.label}" (expect=${a.expect}) FAILED: ${a.reasons[a.reasons.length - 1]}`);
    }
    for (const [k, v] of Object.entries(replay.uiTransitions ?? {})) {
      if (v && !v.ok) out.push(`- UI transition ${k} FAILED: ${v.reason ?? 'transition did not leave an active reset scene'}`);
    }
    for (const e of replay.errors.slice(0, 6)) out.push(`- replay error: ${e.slice(0, 600)}`);
    if (Array.isArray(replay.debug) && replay.debug.length) out.push(`- game state when the replay failed: ${JSON.stringify(replay.debug).slice(0, 1500)}`);
    const traced = [
      ...replay.levels.filter((x) => !x.completed && x.trace?.length).map((l) => ({ name: `level ${l.level}`, trace: l.trace! })),
      ...(replay.demo && !replay.demo.completed && replay.demo.trace?.length ? [{ name: 'demo', trace: replay.demo.trace }] : []),
      ...(replay.lose && !replay.lose.completed && replay.lose.trace?.length ? [{ name: 'lose', trace: replay.lose.trace }] : []),
      ...(replay.alternates ?? []).filter((a) => !a.completed && a.trace?.length).map((a) => ({ name: `alternate:${a.label}`, trace: a.trace! })),
    ];
    for (const l of traced.slice(0, 3)) {
      const lines = [`- replay trace, ${l.name} (game state before each new input and at the end; sprites = texture → world x,y; ×N = count only):`];
      let size = 0;
      for (const e of l.trace!) {
        const line = `    after [${e.after}] @${e.t}ms: ${JSON.stringify(e.state).slice(0, 500)}`;
        if (size + line.length > 4000) { lines.push('    … (trace cut)'); break; }
        lines.push(line);
        size += line.length;
      }
      out.push(lines.join('\n'));
    }
  }
  const allErrors = [...(smoke?.errors ?? []), ...(replay?.errors ?? [])].join('\n');
  if (/getLength|collideSpriteVsGroup|collideHandler/.test(allErrors)) out.push('- hint: a physics collider/overlap still points at a group or body that a scene restart destroyed. Create groups, colliders and overlaps in onCreate on every start (never keep them in module or class-static variables across restarts), and destroy colliders you add later in onShutdown.');
  const compile = devLog.split('\n').filter((l) => /error|Error|⨯/.test(l)).slice(-8).join('\n');
  if (compile && out.length) out.push(`- dev server log (errors):\n${compile.slice(0, 2000)}`);
  return out.join('\n');
}
