/**
 * ④ Game code (Sonnet, 3–5 calls in order): art + data → entities → scenes → level solutions (games with levels).
 * Each call gets the same cached system prefix: rules doc → common instructions + full example game → plan.
 * Solutions come last so they are written (or computed with core/solver) against the real rules class, level
 * data and scene timings, all shown in full.
 * LangGraph port: nodes `generate_game_art_data`, `generate_game_entities`, `generate_game_scenes`,
 * `generate_game_solutions` (each writes into generatedFiles; fileGenerated events stream to the builder).
 */
import ts from 'typescript';
import type { RunContext } from '../context';
import { exampleFiles } from '../examples';
import { callStructured, normalizeWriteFilesInput, writeFilesRepairHint, type SystemPart } from '../llm';
import { loadPrompt, rulesDoc } from '../prompt-loader';
import { WriteFiles, type GamePlan } from '../schemas';
import { solutionsHandledByPipeline } from './solutions-gen';
import { isEditableGamePath, lastWins, writeProblems } from '../workspace';

const FULL_LIMIT = 6 * 1024;
const GAME = 'src/game/';

export interface CodeOutput { files: string[]; calls: number }

const SOLUTIONS = 'data/solutions.ts';

interface CallSpec {
  name: 'code-art-data' | 'code-entities' | 'code-scenes' | 'code-solutions';
  folders: string[];
  files: string[];
  label: string;
  /** Show every earlier file in full (art/ as exports only), not just the small ones. */
  fullContext?: boolean;
}

/** The cached system prefix shared by every code call (and, for its first block, by the fixer). */
export function codeSystem(ctx: RunContext, plan: GamePlan): SystemPart[] {
  const common = loadPrompt('code-common').system;
  return [
    { text: rulesDoc(ctx.repoRoot), cache: true },
    { text: `${common}\n\n${exampleFiles(ctx.repoRoot, plan.config.style, plan.config.controls.scheme)}`, cache: true },
    { text: `# The game plan (your spec)\n\n\`\`\`json\n${JSON.stringify(plan, null, 2)}\n\`\`\``, cache: true },
  ];
}

export function planCalls(plan: GamePlan): CallSpec[] {
  const files = plan.files.map((f) => f.path);
  const inFolder = (...folders: string[]) => files.filter((p) => folders.includes(p.split('/')[0]));
  const calls: CallSpec[] = [{ name: 'code-art-data', folders: ['art', 'data'], files: inFolder('art', 'data').filter((p) => p !== SOLUTIONS), label: 'art + data' }];
  const ents = inFolder('entities');
  if (ents.length) calls.push({ name: 'code-entities', folders: ['entities'], files: ents, label: 'entities' });
  const sceneFiles = inFolder('scenes');
  const gameplay = plan.scenes.filter((s) => s.key !== 'Boot');
  if (gameplay.length > 2) {
    // Split: Boot + index + the start scene first, the remaining scenes second.
    const start = plan.scenes.find((s) => s.key === plan.config.startScene)!;
    const first = ['scenes/BootScene.ts', 'scenes/index.ts', start.file];
    calls.push({ name: 'code-scenes', folders: ['scenes'], files: sceneFiles.filter((f) => first.includes(f)), label: 'scenes (Boot + main)' });
    calls.push({ name: 'code-scenes', folders: ['scenes'], files: sceneFiles.filter((f) => !first.includes(f)), label: 'scenes (rest)' });
  } else {
    calls.push({ name: 'code-scenes', folders: ['scenes'], files: sceneFiles, label: 'scenes' });
  }
  // Continuous top-down and tile-step/Board games: solutions-gen writes proof scripts (not LLM timings).
  if ((plan.solutionsRequired || files.includes(SOLUTIONS)) && !solutionsHandledByPipeline(plan)) {
    calls.push({ name: 'code-solutions', folders: ['data'], files: [SOLUTIONS], label: 'level solutions', fullContext: true });
  }
  return calls;
}

