/**
 * ⑥ Fixer: static rounds (errors from ⑤) use Haiku, Haiku, then Sonnet; runtime rounds (failures from ⑦)
 * use Sonnet. Writes are limited to the failing files, the files they import and the files that import them
 * (so a fix that changes a class or export can update every caller); never locked files.
 * LangGraph port: like validate_and_fix — deterministic checks first, Haiku first-try, Sonnet fallback.
 */
import type { RunContext } from '../context';
import { callStructured, LlmOutputError, normalizeWriteFilesInput, writeFilesRepairHint } from '../llm';
import type { ModelRole } from '../pricing';
import { loadPrompt, rulesDoc } from '../prompt-loader';
import { geometryFixerContext } from '../level-geometry';
import { FixWriteFiles, type CheckError, type GamePlan } from '../schemas';
import { isEditableGamePath, lastWins, writeProblems } from '../workspace';

const GAME = 'src/game/';

export interface FixInput {
  kind: 'static' | 'runtime';
  round: number;              // 1-based within its kind
  plan: GamePlan;
  errors: CheckError[];       // static: from ⑤; runtime: synthesized from ⑦
  runtimeReport?: string;     // runtime: smoke/replay failures, page errors, __GAME_DEBUG__ state, replay traces
  /** Set when the previous round made things worse and was undone (its files were put back). */
  undone?: { round: number; before: number; after: number; files: string[] };
}
export interface FixOutput { written: string[]; model: ModelRole }

export function fixModel(kind: FixInput['kind'], round: number): ModelRole {
  return kind === 'runtime' ? 'sonnet' : round >= 3 ? 'sonnet' : 'haiku';
}

/** Editable game file (relative to src/game/) for a reported path, or null. */
function toGameRel(file: string): string | null {
  const i = file.indexOf(GAME);
  const rel = i >= 0 ? file.slice(i + GAME.length) : file;
  return isEditableGamePath(rel) ? rel : null;
}

/** Relative imports of a game file, resolved to editable paths. */
function importsOf(ctx: RunContext, rel: string): string[] {
  const src = ctx.workspace.read(GAME + rel) ?? '';
  const dir = rel.split('/').slice(0, -1);
  const out: string[] = [];
  for (const m of src.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const parts = [...dir];
    for (const seg of m[1].split('/')) {
      if (seg === '..') parts.pop();
      else if (seg !== '.') parts.push(seg);
    }
    const p = parts.join('/');
    for (const cand of [`${p}.ts`, `${p}/index.ts`, p]) if (ctx.workspace.read(GAME + cand) !== undefined) { out.push(cand); break; }
  }
  return out;
}

export function filesForFix(ctx: RunContext, input: FixInput): string[] {
  const set = new Set<string>();
  for (const e of input.errors) { const r = toGameRel(e.file); if (r) set.add(r); }
  if (input.runtimeReport) for (const m of input.runtimeReport.matchAll(/src\/game\/((?:scenes|entities|data|art)\/[\w./-]+?\.ts)/g)) set.add(m[1]);
  // Rules that are about the whole game (missing stats, endings, scene list, solutions) or runtime failures
  // without a file: give the scenes (and data for solution failures).
  const global = input.errors.some((e) => !toGameRel(e.file)) || input.kind === 'runtime';
  if (global || set.size === 0) {
    for (const p of ctx.workspace.list(GAME + 'scenes/')) set.add(p.slice(GAME.length));
    if (input.errors.some((e) => e.rule === 'R14') || /replay|solution/i.test(input.runtimeReport ?? '')) {
      for (const p of ctx.workspace.list(GAME + 'data/')) set.add(p.slice(GAME.length));
    }
  }
  const direct = [...set];
  for (const f of direct) for (const imp of importsOf(ctx, f)) set.add(imp);
  // Dependents: every editable file that imports a file being fixed (its callers must stay in sync).
  const all = ctx.workspace.list(GAME).map((p) => p.slice(GAME.length)).filter(isEditableGamePath);
  for (const other of all) if (!set.has(other) && importsOf(ctx, other).some((imp) => direct.includes(imp))) set.add(other);
  return [...set].filter((f) => ctx.workspace.read(GAME + f) !== undefined || f === 'data/solutions.ts').sort();
}

export function hint(e: CheckError): string {
  if (e.rule === 'TS2322' && /Type 'number' is not assignable to type '-?[\d.]+'/.test(e.message)) return 'TUNING is `as const`, so a variable or field initialised from it got a literal type: annotate it, e.g. `private lives: number = TUNING.lives` (do not remove as const)';
  if ((e.rule === 'TS2339' || e.rule === 'TS2551') && /readonly /.test(e.message)) return 'that key does not exist in TUNING: use the exact key data/tuning.ts defines (it is in the files below) or add the missing key to tuning.ts';
  if (/\bRng\b/.test(e.message)) return 'use the foundation type: `import type { Rng } from \'@/game/core/rng\'` and pass this.rng; delete any locally declared Rng type';
  if (/^R\d+$/.test(e.rule)) return `see rule ${e.rule} in GAME_TEMPLATE_RULES.md (§11 hard rules); the message above names the fix`;
  if (e.rule === 'TS2307') return 'the import path does not exist: import an existing file or write it';
  if (e.rule === 'TS2415') return 'subclass member conflicts with the Phaser base class (e.g. Sprite already defines originX/originY/width/height — rename your private field or match the base method signature)';
  if (e.rule === 'TS2339' || e.rule === 'TS2551') return 'that property/method does not exist on the type: use the real API from the rules document or the imported file';
  if (e.rule === 'TS2304') return 'the name is not defined or not imported';
  return 'TypeScript compiler error';
}

