'use client';
/** HUD: renders gameConfig.hud from 'stat' events. LOCKED. Re-renders only when a stat changes. */
import { memo, useLayoutEffect, useRef } from 'react';
import { Heart } from 'lucide-react';
import { Progress } from '@/components/ui/progress';
import type { GameConfig } from '@/game/core/configSchema';

type HudItemCfg = GameConfig['hud'][number];

const nf = new Intl.NumberFormat();

export function formatTime(v: number): string {
  const total = Math.max(0, Math.floor(v));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Number with thousands separator and a short count-up (DOM-only animation, no React re-renders). */
function CountUp({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = shown.current;
    const to = value;
    if (from === to) { el.textContent = nf.format(to); return; }
    el.textContent = nf.format(from);
    const start = performance.now();
    const dur = Math.min(400, 120 + Math.abs(to - from) * 4);
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / dur);
      const eased = 1 - (1 - k) ** 3;
      const v = Math.round(from + (to - from) * eased);
      shown.current = v;
      el.textContent = nf.format(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); shown.current = to; };
  }, [value]);
  return <span ref={ref} className="tabular-nums">{nf.format(value)}</span>;
}

const HudItem = memo(function HudItem({ item, value }: { item: HudItemCfg; value: string | number | undefined }) {
  const num = typeof value === 'number' ? value : Number(value ?? 0);
  let body: React.ReactNode;
  switch (item.format) {
    case 'time':
      body = <span className="tabular-nums">{formatTime(num)}</span>;
      break;
    case 'hearts': {
      const max = item.max ?? 3;
      body = (
        <span className="flex items-center gap-0.5" aria-label={`${num} of ${max}`}>
          {Array.from({ length: max }, (_, i) => (
            <Heart key={i} className={`size-5 ${i < num ? 'fill-[var(--hud-heart)] text-[var(--hud-heart)]' : 'text-foreground/35'}`} />
          ))}
        </span>
      );
      break;
    }
    case 'bar': {
      const max = item.max ?? 100;
      body = <Progress value={Math.max(0, Math.min(100, (num / max) * 100))} className="h-2.5 w-24 bg-foreground/15" />;
      break;
    }
    case 'text':
      body = <span>{value ?? ''}</span>;
      break;
    default:
      body = <CountUp value={Number.isFinite(num) ? num : 0} />;
  }
  return (
    <div className="flex min-w-0 flex-col items-start rounded-lg bg-background/45 px-2.5 py-1 leading-tight backdrop-blur-sm">
      <span className="text-[0.65rem] font-medium tracking-wider text-foreground/65 uppercase">{item.label}</span>
      <span className="text-base font-semibold text-foreground sm:text-lg">{body}</span>
    </div>
  );
});

export function Hud({ items, stats }: { items: HudItemCfg[]; stats: Record<string, string | number> }) {
  return (
    <div className="flex min-w-0 flex-wrap items-start gap-1.5 sm:gap-2">
      {items.map((it) => <HudItem key={it.key} item={it} value={stats[it.key]} />)}
    </div>
  );
}
