'use client';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type { LevelCompletePayload } from '@/game/core/types';
import { useHint } from '../hooks';
import { KeyHint, Overlay } from './Overlay';
import { StatsGrid } from './StatsGrid';

export function LevelCompleteOverlay({ payload, onNext }: { payload: LevelCompletePayload; onNext: () => void }) {
  const hint = useHint();
  return (
    <Overlay label="Level complete">
      <Card className="gap-4 border-foreground/10 bg-card/85 py-7 text-center shadow-2xl backdrop-blur">
        <CardContent className="flex flex-col items-center gap-4 px-6">
          <div>
            <p className="text-xs font-semibold tracking-widest text-accent uppercase">Level {payload.level}</p>
            <h2 className="text-2xl font-bold tracking-tight">Level complete!</h2>
          </div>
          <p className="text-4xl font-bold tabular-nums">{payload.score.toLocaleString()}</p>
          <StatsGrid stats={payload.stats} />
          <Button size="lg" className="h-12 w-full max-w-56 text-base" onClick={onNext} autoFocus data-testid="next-level">
            Next level <ArrowRight />
          </Button>
          <KeyHint>{hint('Press Space for the next level', 'Tap Next level to continue')}</KeyHint>
        </CardContent>
      </Card>
    </Overlay>
  );
}
