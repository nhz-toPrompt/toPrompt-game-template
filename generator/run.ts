/**
 * Runs one prompt through the steps: ① triage → ② plan → ③ config → ④ code → ⑤ checks ⇄ ⑥ fixer → ⑦ playtest ⇄ ⑥ → ⑧ report.
 * Owns timing, cost, checkpointing and the event log (runs/<id>/events.jsonl). Steps only touch the Workspace;
 * this file flushes it to the run app before checks and playtests.
 * LangGraph port: this is the graph — each step is a node, the fix loops are conditional edges.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CancelledError, CostCapError, RunContext, type RunOptions } from './context';
import type { CheckError, GamePlan, LooksScores, TriageResult } from './schemas';
import { validatePlanAgainstLevels } from './level-geometry';
import * as checks from './steps/checks';
import * as code from './steps/code';
import * as config from './steps/config';
import * as fixer from './steps/fixer';
import * as looks from './steps/looks';
import * as plan from './steps/plan';
import * as playtest from './steps/playtest';
import * as solutionsGen from './steps/solutions-gen';
import * as triage from './steps/triage';
import { Workspace } from './workspace';

export const REPO_ROOT = resolve(__dirname, '..');
const MAX_STATIC_ROUNDS = 3;
const MAX_RUNTIME_ROUNDS = 2;

export type RunStatus = 'running' | 'playable' | 'compiles' | 'failed' | 'unsupported' | 'cost_cap' | 'cancelled' | 'error';

export interface RunRequest {
  prompt: string;
  testId?: string;
  expectedStyle?: string;
  answers?: Record<string, string>;
  /** Interactive answers (single-run mode); receives the questions, returns answers. */
  ask?: (t: TriageResult) => Promise<Record<string, string>>;
  label?: string;
  /** Build even when triage says unsupported ("build anyway"): the plan builds the closest 2D single-player version. */
  force?: boolean;
  /** Called once with the run id and folder, before the first step (the UI uses it to follow the run). */
  onStart?: (id: string, runDir: string) => void;
}

export interface RunReport {
  id: string;
  testId?: string;
  label?: string;
  prompt: string;
  status: RunStatus;
  failedStep: string | null;
  failure: string | null;
  firstTry: boolean;
  fixerRounds: { static: number; runtime: number };
  /** Fix rounds that made things worse and were undone. */
  undoneRounds: Array<{ kind: 'static' | 'runtime'; round: number; before: number; after: number }>;
  errorRulesSeen: Record<string, number>;
  lastErrors: CheckError[];
  lockedRestored: string[];
  cost: { totalUsd: number; byStep: RunContext['byStep'] };
  times: { t_startScreen: number | null; t_playable: number | null; total: number };
  triage: { supported: boolean; style: string; expectedStyle?: string; styleMatch?: boolean; clarity: string; questions: number; offer?: string; reason?: string; forced?: boolean } | null;
  plan: { title: string; style: string; levels: number; files: number; solutionsRequired: boolean } | null;
  choices: string[];
  playtest: { passed: boolean; smoke: playtest.SmokeSummary | null; replay: playtest.ReplaySummary | null; rounds: number } | null;
  /** ⑦b: art review scores (out of 5 each) before and after the art-fix round, and what happened to the fix. */
  looks: {
    before: LooksScores; after: LooksScores | null; majorProblems: number; problems: number;
    outcome: 'not-needed' | 'kept' | 'undone-worse' | 'undone-checks' | 'undone-playtest' | 'no-screenshots' | 'error';
    note?: string;
  } | null;
  startedAt: string;
}

export interface RunCheckpoint {
  id: string;
  step: string;
  status: RunStatus;
  updatedAt: string;
  fixerRounds: { static: number; runtime: number };
  costUsd: number;
  answers?: Record<string, string>;
}

export function loadCheckpoint(runDir: string): RunCheckpoint | null {
  const f = join(runDir, 'checkpoint.json');
  if (!existsSync(f)) return null;
  try {
    return JSON.parse(readFileSync(f, 'utf8')) as RunCheckpoint;
  } catch {
    return null;
  }
}

