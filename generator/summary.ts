/** gen:test summary → runs/summary-<label>-<timestamp>.md and .json */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, type RunReport } from './run';

export interface SummaryInput {
  label: string;
  reports: RunReport[];
  extras: Array<{ id: string; prompt: string; correct: boolean; detail: string; costUsd: number }>;
  skipped: string[];
  /** Set when the run stopped on a failed build (default): which build and why. */
  stopped?: string | null;
  budget: number;
  spent: number;
  wallMs: number;
  playtest: boolean;
  cases: Array<{ id: string; style: string }>;
}

const GATE = 0.8;
const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : '—');
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const sec = (ms: number) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(0)} s` : '—');
const usd = (x: number) => (Number.isFinite(x) ? `$${x.toFixed(2)}` : '—');
const looksCell = (r: RunReport) => {
  const l = r.looks;
  if (!l) return '—';
  if (l.outcome === 'no-screenshots') return 'no shots';
  const t = (x: { readability: number; craft: number; depth: number; cohesion: number }) => x.readability + x.craft + x.depth + x.cohesion;
  return `${t(l.before)}${l.after ? `→${t(l.after)}` : ''}/20 ${l.outcome}`;
};

function stats(rs: RunReport[], playtest: boolean) {
  const ok = (r: RunReport) => r.status === (playtest ? 'playable' : 'compiles');
  const good = rs.filter(ok);
  return {
    n: rs.length,
    firstTry: rs.filter((r) => ok(r) && r.firstTry).length,
    ok: good.length,
    avgCost: avg(rs.map((r) => r.cost.totalUsd)),
    maxCost: rs.length ? Math.max(...rs.map((r) => r.cost.totalUsd)) : NaN,
    avgStart: avg(rs.map((r) => r.times.t_startScreen).filter((x): x is number => x != null)),
    avgPlayable: avg(good.map((r) => r.times.t_playable).filter((x): x is number => x != null)),
    avgRounds: avg(rs.map((r) => r.fixerRounds.static + r.fixerRounds.runtime)),
    styleMatch: rs.filter((r) => r.triage?.styleMatch).length,
  };
}

/** One cause per failed run and rule (or the error text for crashes). */
function causes(rs: RunReport[]): Array<{ cause: string; count: number; runs: string[] }> {
  const map = new Map<string, Set<string>>();
  const add = (cause: string, id: string) => { if (!map.has(cause)) map.set(cause, new Set()); map.get(cause)!.add(id); };
  for (const r of rs) {
    if (r.status === 'playable' || r.status === 'compiles') continue;
    const id = r.testId ?? r.id;
    if (r.status === 'error' || r.status === 'cost_cap' || r.status === 'cancelled' || r.status === 'running') { add(`${r.status} @${r.failedStep ?? 'unknown'}: ${(r.failure ?? 'interrupted').split('\n')[0].slice(0, 120)}`, id); continue; }
    if (r.status === 'unsupported') { add('triage said unsupported', id); continue; }
    const rules = new Map<string, string>();
    for (const e of r.lastErrors) {
      const key = e.rule.startsWith('TS') ? `${e.rule} (TypeScript)` : e.rule.startsWith('R') && /^R\d+$/.test(e.rule) ? `check ${e.rule}` : e.rule;
      if (!rules.has(key)) rules.set(key, e.rule.startsWith('RUNTIME') ? `${key}: ${e.message.slice(0, 90)}` : key);
    }
    if (!rules.size) add(`failed @${r.failedStep}: ${(r.failure ?? '').slice(0, 120)}`, id);
    for (const label of rules.values()) add(label, id);
  }
  return [...map.entries()].map(([cause, ids]) => ({ cause, count: ids.size, runs: [...ids] })).sort((a, b) => b.count - a.count).slice(0, 10);
}

export function writeSummary(s: SummaryInput): { md: string; json: string } {
  const styles = [...new Set(s.cases.map((c) => c.style))];
  const okWord = s.playtest ? 'playable' : 'compiles';
  const rows = [...styles.map((st) => [st, stats(s.reports.filter((r) => s.cases.find((c) => c.id === r.testId)?.style === st), s.playtest)] as const), ['overall', stats(s.reports, s.playtest)] as const];
  const md: string[] = [];
  md.push(`# Generator summary — ${s.label}`, '');
  md.push(`${new Date().toISOString()} · ${s.reports.length} builds${s.skipped.length ? ` (${s.skipped.length} not started: ${s.stopped ? 'stopped on a failure' : 'budget'})` : ''} · playtest ${s.playtest ? 'on' : 'OFF (status "compiles" counted, nothing is called playable)'}`, '');
  if (s.stopped) md.push(`**Stopped early on a failed build:** ${s.stopped}. The per-style numbers below cover only the builds that ran.`, '');
  md.push(`| style | runs | first-try ${okWord} | ${okWord} after fixes | gate (≥${GATE * 100}%) | avg cost | max cost | avg t_startScreen | avg t_${s.playtest ? 'playable' : 'compiles'} | avg fixer rounds | triage style match |`);
  md.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const [name, x] of rows) {
    const gate = name === 'overall' ? '' : x.n ? (x.ok / x.n >= GATE ? 'PASS' : 'FAIL') : '—';
    md.push(`| ${name} | ${x.n} | ${pct(x.firstTry, x.n)} | ${pct(x.ok, x.n)} | ${gate} | ${usd(x.avgCost)} | ${usd(x.maxCost)} | ${sec(x.avgStart)} | ${sec(x.avgPlayable)} | ${Number.isFinite(x.avgRounds) ? x.avgRounds.toFixed(1) : '—'} | ${pct(x.styleMatch, x.n)} |`);
  }
  md.push('', '## Runs', '', '| id | style | status | step | first try | fixer s/r | looks | cost | time | folder |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const r of s.reports) {
    const st = s.cases.find((c) => c.id === r.testId)?.style ?? '';
    md.push(`| ${r.testId} | ${st} | ${r.status} | ${r.failedStep ?? ''} | ${r.firstTry ? 'yes' : 'no'} | ${r.fixerRounds.static}/${r.fixerRounds.runtime} | ${looksCell(r)} | ${usd(r.cost.totalUsd)} | ${sec(r.times.total)} | runs/${r.id} |`);
  }
  md.push('', '## Top failure causes', '');
  const top = causes(s.reports);
  if (!top.length) md.push('None.');
  else { md.push('| cause | runs | ids |', '|---|---|---|'); for (const c of top) md.push(`| ${c.cause.replace(/\|/g, '/')} | ${c.count} | ${c.runs.join(', ')} |`); }
  const restores = s.reports.flatMap((r) => r.lockedRestored.map((f) => ({ f, id: r.testId })));
  md.push('', '## Locked-file restores', '', restores.length ? `${restores.length} restore(s): ${[...new Set(restores.map((x) => x.f))].join(', ')} (runs: ${[...new Set(restores.map((x) => x.id))].join(', ')})` : 'None (no locked file was ever changed).');
  if (s.extras.length) {
    md.push('', '## Triage extras', '', '| id | prompt | correct | detail |', '|---|---|---|---|');
    for (const e of s.extras) md.push(`| ${e.id} | ${e.prompt} | ${e.correct ? 'yes' : 'NO'} | ${e.detail.replace(/\|/g, '/')} |`);
  }
  md.push('', '## Totals', '', `- Spend: $${s.spent.toFixed(2)} of a $${s.budget} budget`, `- Wall time: ${(s.wallMs / 60000).toFixed(1)} min`);
  if (s.skipped.length) md.push(`- Not started (${s.stopped ? 'stopped on a failed build' : 'budget reached'}): ${s.skipped.join(', ')}`);

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  const base = join(REPO_ROOT, 'runs', `summary-${s.label}-${stamp}`);
  writeFileSync(`${base}.md`, md.join('\n') + '\n');
  writeFileSync(`${base}.json`, JSON.stringify({ ...s, perStyle: Object.fromEntries(rows.map(([n, x]) => [n, x])), topCauses: top }, null, 2) + '\n');
  return { md: `${base}.md`, json: `${base}.json` };
}
