/**
 * ⑦b Looks: an art director (Sonnet with vision) reviews gameplay screenshots from the playtest against rules §8b
 * and the plan's art direction; one art-fix round redraws what it flagged. run.ts re-tests the fixed game and keeps
 * the change only if every playtest still passes and the second review scores at least as high.
 * Added after generated games passed every check while looking like placeholders: nothing ever looked at them.
 * LangGraph port: a node after the playtest gate, with an undo edge.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunContext } from '../context';
import { callStructured, normalizeWriteFilesInput, writeFilesRepairHint, type ImageInput } from '../llm';
import { loadPrompt, rulesDoc } from '../prompt-loader';
import { FixWriteFiles, LooksReview, type GamePlan, type LooksScores } from '../schemas';
import { isEditableGamePath, lastWins, writeProblems } from '../workspace';

const GAME = 'src/game/';

/** Rules §8b (the quality bar), cut from the rules document so reviewer and programmer read the same text. */
export function qualityBar(repoRoot: string): string {
  const doc = readFileSync(join(repoRoot, 'GAME_TEMPLATE_RULES.md'), 'utf8');
  const start = doc.indexOf('### 8b.');
  if (start < 0) throw new Error('GAME_TEMPLATE_RULES.md has no §8b (art quality bar)');
  const end = doc.indexOf('\n## ', start);
  return doc.slice(start, end < 0 ? undefined : end).trim();
}

export function artDirection(plan: GamePlan): string {
  const a = plan.design.art;
  return JSON.stringify({ style: a.style, palette: a.palette, light: a.light, layers: a.layers, sprites: a.sprites }, null, 2);
}

export const total = (s: LooksScores) => s.readability + s.craft + s.depth + s.cohesion;

/** A fix round runs when something major is wrong or any score is 3 or lower. */
export function needsFix(r: LooksReview): boolean {
  return r.problems.some((p) => p.severity === 'major') || Math.min(r.scores.readability, r.scores.craft, r.scores.depth, r.scores.cohesion) <= 3;
}

function shotImages(shots: string[]): ImageInput[] {
  return shots.map((path, i) => ({ path, label: `Screenshot ${i + 1} of ${shots.length} (gameplay):` }));
}

export async function review(input: { plan: GamePlan; prompt: string; shots: string[]; round: number }, ctx: RunContext): Promise<LooksReview> {
  const label = `looks-review-${input.round}`;
  ctx.emit('nodeProgress', { step: 'looks', status: 'start', phase: 'review', round: input.round, shots: input.shots.length });
  const size = input.plan.config.orientation === 'portrait' ? '720×1280 (portrait)' : '1280×720 (landscape)';
  const p = loadPrompt('looks-review', { bar: qualityBar(ctx.repoRoot), prompt: input.prompt, size, direction: artDirection(input.plan) });
  const out = await callStructured(ctx, {
    step: label,
    role: 'sonnet',
    system: [{ text: p.system }],
    user: p.user,
    images: shotImages(input.shots),
    tool: { name: 'submit_review', description: 'Submit the art review of the screenshots.', schema: LooksReview },
    maxTokens: 4000,
  });
  ctx.emit('nodeProgress', { step: 'looks', status: 'detail', phase: 'review', round: input.round, summary: out.summary, scores: out.scores, total: total(out.scores), problems: out.problems, shots: input.shots.map((s) => s.slice(ctx.runDir.length + 1)) });
  return out;
}

/** Files the art fix may change: art/, scenes/ and entities/ (never data/: levels, tuning and solutions stay). */
export function filesForLooks(ctx: RunContext): string[] {
  return ctx.workspace.list(GAME).map((p) => p.slice(GAME.length))
    .filter((p) => isEditableGamePath(p) && /^(art|scenes|entities)\//.test(p));
}

export async function fix(input: { plan: GamePlan; review: LooksReview; shots: string[] }, ctx: RunContext): Promise<{ written: string[] }> {
  const label = 'looks-fix';
  ctx.emit('nodeProgress', { step: 'looks', status: 'start', phase: 'fix', problems: input.review.problems.length });
  const files = filesForLooks(ctx);
  const allowed = new Set(files);
  const fileBlocks = files.map((f) => `### src/game/${f}\n\`\`\`ts\n${ctx.workspace.read(GAME + f)}\n\`\`\``).join('\n\n');
  const readOnly = ['data/tuning.ts'].filter((f) => ctx.workspace.read(GAME + f) !== undefined)
    .map((f) => `### src/game/${f} (read only)\n\`\`\`ts\n${ctx.workspace.read(GAME + f)}\n\`\`\``).join('\n\n');
  const task = [
    `Art review (scores out of 5):\n\`\`\`json\n${JSON.stringify(input.review, null, 2)}\n\`\`\``,
    `\nArt direction from the game plan:\n\`\`\`json\n${artDirection(input.plan)}\n\`\`\``,
    `\nGame: ${input.plan.config.title} — ${input.plan.design.coreLoop}`,
    `\nFiles you may change (src/game/…; return full contents of every file you change):\n${files.map((f) => `- ${f}`).join('\n')}`,
    `\n${fileBlocks}`,
    readOnly ? `\n${readOnly}` : '',
  ].join('\n');
  const p = loadPrompt('looks-fix', { task });
  let lastReport = 0;
  const out = await callStructured(ctx, {
    step: label,
    role: 'sonnet',
    system: [{ text: rulesDoc(ctx.repoRoot), cache: true }, { text: p.system }],
    user: p.user,
    images: shotImages(input.shots),
    tool: { name: 'write_files', description: 'Write the complete changed files (paths relative to src/game/).', schema: FixWriteFiles },
    maxTokens: 64000,
    normalizeInput: normalizeWriteFilesInput,
    repairHint: writeFilesRepairHint,
    onProgress: (chars) => {
      if (chars - lastReport >= 4000) { lastReport = chars; ctx.emit('nodeProgress', { step: 'looks', status: 'streaming', phase: 'fix', chars }); }
    },
    validate: (w) => {
      const errs = writeProblems(w.files);
      const bad = w.files.filter((f) => !allowed.has(f.path) && !(isEditableGamePath(f.path) && f.path.startsWith('art/')));
      if (bad.length) errs.push(`You may only write art/, scenes/ and entities/ files (${[...allowed].join(', ')} or a new art/ file). Not allowed: ${bad.map((f) => f.path).join(', ')}.`);
      return errs.length ? errs.join('\n') : null;
    },
  });
  const { files: outFiles } = lastWins(out.files);
  for (const f of outFiles) {
    ctx.workspace.write(GAME + f.path, f.content, label);
    ctx.emit('fileGenerated', { path: GAME + f.path, bytes: Buffer.byteLength(f.content), step: label });
  }
  ctx.emit('nodeProgress', { step: 'looks', status: 'done', phase: 'fix', files: outFiles.map((f) => f.path), notes: out.notes?.slice(0, 1500) });
  return { written: outFiles.map((f) => f.path) };
}
