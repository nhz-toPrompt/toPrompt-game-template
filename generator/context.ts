/**
 * Run context passed to every step: `async function step(input, ctx): Promise<output>`.
 * Maps to the agent-server's per-run state + progress emitter when ported.
 */
import type { Usage, ModelRole } from './pricing';
import { priceUsage } from './pricing';
import type { Workspace } from './workspace';

/** Event names map 1:1 to the builder's SSE frames (stage ↔ postGenStage). */
export type GenEvent = 'nodeProgress' | 'fileGenerated' | 'costUpdate' | 'stage';

export interface StepCost { usd: number; calls: number; input: number; output: number; cacheWrite: number; cacheRead: number }

export class CostCapError extends Error {
  constructor(readonly total: number, readonly cap: number) {
    super(`run cost $${total.toFixed(2)} exceeded the $${cap.toFixed(2)} cap`);
  }
}

/** The run was stopped on request (UI Stop button). */
export class CancelledError extends Error {
  constructor() { super('stopped on request'); }
}

export interface RunOptions {
  playtest: boolean;
  screens: boolean;
  keep: boolean;
  interactive: boolean;
  costCap: number;
  /** Playtest browser profile: 'normal' (headed GPU) or 'headless' (SwiftShader headless CI). */
  playtestProfile?: 'normal' | 'headless';
  /** ⑦b looks review + one art-fix round after a passing playtest (default on; needs playtest). */
  looks?: boolean;
  /** Aborting it stops the run: the AI call in flight is cancelled and running subprocesses are killed. */
  signal?: AbortSignal;
}

export class RunContext {
  readonly byStep: Record<string, StepCost> = {};
  total = 0;
  callIndex = 0;
  private listeners: Array<(e: GenEvent, p: Record<string, unknown>) => void> = [];

  constructor(
    readonly runId: string,
    readonly runDir: string,
    readonly appDir: string,
    readonly repoRoot: string,
    readonly workspace: Workspace,
    readonly options: RunOptions,
  ) {}

  /** Throws CancelledError when the run was stopped (checked between steps). */
  checkCancelled(): void {
    if (this.options.signal?.aborted) throw new CancelledError();
  }

  on(fn: (e: GenEvent, p: Record<string, unknown>) => void): void {
    this.listeners.push(fn);
  }

  emit(event: GenEvent, payload: Record<string, unknown>): void {
    for (const l of this.listeners) l(event, payload);
  }

  /** Price a response, add it to the run, emit costUpdate, enforce the per-run cap. */
  addUsage(step: string, role: ModelRole, u: Usage, opts?: { ignoreCap?: boolean }): number {
    const usd = priceUsage(role, u);
    const s = (this.byStep[step] ??= { usd: 0, calls: 0, input: 0, output: 0, cacheWrite: 0, cacheRead: 0 });
    s.usd += usd;
    s.calls++;
    s.input += u.input_tokens;
    s.output += u.output_tokens;
    s.cacheWrite += u.cache_creation_input_tokens ?? 0;
    s.cacheRead += u.cache_read_input_tokens ?? 0;
    this.total += usd;
    this.emit('costUpdate', { step, usd, total: this.total });
    if (!opts?.ignoreCap && this.total > this.options.costCap) throw new CostCapError(this.total, this.options.costCap);
    return usd;
  }
}
