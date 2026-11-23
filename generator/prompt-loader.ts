/**
 * Prompts live only in generator/prompts/*.md. A file is split by a line `---USER---` into a system part
 * (static, cacheable) and a user template. `{{name}}` placeholders are filled from vars; a missing var throws.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const DIR = resolve(__dirname, 'prompts');
const SPLIT = /^---USER---\s*$/m;

export function loadPrompt(name: string, vars: Record<string, string> = {}): { system: string; user: string } {
  const raw = readFileSync(join(DIR, `${name}.md`), 'utf8');
  const fill = (t: string) =>
    t.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => {
      if (!(k in vars)) throw new Error(`prompt ${name}: missing {{${k}}}`);
      return vars[k];
    });
  const [sys, user = ''] = raw.split(SPLIT);
  return { system: fill(sys.trim()), user: fill(user.trim()) };
}

/** The foundation contract, used as the first cached system block by every code-writing call. */
export function rulesDoc(repoRoot: string): string {
  return `# GAME_TEMPLATE_RULES.md (the foundation contract)\n\n${readFileSync(join(repoRoot, 'GAME_TEMPLATE_RULES.md'), 'utf8')}`;
}
