/**
 * pnpm gen:llm-check — one tiny structured call to each model (Haiku, Sonnet) through llm.ts.
 * Verifies credentials, model ids, forced tool use, zod validation and the cost maths.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod/v4';
import { RunContext } from './context';
import { loadGeneratorEnv } from './env';
import { callStructured, modelId, requireLlmEnv } from './llm';
import { Workspace } from './workspace';

const ROOT = resolve(__dirname, '..');
loadGeneratorEnv(ROOT);
requireLlmEnv();

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'gen-llm-check-'));
  const ctx = new RunContext('llm-check', dir, dir, ROOT, new Workspace(), { playtest: false, screens: false, keep: false, interactive: false, costCap: 0.5 });
  const Echo = z.object({ word: z.string(), length: z.number().int() });
  for (const role of ['haiku', 'sonnet'] as const) {
    const t0 = Date.now();
    const out = await callStructured(ctx, {
      step: `check-${role}`,
      role,
      system: [{ text: 'You are a precise test fixture.' }],
      user: 'Pick any English animal name and report it with its letter count.',
      tool: { name: 'submit_echo', description: 'Submit the word and its length', schema: Echo },
      maxTokens: 256,
      validate: (d) => (d.word.length === d.length ? null : `length must be ${d.word.length}`),
    });
    console.log(`✓ ${role} (${modelId(role)}): ${JSON.stringify(out)} in ${Date.now() - t0} ms, $${ctx.byStep[`check-${role}`].usd.toFixed(5)}`);
  }
  console.log(`total $${ctx.total.toFixed(5)} · call logs in ${dir}/calls`);
}

main().catch((e) => { console.error('✗', e instanceof Error ? e.message : e); process.exit(1); });
