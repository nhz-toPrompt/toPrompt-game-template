/**
 * Price table — the single source for generator cost maths.
 * USD per million tokens. CHECK THESE AGAINST CURRENT ANTHROPIC PRICING before trusting cost reports:
 * https://www.anthropic.com/pricing (the values below match Claude Sonnet 4.6 and Haiku 4.5 list prices).
 * Cache writes (5-minute TTL) cost 1.25× the input price; cache reads 0.1×.
 */
export type ModelRole = 'sonnet' | 'haiku';

export const PRICES: Record<ModelRole, { input: number; output: number }> = {
  sonnet: { input: 3, output: 15 },
  haiku: { input: 1, output: 5 },
};
export const CACHE_WRITE_MULTIPLIER = 1.25;
export const CACHE_READ_MULTIPLIER = 0.1;

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

/** Cost in USD of one response's usage. */
export function priceUsage(role: ModelRole, u: Usage): number {
  const p = PRICES[role];
  const perTok = (usd: number) => usd / 1_000_000;
  return (
    u.input_tokens * perTok(p.input) +
    (u.cache_creation_input_tokens ?? 0) * perTok(p.input * CACHE_WRITE_MULTIPLIER) +
    (u.cache_read_input_tokens ?? 0) * perTok(p.input * CACHE_READ_MULTIPLIER) +
    u.output_tokens * perTok(p.output)
  );
}
