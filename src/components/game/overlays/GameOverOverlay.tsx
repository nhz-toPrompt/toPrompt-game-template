'use client';
import { RotateCcw, Settings2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type { ScoreEntry } from '@/game/core/storage';
import type { GameOverPayload } from '@/game/core/types';
import { gameConfig } from '@/game/game.config';
import { cn } from '@/lib/utils';
import { useHint } from '../hooks';
import { KeyHint, Overlay } from './Overlay';
import { StatsGrid } from './StatsGrid';

export function GameOverOverlay({ payload, top, onAgain, onSettings }: { payload: GameOverPayload; top: ScoreEntry[]; onAgain: () => void; onSettings: () => void }) {
  const hint = useHint();
  return (
    <Overlay label={payload.won ? 'You win' : 'Game over'}>
      <Card className="relative gap-4 border-foreground/10 bg-card/85 py-7 text-center shadow-2xl backdrop-blur">
        <Button variant="ghost" size="icon" className="absolute top-2 right-2" aria-label="Settings" onClick={onSettings}>
          <Settings2 />
        </Button>
        <CardContent className="flex flex-col items-center gap-4 px-6">
          <h2 className={cn('text-3xl font-bold tracking-tight', payload.won ? 'text-accent' : 'text-foreground')}>
            {payload.won ? 'You win!' : 'Game over'}
          </h2>
          <div className="flex flex-col items-center gap-1.5">
            <p className="text-5xl font-bold tabular-nums" data-testid="final-score">{payload.score.toLocaleString()}</p>
            {payload.isBest && <Badge className="animate-in zoom-in-50 bg-accent text-accent-foreground duration-300">New best!</Badge>}
          </div>
          <StatsGrid stats={payload.stats} />
          {gameConfig.features.localLeaderboard && top.length > 0 && (
            <ol className="w-full space-y-1 text-sm">
              {top.map((e, i) => (
                <li
                  key={`${e.at}-${i}`}
                  className={cn('flex items-center justify-between rounded-md px-3 py-1.5', e.at === payload.at ? 'bg-primary text-primary-foreground font-semibold' : 'bg-muted/50')}
                >
                  <span className="tabular-nums">#{i + 1}</span>
                  <span className="tabular-nums">{e.score.toLocaleString()}</span>
                </li>
              ))}
            </ol>
          )}
          <Button size="lg" className="h-12 w-full max-w-56 text-base" onClick={onAgain} autoFocus data-testid="play-again">
            <RotateCcw /> Play again
          </Button>
          <KeyHint>{hint('Press Space to play again', 'Tap Play again')}</KeyHint>
        </CardContent>
      </Card>
    </Overlay>
  );
}
