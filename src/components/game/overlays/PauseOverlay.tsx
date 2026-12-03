'use client';
import { Play, RotateCcw, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useHint } from '../hooks';
import { KeyHint, Overlay } from './Overlay';

export function PauseOverlay({ onResume, onRestart, onSettings }: { onResume: () => void; onRestart: () => void; onSettings: () => void }) {
  const hint = useHint();
  return (
    <Overlay label="Paused">
      <Card className="relative gap-4 border-foreground/10 bg-card/85 py-7 text-center shadow-2xl backdrop-blur">
        <Button variant="ghost" size="icon" className="absolute top-2 right-2" aria-label="Settings" onClick={onSettings}>
          <Settings2 />
        </Button>
        <CardContent className="flex flex-col items-center gap-3 px-6">
          <h2 className="text-2xl font-bold tracking-tight">Paused</h2>
          <Button size="lg" className="h-12 w-full max-w-56 text-base" onClick={onResume} autoFocus>
            <Play className="fill-current" /> Resume
          </Button>
          <Button size="lg" variant="outline" className="h-11 w-full max-w-56" onClick={onRestart} data-testid="restart">
            <RotateCcw /> Restart
          </Button>
          <KeyHint>{hint('Press P or Esc to resume', 'Tap Resume to continue')}</KeyHint>
        </CardContent>
      </Card>
    </Overlay>
  );
}