/** Deterministic runtime failure severity score used by the runtime fixer regression guard. */
export function runtimeFailureCount(pt: playtest.PlaytestOutput): number {
  if (pt.passed) return 0;
  let n = 0;
  if (!pt.smoke) n += 10;
  else n += pt.smoke.failedChecks.length + pt.smoke.errors.length;
  if (pt.replay && !pt.replay.pass) {
    n += pt.replay.levels.filter((l) => !l.completed).length * 2;
    if (pt.replay.demo && !pt.replay.demo.completed) n += 2;
    if (pt.replay.lose && !pt.replay.lose.completed) n += 2;
    if (pt.replay.alternates) n += pt.replay.alternates.filter((a) => !a.completed).length * 2;
    if (pt.replay.uiTransitions) {
      for (const v of Object.values(pt.replay.uiTransitions)) if (v && !v.ok) n += 2;
    }
    n += pt.replay.errors.length;
  }
  return Math.max(1, n);
}

function newRunId(testId?: string): string {
  const ts = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  const rand = Math.random().toString(36).slice(2, 6);
  return `${ts}-${testId ?? 'gen'}-${rand}`;
}

export async function runOne(req: RunRequest, options: RunOptions, onEvent?: (e: string, p: Record<string, unknown>) => void): Promise<RunReport> {
  const id = newRunId(req.testId);
  const runDir = join(REPO_ROOT, 'runs', id);
  mkdirSync(runDir, { recursive: true });
  req.onStart?.(id, runDir);
  const ws = new Workspace();
  const ctx = new RunContext(id, runDir, join(runDir, 'app'), REPO_ROOT, ws, options);
  const t0 = Date.now();
  const eventsFile = join(runDir, 'events.jsonl');
  ctx.on((e, p) => {
    try { appendFileSync(eventsFile, JSON.stringify({ t: Date.now() - t0, e, ...p }) + '\n'); } catch { /* ignore disk race */ }
    onEvent?.(e, p);
  });

  const report: RunReport = {
    id, testId: req.testId, label: req.label, prompt: req.prompt, status: 'running', failedStep: null, failure: null, firstTry: false,
    fixerRounds: { static: 0, runtime: 0 }, undoneRounds: [], errorRulesSeen: {}, lastErrors: [], lockedRestored: [],
    cost: { totalUsd: 0, byStep: {} }, times: { t_startScreen: null, t_playable: null, total: 0 },
    triage: null, plan: null, choices: [], playtest: null, looks: null, startedAt: new Date().toISOString(),
  };
  const seen = (errs: CheckError[]) => { for (const e of errs) report.errorRulesSeen[e.rule] = (report.errorRulesSeen[e.rule] ?? 0) + 1; };
  let current = 'triage';
  let savedAnswers: Record<string, string> | undefined;
  let finalized = false;

  const flushMetadata = () => {
    report.cost = { totalUsd: ctx.total, byStep: ctx.byStep };
    report.times.total = Date.now() - t0;
    try {
      writeFileSync(join(runDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
      const cp: RunCheckpoint = {
        id,
        step: current,
        status: report.status,
        updatedAt: new Date().toISOString(),
        fixerRounds: { ...report.fixerRounds },
        costUsd: ctx.total,
        ...(savedAnswers ? { answers: savedAnswers } : {}),
      };
      writeFileSync(join(runDir, 'checkpoint.json'), JSON.stringify(cp, null, 2) + '\n');
    } catch { /* ignore */ }
  };
  flushMetadata();

  /** R16 plan↔levels consistency (never rewrite the plan to match bad code). */
  const planConsistencyErrors = (gp: GamePlan): CheckError[] =>
    validatePlanAgainstLevels(gp, ws.read('src/game/data/levels.ts')).map((i) => ({
      file: i.file, line: i.line, rule: i.rule, message: i.message,
    }));

  /** Deterministic top-down solutions from level grids (no LLM timings). Safe no-op for other styles. */
  const regenSolutions = async (gp: GamePlan) => {
    const out = await solutionsGen.step({ plan: gp }, ctx);
    if (out.errors.length) {
      seen(out.errors);
      report.lastErrors = [...report.lastErrors, ...out.errors];
    }
    return out;
  };

  const runChecks = async (gp?: GamePlan, opts?: { skipSolutionsRegen?: boolean }) => {
    ctx.checkCancelled();
    if (gp && !opts?.skipSolutionsRegen) await regenSolutions(gp);
    ws.flush(ctx.appDir);
    const c = await checks.step({}, ctx);
    if (gp) {
      const r16 = planConsistencyErrors(gp);
      if (r16.length) {
        c.errors.push(...r16);
        c.ok = false;
      }
    }
    report.lockedRestored.push(...c.restored);
    seen(c.errors);
    report.lastErrors = c.errors;
    ctx.emit('nodeProgress', { step: 'checks', status: 'detail', ok: c.ok, errors: c.errors.slice(0, 40), warnings: c.warnings.slice(0, 20), restored: c.restored });
    return c;
  };

  /** Static fix rounds until checks pass or the budget (shared by the whole run) is used up.
   *  A round that leaves MORE errors than it started with is undone (files put back) before the next round. */
  const fixStatic = async (gp: GamePlan, c: checks.ChecksOutput) => {
    let undone: fixer.FixInput['undone'];
    while (!c.ok && report.fixerRounds.static < MAX_STATIC_ROUNDS) {
      ctx.checkCancelled();
      current = 'fixer';
      report.fixerRounds.static++;
      const round = report.fixerRounds.static;
      const snap = ws.snapshot();
      const before = c;
      const out = await fixer.step({ kind: 'static', round, plan: gp, errors: c.errors, undone }, ctx);
      current = 'checks';
      c = await runChecks(gp);
      undone = undefined;
      if (!c.ok && c.errors.length > before.errors.length) {
        const files = ws.restore(snap, `undo-fix-static-${round}`);
        report.undoneRounds.push({ kind: 'static', round, before: before.errors.length, after: c.errors.length });
        ctx.emit('nodeProgress', { step: 'fixer', status: 'undone', kind: 'static', round, before: before.errors.length, after: c.errors.length, files });
        undone = { round, before: before.errors.length, after: c.errors.length, files: out.written };
        ws.flush(ctx.appDir);
        c = before;
        report.lastErrors = before.errors;
      }
    }
    return c;
  };

  try {
    // ① Triage
    ctx.emit('stage', { name: 'triage' });
    const tri = await triage.step({ prompt: req.prompt }, ctx);
    report.triage = {
      supported: tri.supported, style: tri.style, expectedStyle: req.expectedStyle,
      styleMatch: req.expectedStyle ? tri.style === req.expectedStyle : undefined,
      clarity: tri.clarity, questions: tri.questions.length, offer: tri.offer, reason: tri.reason,
      forced: !tri.supported && !!req.force,
    };
    ctx.emit('nodeProgress', { step: 'triage', status: 'detail', supported: tri.supported, style: tri.style, clarity: tri.clarity, reason: tri.reason, offer: tri.offer, addons: tri.addons, questions: tri.questions });
    if (!tri.supported && req.force) {
      ctx.emit('nodeProgress', { step: 'triage', status: 'overridden', reason: tri.reason, offer: tri.offer });
    } else if (!tri.supported) {
      report.status = 'unsupported';
      report.failure = `${tri.reason ?? ''} Offer: ${tri.offer ?? ''}`.trim();
      return finish();
    }
    const given = tri.questions.length && req.ask ? await req.ask(tri) : (req.answers ?? {});
    const answers = triage.resolveAnswers(tri, given);
    savedAnswers = answers;
    flushMetadata();

    // ② Plan
    ctx.checkCancelled();
    current = 'plan';
    ctx.emit('stage', { name: 'plan' });
    const gp = await plan.step({ prompt: req.prompt, triage: tri, answers, forced: !tri.supported && !!req.force }, ctx);
    writeFileSync(join(runDir, 'plan.json'), JSON.stringify(gp, null, 2));
    report.plan = { title: gp.config.title, style: gp.config.style, levels: gp.config.levels, files: gp.files.length, solutionsRequired: gp.solutionsRequired };
    report.choices = gp.choices;
    ctx.emit('nodeProgress', { step: 'plan', status: 'detail', title: gp.config.title, tagline: gp.config.tagline, style: gp.config.style, orientation: gp.config.orientation, levels: gp.config.levels, coreLoop: gp.design.coreLoop, files: gp.files.map((f) => f.path), choices: gp.choices, answers });
    flushMetadata();

    // ③ Config → start screen
    ctx.checkCancelled();
    current = 'config';
    ctx.emit('stage', { name: 'config' });
    await config.step({ plan: gp }, ctx);
    report.times.t_startScreen = Date.now() - t0;
    flushMetadata();

    // ④ Code
    ctx.checkCancelled();
    current = 'code';
    ctx.emit('stage', { name: 'code' });
    await code.step({ plan: gp }, ctx);
    flushMetadata();

    // ⑤ Checks (+ deterministic solutions + R16 plan consistency) ⇄ ⑥ static fixer
    current = 'checks';
    ctx.emit('stage', { name: 'checks' });
    let c = await fixStatic(gp, await runChecks(gp));
    flushMetadata();
    if (!c.ok) return fail('checks', `${c.errors.length} check error(s) after ${report.fixerRounds.static} fix round(s)`);
    if (!options.playtest) {
      report.status = 'compiles';
      report.firstTry = report.fixerRounds.static === 0;
      return finish();
    }

    // ⑦ Playtest ⇄ ⑥ runtime fixer (with snapshot/rollback regression guard)
    current = 'playtest';
    ctx.emit('stage', { name: 'playtest' });
    let pt = await playtest.step({ plan: gp, round: 0 }, ctx);
    let undoneRuntime: fixer.FixInput['undone'];
    while (!pt.passed && report.fixerRounds.runtime < MAX_RUNTIME_ROUNDS) {
      seen(runtimeCauses(pt));
      ctx.checkCancelled();
      current = 'fixer';
      report.fixerRounds.runtime++;
      const round = report.fixerRounds.runtime;
      const snap = ws.snapshot();
      const beforePt = pt;
      const beforeCount = runtimeFailureCount(beforePt);
      const fixOut = await fixer.step({ kind: 'runtime', round, plan: gp, errors: runtimeCauses(pt), runtimeReport: pt.report, undone: undoneRuntime }, ctx);
      const editedSolutionsOnly = fixOut.written.includes('data/solutions.ts')
        && !fixOut.written.includes('data/levels.ts')
        && !fixOut.written.includes('data/tuning.ts')
        && !fixOut.written.includes('entities/Board.ts');
      current = 'checks';
      c = await fixStatic(gp, await runChecks(gp, { skipSolutionsRegen: editedSolutionsOnly }));
      if (!c.ok) {
        const afterErrs = beforeCount + c.errors.length;
        const files = ws.restore(snap, `undo-fix-runtime-${round}`);
        report.undoneRounds.push({ kind: 'runtime', round, before: beforeCount, after: afterErrs });
        ctx.emit('nodeProgress', { step: 'fixer', status: 'undone', kind: 'runtime', round, before: beforeCount, after: afterErrs, files });
        ws.flush(ctx.appDir);
        undoneRuntime = { round, before: beforeCount, after: afterErrs, files: fixOut.written };
        pt = beforePt;
        continue;
      }
      current = 'playtest';
      pt = await playtest.step({ plan: gp, round }, ctx);
      const afterCount = runtimeFailureCount(pt);
      if (!pt.passed && afterCount > beforeCount) {
        const files = ws.restore(snap, `undo-fix-runtime-${round}`);
        report.undoneRounds.push({ kind: 'runtime', round, before: beforeCount, after: afterCount });
        ctx.emit('nodeProgress', { step: 'fixer', status: 'undone', kind: 'runtime', round, before: beforeCount, after: afterCount, files });
        ws.flush(ctx.appDir);
        undoneRuntime = { round, before: beforeCount, after: afterCount, files: fixOut.written };
        pt = beforePt;
      } else {
        undoneRuntime = undefined;
      }
    }
    report.playtest = { passed: pt.passed, smoke: pt.smoke, replay: pt.replay, rounds: report.fixerRounds.runtime + 1 };
    if (!pt.passed) {
      seen(runtimeCauses(pt));
      report.lastErrors = runtimeCauses(pt);
      return fail('playtest', pt.report.split('\n').slice(0, 4).join(' | ') || 'playtest failed');
    }
    report.status = 'playable';
    report.times.t_playable = Date.now() - t0;
    report.firstTry = report.fixerRounds.static === 0 && report.fixerRounds.runtime === 0;
    flushMetadata();

    // ⑦b Looks: review the screenshots; one art-fix round, kept only if the game still passes every playtest and
    // the second review scores at least as high. The playable verdict above always stands: an undone fix puts back
    // exactly the files that passed.
    if (options.looks !== false) {
      current = 'looks';
      ctx.emit('stage', { name: 'looks' });
      await runLooks(gp, pt);
    }
    return finish();
  } catch (e) {
    if (e instanceof CancelledError || options.signal?.aborted) {
      report.status = 'cancelled';
      report.failedStep = current;
      report.failure = 'stopped on request';
    } else if (e instanceof CostCapError) {
      report.status = 'cost_cap';
      report.failedStep = current;
      report.failure = e.message;
    } else {
      report.status = 'error';
      report.failedStep = current;
      report.failure = (e as Error).message?.slice(0, 2000) ?? String(e);
    }
    return finish();
  } finally {
    if (!finalized) {
      if (report.status === 'running') {
        report.status = options.signal?.aborted ? 'cancelled' : 'error';
        report.failedStep = current;
      }
      finish();
    }
  }

  /** Never turns a playable run into a failure: on any error or Stop the verified files are put back. */
  async function runLooks(gp: GamePlan, passed: playtest.PlaytestOutput): Promise<void> {
    const empty: LooksScores = { readability: 0, craft: 0, depth: 0, cohesion: 0 };
    if (!passed.shots.length) {
      report.looks = { before: empty, after: null, majorProblems: 0, problems: 0, outcome: 'no-screenshots' };
      ctx.emit('nodeProgress', { step: 'looks', status: 'skipped', reason: 'the playtest took no gameplay screenshots' });
      return;
    }
    let snap: Record<string, string> | null = null;
    const undo = (outcome: NonNullable<RunReport['looks']>['outcome'], note: string) => {
      const files = snap ? ws.restore(snap, 'undo-looks-fix') : [];
      if (snap) ws.flush(ctx.appDir);
      report.lastErrors = [];
      report.looks ??= { before: empty, after: null, majorProblems: 0, problems: 0, outcome };
      report.looks.outcome = outcome;
      report.looks.note = note;
      ctx.emit('nodeProgress', { step: 'looks', status: 'undone', outcome, note, files });
    };
    try {
      const before = await looks.review({ plan: gp, prompt: req.prompt, shots: passed.shots, round: 0 }, ctx);
      report.looks = { before: before.scores, after: null, majorProblems: before.problems.filter((p) => p.severity === 'major').length, problems: before.problems.length, outcome: 'not-needed' };
      if (!looks.needsFix(before)) return;
      ctx.checkCancelled();
      snap = ws.snapshot();
      await looks.fix({ plan: gp, review: before, shots: passed.shots }, ctx);
      current = 'checks';
      let c = await runChecks(gp);
      if (!c.ok) c = await fixStatic(gp, c);
      if (!c.ok) return undo('undone-checks', `${c.errors.length} check error(s) after the art fix`);
      current = 'playtest';
      const pt = await playtest.step({ plan: gp, round: 'looks' }, ctx);
      if (!pt.passed) return undo('undone-playtest', pt.report.split('\n').slice(0, 3).join(' | ') || 'playtest failed after the art fix');
      current = 'looks';
      if (!pt.shots.length) return undo('undone-worse', 'no screenshots after the art fix, so it could not be compared');
      const after = await looks.review({ plan: gp, prompt: req.prompt, shots: pt.shots, round: 1 }, ctx);
      report.looks.after = after.scores;
      if (looks.total(after.scores) < looks.total(before.scores)) return undo('undone-worse', `scored ${looks.total(after.scores)}/20 after the fix vs ${looks.total(before.scores)}/20 before`);
      report.looks.outcome = 'kept';
      report.playtest = { passed: pt.passed, smoke: pt.smoke, replay: pt.replay, rounds: (report.playtest?.rounds ?? 1) + 1 };
    } catch (e) {
      const why = e instanceof CancelledError || options.signal?.aborted ? 'stopped on request' : e instanceof CostCapError ? e.message : ((e as Error).message ?? String(e)).slice(0, 500);
      undo('error', `looks step: ${why} (the game is the version that passed the playtest)`);
    } finally {
      current = 'looks';
    }
  }

  function fail(stepName: string, why: string): RunReport {
    report.status = 'failed';
    report.failedStep = stepName;
    report.failure = why;
    return finish();
  }

  function finish(): RunReport {
    if (finalized) return report;
    finalized = true;
    flushMetadata();
    if (!options.keep) {
      // Keep source and logs; drop the heavy, re-creatable parts.
      try { rmSync(join(ctx.appDir, 'node_modules'), { recursive: true, force: true }); } catch { /* ignore */ }
      try { rmSync(join(ctx.appDir, '.next'), { recursive: true, force: true }); } catch { /* ignore */ }
    }
    ctx.emit('stage', { name: 'done', status: report.status });
    return report;
  }
}

/** Runtime failures as CheckError-like causes (for "error rules seen" and the summary's top causes). */
export function runtimeCauses(pt: playtest.PlaytestOutput): CheckError[] {
  const out: CheckError[] = [];
  if (!pt.smoke) out.push({ file: '(smoke)', line: 0, rule: 'SMOKE:crashed', message: 'smoke produced no report' });
  else {
    for (const c of pt.smoke.failedChecks) out.push({ file: '(smoke)', line: 0, rule: `SMOKE:${c}`, message: c });
    for (const e of pt.smoke.errors.slice(0, 3)) out.push({ file: '(page)', line: 0, rule: 'RUNTIME:error', message: e.slice(0, 200) });
  }
  if (pt.replay && !pt.replay.pass) {
    for (const l of pt.replay.levels.filter((x) => !x.completed)) out.push({ file: '(replay)', line: 0, rule: 'REPLAY:not-completed', message: `level ${l.level}: ${l.reasons.join(' | ').slice(0, 160)}` });
    if (pt.replay.demo && !pt.replay.demo.completed) out.push({ file: '(replay)', line: 0, rule: 'REPLAY:demo-failed', message: `demo: ${pt.replay.demo.reasons[pt.replay.demo.reasons.length - 1]?.slice(0, 160) ?? ''}` });
    if (pt.replay.lose && !pt.replay.lose.completed) out.push({ file: '(replay)', line: 0, rule: 'REPLAY:cannot-lose', message: `lose: ${pt.replay.lose.reasons[pt.replay.lose.reasons.length - 1]?.slice(0, 160) ?? ''}` });
    for (const a of (pt.replay.alternates ?? []).filter((x) => !x.completed)) {
      out.push({ file: '(replay)', line: 0, rule: 'REPLAY:alternate-failed', message: `${a.label}: ${a.reasons[a.reasons.length - 1]?.slice(0, 160) ?? ''}` });
    }
    for (const [k, v] of Object.entries(pt.replay.uiTransitions ?? {})) {
      if (v && !v.ok) out.push({ file: '(replay)', line: 0, rule: `REPLAY:ui-${k}`, message: v.reason?.slice(0, 160) ?? k });
    }
    for (const e of pt.replay.errors.slice(0, 2)) out.push({ file: '(replay)', line: 0, rule: 'REPLAY:error', message: e.slice(0, 200) });
  }
  return out;
}
