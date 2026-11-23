/**
 * ① Triage (Haiku): supported? which style? clear or vague (≤3 questions, each with a default)? add-ons?
 * LangGraph port: node `triage_game` before identity; pauses the run when questions are returned.
 */
import type { RunContext } from '../context';
import { callStructured } from '../llm';
import { loadPrompt } from '../prompt-loader';
import { TriageResult } from '../schemas';

export interface TriageInput { prompt: string }

export async function step(input: TriageInput, ctx: RunContext): Promise<TriageResult> {
  ctx.emit('nodeProgress', { step: 'triage', status: 'start' });
  const p = loadPrompt('triage', { prompt: input.prompt });
  const result = await callStructured(ctx, {
    step: 'triage',
    role: 'haiku',
    system: [{ text: p.system }],
    user: p.user,
    tool: { name: 'submit_triage', description: 'Submit the triage of the game request.', schema: TriageResult },
    maxTokens: 2000,
    validate: (t) => {
      if (!t.supported && (!t.reason || !t.offer)) return 'When supported is false, give both reason and offer.';
      if (!t.supported && t.questions.length) return 'When supported is false, questions must be empty.';
      const bad = t.questions.find((q) => !q.options.includes(q.default));
      if (bad) return `Question ${bad.id}: default "${bad.default}" must be one of its options.`;
      if (t.clarity === 'vague' && t.supported && t.questions.length === 0) return 'A vague request needs 1–3 clarifying questions.';
      return null;
    },
  });
  ctx.emit('nodeProgress', { step: 'triage', status: 'done', supported: result.supported, style: result.style, clarity: result.clarity });
  return result;
}

/** Resolve answers: given answers win, otherwise each question's default. */
export function resolveAnswers(t: TriageResult, given: Record<string, string> = {}): Record<string, string> {
  return Object.fromEntries(t.questions.map((q) => [q.id, given[q.id] ?? q.default]));
}
