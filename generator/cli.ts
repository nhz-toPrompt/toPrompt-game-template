/**
 * pnpm gen "<prompt>" | --prompt-file <file> [--answers '{"q1":"..."}'] [--no-playtest] [--no-looks] [--screens] [--keep] [--force] [--headless | --profile headless|normal]
 *   --force: build even when triage says unsupported (the closest 2D single-player version)
 * pnpm gen:test [--ids a,b] [--style action] [--concurrency 2] [--budget 60] [--no-playtest] [--no-looks] [--label baseline] [--keep] [--keep-going] [--headless | --profile headless|normal]
 *   Stops on the first failed build by default (no new builds start; running ones finish); --keep-going runs all.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { resolvePlaytestProfile, type PlaytestProfile } from '../scripts/browser-profile';
import { RunContext } from './context';
import { loadGeneratorEnv } from './env';
import { requireLlmEnv } from './llm';
import { killAllGroups } from './proc';
import { REPO_ROOT, runOne, type RunReport } from './run';
import type { TriageResult } from './schemas';
import * as triage from './steps/triage';
import { writeSummary } from './summary';
import { Workspace } from './workspace';

const PER_RUN_CAP = 8;

interface TestCase {
  id: string; style: string; prompt: string; answers?: Record<string, string>; notes?: string;
  triageOnly?: boolean; expect?: { supported?: boolean; clarity?: string; offerMatches?: string };
}

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function resolveProfileFlag(args: string[]): PlaytestProfile {
  if (args.includes('--headless')) return 'headless';
  return resolvePlaytestProfile(flag(args, '--profile'));
}

async function askInTerminal(t: TriageResult): Promise<Record<string, string>> {
  if (!process.stdin.isTTY) return {};
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answers: Record<string, string> = {};
  console.log('\nA few quick questions (Enter = default):');
  for (const q of t.questions) {
    console.log(`\n${q.question}`);
    q.options.forEach((o, i) => console.log(`  ${i + 1}) ${o}${o === q.default ? '  (default)' : ''}`));
    const a = (await rl.question('> ')).trim();
    const n = Number(a);
    answers[q.id] = !a ? q.default : Number.isInteger(n) && q.options[n - 1] ? q.options[n - 1] : a;
  }
  rl.close();
  return answers;
}

function liveLogger(prefix = '') {
  let lastPlanChars = 0;
  return (e: string, p: Record<string, unknown>) => {
    if (e === 'stage') console.log(`${prefix}▶ ${p.name}${p.status ? ` (${p.status})` : ''}`);
    else if (e === 'fileGenerated') console.log(`${prefix}  + ${p.path} (${p.bytes} B, ${p.step})`);
    else if (e === 'costUpdate') console.log(`${prefix}  $ ${(p.step as string).padEnd(22)} +$${(p.usd as number).toFixed(4)}  total $${(p.total as number).toFixed(3)}`);
    else if (e === 'nodeProgress') {
      if (p.status === 'detail') return; // structured data for the UI
      if (p.status === 'streaming') {
        if (p.step === 'plan' && (p.chars as number) > lastPlanChars) { lastPlanChars = p.chars as number; process.stdout.write(`${prefix}  … plan ${p.chars} chars\r`); }
        return;
      }
      const rest = Object.entries(p).filter(([k]) => k !== 'step' && k !== 'status').map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(',') : typeof v === 'object' ? JSON.stringify(v) : v}`).join(' ');
      console.log(`${prefix}  · ${p.step} ${p.status}${rest ? ` ${rest}` : ''}`);
    }
  };
}

function printResult(r: RunReport) {
  console.log('\n──────── result ────────');
  console.log(`status       ${r.status}${r.failedStep ? ` (failed at ${r.failedStep})` : ''}`);
  if (r.failure) console.log(`why          ${r.failure}`);
  if (r.status === 'unsupported') console.log('build anyway run again with --force to build the closest 2D single-player version');
  if (r.triage?.forced) console.log('triage       said unsupported; built anyway (--force)');
  if (r.plan) console.log(`game         ${r.plan.title} · ${r.plan.style} · ${r.plan.levels} level(s) · ${r.plan.files} files`);
  console.log(`first try    ${r.firstTry ? 'yes' : 'no'} · fixer rounds static ${r.fixerRounds.static}, runtime ${r.fixerRounds.runtime}`);
  console.log(`cost         $${r.cost.totalUsd.toFixed(3)}  (${Object.entries(r.cost.byStep).map(([k, v]) => `${k} $${v.usd.toFixed(3)}`).join(', ')})`);
  console.log(`times        start screen ${r.times.t_startScreen ? (r.times.t_startScreen / 1000).toFixed(1) + ' s' : '—'} · playable ${r.times.t_playable ? (r.times.t_playable / 1000).toFixed(1) + ' s' : '—'} · total ${(r.times.total / 1000).toFixed(1)} s`);
  if (r.playtest) console.log(`playtest     smoke ${r.playtest.smoke?.pass ? 'pass' : 'FAIL'} (${r.playtest.smoke?.avgFps ?? '—'} fps)${r.playtest.replay ? ` · replay ${r.playtest.replay.pass ? 'pass' : 'FAIL'} ${r.playtest.replay.levels.map((l) => `L${l.level}:${l.completed ? `✓${l.attempts > 1 ? `(${l.attempts})` : ''}` : '✗'}`).join(' ')}${r.playtest.replay.demo ? ` demo:${r.playtest.replay.demo.completed ? '✓' : '✗'}` : ''}${r.playtest.replay.lose ? ` lose:${r.playtest.replay.lose.completed ? '✓' : '✗'}` : r.playtest.replay.lose === null ? ' lose:n/a' : ''}` : ''}`);
  if (r.looks) {
    const t = (s: { readability: number; craft: number; depth: number; cohesion: number }) => `${s.readability + s.craft + s.depth + s.cohesion}/20 (read ${s.readability} · craft ${s.craft} · depth ${s.depth} · cohesion ${s.cohesion})`;
    console.log(`looks        ${r.looks.outcome === 'no-screenshots' ? 'no screenshots' : `before ${t(r.looks.before)}${r.looks.after ? ` · after ${t(r.looks.after)}` : ''}`} · art fix: ${r.looks.outcome}${r.looks.note ? ` (${r.looks.note})` : ''}`);
  }
  if (r.lockedRestored.length) console.log(`restored     ${r.lockedRestored.join(', ')}`);
  if (r.choices.length) console.log(`choices      ${r.choices.join(' · ')}`);
  console.log(`folder       runs/${r.id}`);
}

export interface InterruptController {
  signal: AbortSignal;
  interrupted: () => boolean;
  setSummaryFlush: (fn: ((reason: string) => void) | null) => void;
  dispose: () => void;
}

/** Wires SIGINT/SIGTERM/uncaught handlers so runs flush reports, summaries & child process groups cleanly. */
export function installLifecycleHandlers(): InterruptController {
  const ac = new AbortController();
  let interrupted = false;
  let flushSummary: ((reason: string) => void) | null = null;
  let forceTimer: NodeJS.Timeout | undefined;

  const onSignal = (sig: NodeJS.Signals) => {
    if (interrupted) {
      killAllGroups('SIGKILL');
      process.exit(130);
    }
    interrupted = true;
    console.error(`\n✋ received ${sig} — flushing partial reports & stopping subprocesses…`);
    ac.abort(new Error(`interrupted (${sig})`));
    forceTimer = setTimeout(() => {
      try { flushSummary?.(`interrupted (${sig})`); } catch { /* ignore */ }
      killAllGroups('SIGKILL');
      process.exit(130);
    }, 8000);
    forceTimer.unref();
  };

  const onFatal = (err: unknown) => {
    const msg = err instanceof Error ? err.stack ?? err.message : String(err);
    console.error('✗ fatal:', msg);
    if (!ac.signal.aborted) ac.abort(err);
    try { flushSummary?.(`fatal error: ${msg.split('\n')[0].slice(0, 120)}`); } catch { /* ignore */ }
    killAllGroups('SIGKILL');
    process.exit(1);
  };

  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  process.on('uncaughtException', onFatal);
  process.on('unhandledRejection', onFatal);

  return {
    signal: ac.signal,
    interrupted: () => interrupted,
    setSummaryFlush: (fn) => { flushSummary = fn; },
    dispose: () => {
      if (forceTimer) clearTimeout(forceTimer);
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      process.off('uncaughtException', onFatal);
      process.off('unhandledRejection', onFatal);
    },
  };
}

