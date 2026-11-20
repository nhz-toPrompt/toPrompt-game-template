'use client';
import { Button } from '@/components/ui/button';
import type { DialogPayload } from '@/game/core/types';
import { useHint } from '../hooks';

/** Story/dialog box at the bottom of the game area. Tap or Space advances when there are no choices. */
export function DialogOverlay({ dialog, onChoose }: { dialog: DialogPayload; onChoose: (choiceId?: string) => void }) {
  const hint = useHint();
  const hasChoices = !!dialog.choices?.length;
  return (
    <div
      className="absolute inset-x-0 bottom-0 z-20 flex justify-center animate-in fade-in-0 slide-in-from-bottom-4 duration-200"
      style={{
        paddingLeft: 'max(0.75rem, env(safe-area-inset-left))',
        paddingRight: 'max(0.75rem, env(safe-area-inset-right))',
        paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
      }}
    >
      <div
        role="dialog"
        aria-label={dialog.speaker ?? 'Dialog'}
        data-testid="story-dialog"
        className="w-full max-w-2xl rounded-xl border border-foreground/10 bg-card/92 p-4 shadow-2xl backdrop-blur"
        onPointerDown={() => { if (!hasChoices) onChoose(); }}
      >
        {dialog.speaker && <p className="mb-1 text-xs font-semibold tracking-widest text-accent uppercase">{dialog.speaker}</p>}
        <p className="text-base leading-relaxed text-card-foreground sm:text-lg">{dialog.text}</p>
        {hasChoices ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {dialog.choices!.map((c, i) => (
              <Button key={c.id} data-testid="dialog-choice" variant={i === 0 ? 'default' : 'outline'} onClick={() => onChoose(c.id)} autoFocus={i === 0}>
                {c.label}
              </Button>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-right text-xs text-muted-foreground">{hint('Space ▸', 'Tap ▸')}</p>
        )}
      </div>
    </div>
  );
}
