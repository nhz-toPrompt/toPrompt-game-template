'use client';
import type { Stats } from '@/game/core/types';

export function StatsGrid({ stats }: { stats?: Stats }) {
  const entries = Object.entries(stats ?? {});
  if (entries.length === 0) return null;
  return (
    <dl className="grid w-full grid-cols-2 gap-2 text-left">
      {entries.map(([k, v]) => (
        <div key={k} className="rounded-md bg-muted/60 px-3 py-2">
          <dt className="text-[0.65rem] tracking-wider text-muted-foreground uppercase">{k}</dt>
          <dd className="font-semibold tabular-nums">{typeof v === 'number' ? v.toLocaleString() : v}</dd>
        </div>
      ))}
    </dl>
  );
}
