'use client';
import { Play, Settings2, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { gameConfig } from '@/game/game.config';
import { useCoarsePointer, useHint } from '../hooks';
import { KeyHint, Overlay } from './Overlay';

export function StartOverlay({ best, mode, onMode, onPlay, onSettings }: {
  best: number;
  mode: 'daily' | 'endless';
  onMode: (m: 'daily' | 'endless') => void;
  onPlay: () => void;
  onSettings: () => void;
}) {
  const hint = useHint();
  const isTouch = useCoarsePointer();
  const controlsHint = isTouch && gameConfig.controls.touchHint ? gameConfig.controls.touchHint : gameConfig.controls.hint;
  return (
    <Overlay label="Start">
      <Card className="relative gap-4 border-foreground/10 bg-card/85 py-7 text-center shadow-2xl backdrop-blur">
        <Button variant="ghost" size="icon" className="absolute top-2 right-2" aria-label="Settings" onClick={onSettings}>
          <Settings2 />
        </Button>
        <CardContent className="flex flex-col items-center gap-4 px-6">
          <div className="space-y-1.5">
            <h1 className="text-3xl font-bold tracking-tight text-balance sm:text-4xl">{gameConfig.title}</h1>
            {gameConfig.tagline && <p className="text-sm text-muted-foreground text-balance">{gameConfig.tagline}</p>}
          </div>
          {controlsHint && (
            <p className="rounded-md bg-muted/70 px-3 py-1.5 text-sm text-foreground/85">{controlsHint}</p>
          )}
          {gameConfig.features.dailyChallenge && (
            <ToggleGroup type="single" variant="outline" value={mode} onValueChange={(v) => v && onMode(v as 'daily' | 'endless')}>
              <ToggleGroupItem value="daily" className="px-4">Daily</ToggleGroupItem>
              <ToggleGroupItem value="endless" className="px-4">Endless</ToggleGroupItem>
            </ToggleGroup>
          )}
          {best > 0 && (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Trophy className="size-4 text-accent" /> Best <span className="font-semibold text-foreground tabular-nums">{best.toLocaleString()}</span>
            </p>
          )}
          <Button size="lg" className="h-14 w-full max-w-60 text-lg font-semibold" onClick={onPlay} autoFocus data-testid="play">
            <Play className="size-5 fill-current" /> Play
          </Button>
          <KeyHint>{hint('Press Space or Enter to start', 'Tap Play to start')}</KeyHint>
        </CardContent>
      </Card>
    </Overlay>
  );
}
