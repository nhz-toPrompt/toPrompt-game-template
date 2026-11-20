'use client';
/** Shared overlay frame: dimmed backdrop, safe-area padding, 180 ms fade+scale in. LOCKED. */
import { cn } from '@/lib/utils';

export const SAFE_PAD: React.CSSProperties = {
  paddingTop: 'max(1rem, env(safe-area-inset-top))',
  paddingRight: 'max(1rem, env(safe-area-inset-right))',
  paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
  paddingLeft: 'max(1rem, env(safe-area-inset-left))',
};

export function Overlay({ children, className, dim = true, label }: { children: React.ReactNode; className?: string; dim?: boolean; label: string }) {
  return (
    <div
      role="dialog"
      aria-label={label}
      className={cn('absolute inset-0 z-20 flex items-center justify-center overflow-y-auto', dim && 'bg-background/55 backdrop-blur-[2px]', 'animate-in fade-in-0 duration-150')}
      style={SAFE_PAD}
    >
      <div className={cn('my-auto w-full max-w-md animate-in zoom-in-95 fade-in-0 duration-200', className)}>{children}</div>
    </div>
  );
}

export function KeyHint({ children }: { children: React.ReactNode }) {
  return <p className="mt-3 text-center text-xs text-muted-foreground">{children}</p>;
}
