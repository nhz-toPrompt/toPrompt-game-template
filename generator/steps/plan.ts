/**
 * ② Game plan (Sonnet, one streamed call): the whole design + config + file list + "choices I made".
 * LangGraph port: node `plan_game` (like plan_features); its output is the locked spec for every later node.
 */
import type { RunContext } from '../context';
import { exampleSummary } from '../examples';
import { callStructured } from '../llm';
import { loadPrompt, rulesDoc } from '../prompt-loader';
import { GamePlan, type TriageResult } from '../schemas';
import { isEditableGamePath } from '../workspace';

export interface PlanInput {
  prompt: string;
  triage: TriageResult;
  answers: Record<string, string>;
  /** The user chose "build anyway" after triage said unsupported. */
  forced?: boolean;
}

export async function step(input: PlanInput, ctx: RunContext): Promise<GamePlan> {
  ctx.emit('nodeProgress', { step: 'plan', status: 'start' });
  const answers = Object.keys(input.answers).length
    ? input.triage.questions.map((q) => `- ${q.question} → ${input.answers[q.id]}`).join('\n')
    : '(no questions were asked)';
  const p = loadPrompt('plan', {
    prompt: input.prompt,
    triage: JSON.stringify({ style: input.triage.style, clarity: input.triage.clarity, addons: input.triage.addons }, null, 2),
    answers,
    example: exampleSummary(ctx.repoRoot, input.triage.style),
    override: input.forced
      ? `\nThe triage step judged this request not buildable as written (${input.triage.reason ?? 'no reason given'}) and offered: ${input.triage.offer ?? '—'}. The user chose to build it anyway. Build the closest single-player 2D game on this foundation that keeps as much of the request as possible, and list in choices what you changed and why.`
      : '',
  });
  let lastReport = 0;
  const plan = await callStructured(ctx, {
    step: 'plan',
    role: 'sonnet',
    system: [{ text: rulesDoc(ctx.repoRoot), cache: true }, { text: p.system }],
    user: p.user,
    tool: { name: 'submit_plan', description: 'Submit the complete game plan.', schema: GamePlan },
    maxTokens: 16000,
    onProgress: (chars) => {
      if (chars - lastReport >= 1500) { lastReport = chars; ctx.emit('nodeProgress', { step: 'plan', status: 'streaming', chars }); }
    },
    validate: (g) => validatePlan(g, input.triage),
    extraRetryOnNewProblem: true,
  });
  ctx.emit('nodeProgress', { step: 'plan', status: 'done', title: plan.config.title, files: plan.files.length, levels: plan.config.levels });
  return plan;
}

export function validatePlan(g: GamePlan, t: TriageResult): string | null {
  // Add-ons are flags decided by triage; the plan copies them. Normalize instead of failing the run over a copy
  // (a plan once added leaderboard/cloudSave/accounts "per the user's competitive requirements" to a prompt that
  // asked only for a local top 5 and a daily challenge).
  g.config.addons = [...t.addons];
  const errs: string[] = [];
  const c = g.config;
  if (c.style !== t.style) errs.push(`config.style must be "${t.style}" (the triaged style).`);
  if (g.scenes[0]?.key !== 'Boot') errs.push('scenes[0] must be the Boot scene with key "Boot".');
  if (!g.scenes.some((s) => s.key === c.startScene) || c.startScene === 'Boot') errs.push(`config.startScene "${c.startScene}" must be the key of a gameplay scene in scenes[].`);
  if (c.style === 'physics' && c.physics.engine !== 'matter') errs.push('physics style uses physics.engine "matter".');
  const paths = g.files.map((f) => f.path);
  for (const p of paths) if (!isEditableGamePath(p)) errs.push(`files: "${p}" is not an editable path (scenes/, entities/, data/ or art/ + .ts).`);
  for (const req of ['scenes/index.ts', 'scenes/BootScene.ts', 'data/tuning.ts']) if (!paths.includes(req)) errs.push(`files must include ${req}.`);
  for (const s of g.scenes) if (!paths.includes(s.file)) errs.push(`scene ${s.key}: its file "${s.file}" is missing from files[].`);
  // Same rule as check:game R14: solutions are required for multi-level games; a single-level game decides
  // (a winnable story or puzzle: yes; an endless score chase: no).
  if (c.levels > 1 && !g.solutionsRequired) errs.push(`solutionsRequired must be true: config.levels is ${c.levels}.`);
  if (!paths.includes('data/solutions.ts')) errs.push('files must include data/solutions.ts (every game proves it works: level solutions, or demo + lose for an endless game).');
  if (c.levels > 1 && g.design.content.levels.length !== c.levels) errs.push(`config.levels is ${c.levels} but design.content.levels has ${g.design.content.levels.length} entries.`);
  const keys = c.hud.map((h) => h.key);
  if (new Set(keys).size !== keys.length) errs.push('hud keys must be unique.');
  for (const h of c.hud) if ((h.format === 'hearts' || h.format === 'bar') && !h.max) errs.push(`hud "${h.key}" (${h.format}) needs max.`);
  // config.addons is not checked here: plan.step overwrites it with triage's list (add-ons are triage's decision).
  return errs.length ? `The plan has problems:\n${errs.map((e) => `- ${e}`).join('\n')}` : null;
}