async function gen(args: string[], life: InterruptController) {
  // A long prompt with quotes is safer in a file (shell quoting once cut a prompt at its first inner quote).
  const file = flag(args, '--prompt-file');
  const valueFlags = new Set(['--answers', '--prompt-file', '--profile']);
  const prompt = file ? readFileSync(file, 'utf8').trim() : args.find((a, i) => !a.startsWith('--') && !(i > 0 && valueFlags.has(args[i - 1])));
  if (!prompt) { console.error('Usage: pnpm gen "<prompt>" | --prompt-file <file> [--answers JSON] [--no-playtest] [--screens] [--keep] [--headless]'); process.exit(1); }
  const answers = flag(args, '--answers') ? JSON.parse(flag(args, '--answers')!) as Record<string, string> : undefined;
  const playtestProfile = resolveProfileFlag(args);
  const r = await runOne(
    { prompt, answers, ask: answers ? undefined : askInTerminal, force: args.includes('--force') },
    { playtest: !args.includes('--no-playtest'), looks: !args.includes('--no-looks'), screens: args.includes('--screens'), keep: args.includes('--keep'), interactive: true, costCap: PER_RUN_CAP, playtestProfile, signal: life.signal },
    liveLogger(),
  );
  printResult(r);
  killAllGroups('SIGKILL');
  process.exit(life.interrupted() ? 130 : (r.status === 'playable' || r.status === 'compiles' ? 0 : 1));
}