export async function step(input: FixInput, ctx: RunContext): Promise<FixOutput> {
  const files = filesForFix(ctx, input);
  const maxFileBytes = files.reduce((m, f) => Math.max(m, Buffer.byteLength(ctx.workspace.read(GAME + f) ?? '')), 0);
  // Haiku truncates write_files JSON when rewriting large files (e.g. 25KB+ sprites.ts); use Sonnet directly.
  const model: ModelRole = maxFileBytes > 20_000 ? 'sonnet' : fixModel(input.kind, input.round);
  const label = `fix-${input.kind}-${input.round}`;
  ctx.emit('nodeProgress', { step: 'fixer', status: 'start', kind: input.kind, round: input.round, model, errors: input.errors.length });
  const allowed = new Set(files);
  const errorList = input.errors.slice(0, 40)
    .map((e) => `- ${e.file}:${e.line} ${e.rule} ${e.message}\n  hint: ${hint(e)}`).join('\n');
  const planSummary = JSON.stringify({ config: input.plan.config, coreLoop: input.plan.design.coreLoop, scenes: input.plan.scenes, files: input.plan.files.map((f) => `${f.path}: ${f.purpose}`), solutionsRequired: input.plan.solutionsRequired }, null, 2);
  const levelsSrc = ctx.workspace.read(GAME + 'data/levels.ts');
  const geometry = geometryFixerContext(input.plan, levelsSrc);
  const fileBlocks = files.map((f) => {
    const c = ctx.workspace.read(GAME + f);
    return c === undefined ? `### src/game/${f}\n(does not exist yet — create it if the errors require it)` : `### src/game/${f}\n\`\`\`ts\n${c}\n\`\`\``;
  }).join('\n\n');
  const task = [
    input.kind === 'static' ? `Static check failures (round ${input.round}):` : `Runtime playtest failures (round ${input.round}):`,
    errorList || '(see the runtime report)',
    input.undone ? `\nNote: the previous fix attempt (round ${input.undone.round}, which changed ${input.undone.files.join(', ')}) made it worse (${input.undone.before} → ${input.undone.after} errors) and was undone; the files below are back to the state before it. Try a different fix.` : '',
    input.runtimeReport ? `\nRuntime report:\n${input.runtimeReport}` : '',
    `\nPlan summary:\n\`\`\`json\n${planSummary}\n\`\`\``,
    `\n${geometry}`,
    `\nFiles you may change (src/game/…; return full contents of every file you change):\n${files.map((f) => `- ${f}`).join('\n')}`,
    `\n${fileBlocks}`,
  ].join('\n');
  const p = loadPrompt('fix', { task });
  let lastReport = 0;
  let usedModel: ModelRole = model;
  const runFixCall = (role: ModelRole) => callStructured(ctx, {
    step: label,
    role,
    system: [{ text: rulesDoc(ctx.repoRoot), cache: true }, { text: p.system }],
    user: p.user,
    tool: { name: 'write_files', description: 'Write the complete fixed files (paths relative to src/game/).', schema: FixWriteFiles },
    maxTokens: role === 'haiku' ? 32000 : 64000,
    normalizeInput: normalizeWriteFilesInput,
    repairHint: writeFilesRepairHint,
    extraRetryOnNewProblem: true,
    onProgress: (chars) => {
      if (chars - lastReport >= 4000) { lastReport = chars; ctx.emit('nodeProgress', { step: 'fixer', status: 'streaming', kind: input.kind, round: input.round, chars }); }
    },
    validate: (w) => {
      const errs = writeProblems(w.files);
      const bad = w.files.filter((f) => !allowed.has(f.path));
      if (bad.length) errs.push(`You may only write: ${[...allowed].join(', ')}. Not allowed: ${bad.map((f) => f.path).join(', ')}.`);
      return errs.length ? errs.join('\n') : null;
    },
  });
  let out: FixWriteFiles;
  try {
    out = await runFixCall(model);
  } catch (err) {
    if (err instanceof LlmOutputError && model === 'haiku') {
      ctx.emit('nodeProgress', { step: 'fixer', status: 'fallback-sonnet', kind: input.kind, round: input.round, reason: err.message.slice(0, 200) });
      usedModel = 'sonnet';
      lastReport = 0;
      out = await runFixCall('sonnet');
    } else {
      throw err;
    }
  }
  const { files: outFiles, repeated } = lastWins(out.files);
  if (repeated.length) ctx.emit('nodeProgress', { step: 'fixer', status: 'repeated-paths', files: repeated });
  for (const f of outFiles) {
    ctx.workspace.write(GAME + f.path, f.content, label);
    ctx.emit('fileGenerated', { path: GAME + f.path, bytes: Buffer.byteLength(f.content), step: label });
  }
  ctx.emit('nodeProgress', { step: 'fixer', status: 'done', kind: input.kind, round: input.round, files: outFiles.map((f) => f.path), model: usedModel });
  return { written: outFiles.map((f) => f.path), model: usedModel };
}