export async function step(input: { plan: GamePlan }, ctx: RunContext): Promise<CodeOutput> {
  const { plan } = input;
  const system = codeSystem(ctx, plan);
  const written: string[] = [];
  const calls = planCalls(plan);
  for (const [i, call] of calls.entries()) {
    ctx.emit('nodeProgress', { step: 'code', status: 'start', call: i + 1, of: calls.length, label: call.label });
    const stepName = `${call.name}${calls.filter((c) => c.name === call.name).length > 1 ? `-${i}` : ''}`;
    const accept = (all: WriteFiles['files'], step: string) => {
      const { files, repeated } = lastWins(all);
      if (repeated.length) ctx.emit('nodeProgress', { step: 'code', status: 'repeated-paths', label: call.label, files: repeated });
      for (const f of files) {
        ctx.workspace.write(GAME + f.path, f.content, step);
        written.push(f.path);
        ctx.emit('fileGenerated', { path: GAME + f.path, bytes: Buffer.byteLength(f.content), step });
      }
    };
    const out = await codeCall(ctx, plan, system, call, stepName, false);
    accept(out.files, call.name);
    // Planned files the model left out: keep what it wrote and ask only for the missing ones (one follow-up
    // call that sees the just-written files in full) instead of regenerating the whole call.
    const missing = call.files.filter((p) => !out.files.some((f) => f.path === p));
    if (missing.length) {
      ctx.emit('nodeProgress', { step: 'code', status: 'missing', label: call.label, files: missing });
      const sub: CallSpec = { ...call, files: missing, label: `${call.label} (missing: ${missing.join(', ')})` };
      const more = await codeCall(ctx, plan, system, sub, `${stepName}-missing`, true, out.files.map((f) => GAME + f.path));
      accept(more.files, call.name);
    }
    ctx.emit('nodeProgress', { step: 'code', status: 'done', call: i + 1, label: call.label, files: call.files.filter((p) => ctx.workspace.read(GAME + p) !== undefined) });
  }
  return { files: written, calls: calls.length };
}

async function codeCall(ctx: RunContext, plan: GamePlan, system: SystemPart[], call: CallSpec, step: string, requireAll: boolean, fullPaths: string[] = []): Promise<WriteFiles> {
  const task = buildTask(ctx, plan, call, fullPaths);
  const p = loadPrompt(call.name, { task });
  let lastReport = 0;
  return callStructured(ctx, {
    step,
    role: 'sonnet',
    system,
    user: requireAll
      ? `${p.system}\n\n${p.user}\n\nThe other files of this call are already written (shown in full above). Write ONLY these missing files now: ${call.files.join(', ')}.`
      : `${p.system}\n\n${p.user}`,
    tool: { name: 'write_files', description: 'Write complete source files (paths relative to src/game/).', schema: WriteFiles },
    maxTokens: 64000,
    normalizeInput: normalizeWriteFilesInput,
    repairHint: writeFilesRepairHint,
    onProgress: (chars) => {
      if (chars - lastReport >= 4000) { lastReport = chars; ctx.emit('nodeProgress', { step: 'code', status: 'streaming', label: call.label, chars }); }
    },
    validate: (w) => validateWrites(w, call, requireAll),
  });
}

/** requireAll: every planned file must be present (the missing-files follow-up); otherwise missing files are
 *  requested separately after the call instead of failing it. */
function validateWrites(w: WriteFiles, call: CallSpec, requireAll: boolean): string | null {
  const errs: string[] = [];
  for (const f of w.files) {
    if (!isEditableGamePath(f.path)) errs.push(`"${f.path}" is outside the editable folders (scenes/, entities/, data/, art/; .ts files; paths relative to src/game/).`);
    else if (!call.folders.includes(f.path.split('/')[0])) errs.push(`"${f.path}": this call writes only ${call.folders.map((d) => d + '/').join(' and ')} files.`);
    if (/TODO|\.\.\. ?(rest|existing|same)/i.test(f.content) && f.content.length < 400) errs.push(`"${f.path}" looks like a placeholder; write the complete file.`);
  }
  errs.push(...writeProblems(w.files));
  const paths = w.files.map((f) => f.path);
  const missing = call.files.filter((p) => !paths.includes(p));
  if (requireAll && missing.length) errs.push(`Missing planned files: ${missing.join(', ')}. Write all of them in this call.`);
  if (requireAll) for (const p of paths) if (!call.files.includes(p)) errs.push(`"${p}": write only ${call.files.join(', ')} in this call; the other files are done.`);
  if (!w.files.length) errs.push('No files were written.');
  return errs.length ? `Fix these and call write_files again with all the files of this call:\n${errs.map((e) => `- ${e}`).join('\n')}` : null;
}