export interface TriageExtraResult { id: string; prompt: string; correct: boolean; detail: string; costUsd: number }

async function triageOnly(tc: TestCase, signal?: AbortSignal): Promise<TriageExtraResult> {
  const ctx = new RunContext(`triage-${tc.id}`, join(REPO_ROOT, 'runs', `triage-${tc.id}-${Date.now()}`), '', REPO_ROOT, new Workspace(), { playtest: false, screens: false, keep: false, interactive: false, costCap: PER_RUN_CAP, signal });
  try {
    const t = await triage.step({ prompt: tc.prompt }, ctx);
    const e = tc.expect ?? {};
    const problems: string[] = [];
    if (e.supported !== undefined && t.supported !== e.supported) problems.push(`supported=${t.supported}`);
    if (e.clarity && t.clarity !== e.clarity) problems.push(`clarity=${t.clarity}`);
    if (e.clarity === 'vague' && t.questions.length === 0) problems.push('no questions');
    if (e.offerMatches && !new RegExp(e.offerMatches, 'i').test(t.offer ?? '')) problems.push(`offer="${t.offer ?? ''}"`);
    const detail = `supported=${t.supported} clarity=${t.clarity} questions=${t.questions.map((q) => q.question).join(' / ') || '—'} offer=${t.offer ?? '—'}`;
    return { id: tc.id, prompt: tc.prompt, correct: problems.length === 0, detail: problems.length ? `${problems.join(', ')} · ${detail}` : detail, costUsd: ctx.total };
  } catch (err) {
    return { id: tc.id, prompt: tc.prompt, correct: false, detail: `error: ${(err as Error).message}`, costUsd: ctx.total };
  }
}

