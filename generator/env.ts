/** Loads .env.generator (git-ignored) into process.env if present. Values are never printed. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function loadGeneratorEnv(repoRoot: string): void {
  const file = join(repoRoot, '.env.generator');
  if (existsSync(file)) process.loadEnvFile(file);
}