/** fullPaths: files shown in full whatever their size (the missing-files follow-up needs e.g. the whole level data). */
function buildTask(ctx: RunContext, plan: GamePlan, call: CallSpec, fullPaths: string[] = []): string {
  const planned = call.files.map((p) => {
    const f = plan.files.find((x) => x.path === p)!;
    return `- ${p}: ${f.purpose}${f.exports.length ? ` (exports: ${f.exports.join(', ')})` : ''}`;
  }).join('\n');
  // Files written by earlier AI calls (not the config step's game.config.ts and stub Boot/index).
  const earlier = ctx.workspace.list(GAME).filter((p) => ctx.workspace.writes.some((w) => w.path === p && w.step !== 'config'));
  const shown = earlier.map((p) => {
    const content = ctx.workspace.read(p)!;
    // data/ (tuning, levels) is the contract later files read key by key: always in full. (Showing only the
    // top-level keys of a large tuning.ts made scenes guess nested names: 30+ TS2339 errors in one run.)
    const full = fullPaths.includes(p) || p.startsWith(GAME + 'data/') || (call.fullContext && !p.startsWith(GAME + 'art/'));
    if (Buffer.byteLength(content) <= FULL_LIMIT || full) return `### ${p}\n\`\`\`ts\n${content}\n\`\`\``;
    return `### ${p} (exports only — the file is larger than 6 KB)\n\`\`\`ts\n${extractExports(p, content)}\n\`\`\``;
  });
  return [
    `Files to write in this call (${call.label}):`,
    planned || '(none planned — write what this task needs)',
    '',
    `game.config.ts (already generated):\n\`\`\`ts\n${ctx.workspace.read(GAME + 'game.config.ts') ?? ''}\n\`\`\``,
    shown.length ? `\nFiles already written by earlier calls:\n\n${shown.join('\n\n')}` : '',
  ].join('\n');
}

/** Exported names and signatures (TypeScript compiler API) for files too large to include in full. */
export function extractExports(path: string, content: string): string {
  const sf = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const isExported = (n: ts.Node) => ts.canHaveModifiers(n) && ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  const sig = (n: ts.Node) => n.getText(sf).replace(/\s*\{[\s\S]*$/, '').replace(/\s+/g, ' ').trim();
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) continue;
    if (!isExported(st) && !ts.isExportDeclaration(st) && !ts.isExportAssignment(st)) continue;
    if (ts.isFunctionDeclaration(st)) out.push(`${sig(st)};`);
    else if (ts.isClassDeclaration(st)) {
      const members = st.members.filter((m) => !(ts.canHaveModifiers(m) && ts.getModifiers(m)?.some((x) => x.kind === ts.SyntaxKind.PrivateKeyword)))
        .map((m) => {
          if (ts.isPropertyDeclaration(m)) return `  ${m.getText(sf).replace(/\s*=[\s\S]*$/, '').replace(/;$/, '')};`;
          if (ts.isMethodDeclaration(m) || ts.isConstructorDeclaration(m) || ts.isGetAccessor(m)) return `  ${sig(m)};`;
          return '';
        }).filter(Boolean);
      out.push(`${sig(st)} {\n${members.join('\n')}\n}`);
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        const type = d.type ? `: ${d.type.getText(sf)}` : '';
        let init = d.initializer;
        while (init && (ts.isAsExpression(init) || ts.isSatisfiesExpression(init))) init = init.expression;
        const keys = init && ts.isObjectLiteralExpression(init) ? ` = { ${init.properties.map((p) => p.name?.getText(sf)).filter(Boolean).join(', ')} }` : '';
        out.push(`export const ${d.name.getText(sf)}${type}${keys};`);
      }
    } else if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st)) {
      out.push(st.getText(sf));
    } else {
      out.push(st.getText(sf).slice(0, 300));
    }
  }
  return out.join('\n');
}