async function genTest(args: string[], life: InterruptController) {
  const all = JSON.parse(readFileSync(join(REPO_ROOT, 'generator/testset/prompts.json'), 'utf8')) as TestCase[];
  const ids = flag(args, '--ids')?.split(',');
  const style = flag(args, '--style');
  const concurrency = Math.max(1, Number(flag(args, '--concurrency') ?? 2));
  const budget = Number(flag(args, '--budget') ?? 60);
  const label = flag(args, '--label') ?? 'run';
  const playtestOn = !args.includes('--no-playtest');
  const playtestProfile = resolveProfileFlag(args);
  const stopOnFail = !args.includes('--keep-going');
  let stopped: string | null = null;
  const chosen = all.filter((t) => (!ids || ids.includes(t.id)) && (!style || t.style === style));
  const builds = chosen.filter((t) => !t.triageOnly);
  const extras = chosen.filter((t) => t.triageOnly);
  const t0 = Date.now();
  let spent = 0;
  const reports: RunReport[] = [];
  const skipped: string[] = [];
  const startedIds = new Set<string>();
  let summaryWritten = false;
  console.log(`gen:test "${label}" — ${builds.length} builds + ${extras.length} triage cases · concurrency ${concurrency} · budget $${budget} · profile ${playtestProfile}${stopOnFail ? ' · stops on the first failed build' : ''}`);

  const extraResults: TriageExtraResult[] = [];
  const flushSummary = (reason?: string | null) => {
    if (summaryWritten) return;
    summaryWritten = true;
    const allSkipped = [...new Set([...skipped, ...builds.filter((b) => !startedIds.has(b.id) && !reports.some((r) => r.testId === b.id)).map((b) => b.id)])];
    const files = writeSummary({
      label,
      reports,
      extras: extraResults,
      skipped: allSkipped,
      stopped: stopped ?? reason ?? null,
      budget,
      spent,
      wallMs: Date.now() - t0,
      playtest: playtestOn,
      cases: builds.map((b) => ({ id: b.id, style: b.style })),
    });
    console.log(`\nsummary → ${files.md}\n          ${files.json}`);
  };
  life.setSummaryFlush((reason) => flushSummary(reason));

  for (const tc of extras) {
    if (life.signal.aborted) break;
    const r = await triageOnly(tc, life.signal);
    spent += r.costUsd;
    extraResults.push(r);
    console.log(`  ${r.correct ? '✓' : '✗'} triage ${tc.id}: ${r.detail}`);
  }

  let next = 0;
  const worker = async () => {
    while (next < builds.length) {
      const tc = builds[next++];
      if (life.signal.aborted || spent >= budget || stopped) { skipped.push(tc.id); continue; }
      startedIds.add(tc.id);
      console.log(`▶ ${tc.id} (${tc.style})`);
      const r = await runOne(
        { prompt: tc.prompt, testId: tc.id, expectedStyle: tc.style, answers: tc.answers, label },
        { playtest: playtestOn, looks: !args.includes('--no-looks'), screens: false, keep: args.includes('--keep'), interactive: false, costCap: PER_RUN_CAP, playtestProfile, signal: life.signal },
      );
      spent += r.cost.totalUsd;
      reports.push(r);
      console.log(`■ ${tc.id}: ${r.status}${r.failedStep ? ` @${r.failedStep}` : ''} · first try ${r.firstTry ? 'yes' : 'no'} · $${r.cost.totalUsd.toFixed(2)} · ${(r.times.total / 1000).toFixed(0)} s · spent $${spent.toFixed(2)}`);
      const good = r.status === (playtestOn ? 'playable' : 'compiles');
      if (!good && stopOnFail && !stopped && !life.signal.aborted) {
        stopped = `${tc.id}: ${r.status}${r.failedStep ? ` @${r.failedStep}` : ''} — ${(r.failure ?? '').split('\n')[0].slice(0, 200)}`;
        console.log(`✋ stopping: ${stopped}\n   no new builds will start; running builds finish (use --keep-going to run everything)`);
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  flushSummary(life.interrupted() ? 'interrupted by signal' : null);
  life.setSummaryFlush(null);
  killAllGroups('SIGKILL');
  if (life.interrupted()) process.exit(130);
}

async function main() {
  loadGeneratorEnv(REPO_ROOT);
  requireLlmEnv();
  const life = installLifecycleHandlers();
  try {
    const [cmd, ...args] = process.argv.slice(2);
    if (cmd === 'gen') await gen(args, life);
    else if (cmd === 'test') await genTest(args, life);
    else { console.error('usage: tsx generator/cli.ts gen|test …'); process.exit(1); }
  } finally {
    life.dispose();
  }
}

if (process.argv[1] && /(?:^|[\\/])cli\.(?:ts|js|mjs)$/.test(process.argv[1])) {
  main().catch((e) => {
    killAllGroups('SIGKILL');
    console.error('✗', e instanceof Error ? e.stack ?? e.message : e);
    process.exit(1);
  });
}
