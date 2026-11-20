'use client';
import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { settings, type QualitySetting } from '@/game/core/settings';
import { useSettings } from '../hooks';

function Row({ id, label, desc, checked, onChange }: { id: string; label: string; desc?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <Label htmlFor={id} className="flex flex-col items-start gap-0.5">
        <span>{label}</span>
        {desc && <span className="text-xs font-normal text-muted-foreground">{desc}</span>}
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/** Settings: sound, music, quality, reduced motion, reset local data. All persisted via storage.setSetting. LOCKED. */
export function SettingsDialog({ open, onOpenChange, onReset }: { open: boolean; onOpenChange: (o: boolean) => void; onReset: () => Promise<void> }) {
  const s = useSettings();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setConfirming(false); }}>
      <DialogContent
        className="max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-2rem)] overflow-y-auto sm:max-w-sm"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Saved on this device.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Row id="set-sound" label="Sound" checked={!s.muted} onChange={(v) => settings.set('muted', !v)} />
          <Row id="set-music" label="Music" checked={s.music} onChange={(v) => settings.set('music', v)} />
          <div className="flex flex-col gap-2">
            <Label>Quality</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              className="w-full"
              value={s.quality}
              onValueChange={(v) => v && settings.set('quality', v as QualitySetting)}
            >
              <ToggleGroupItem value="auto" className="flex-1">Auto</ToggleGroupItem>
              <ToggleGroupItem value="high" className="flex-1">High</ToggleGroupItem>
              <ToggleGroupItem value="low" className="flex-1">Low</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <Row
            id="set-motion"
            label="Reduced motion"
            desc="No screen shake, flashes or hit-pauses"
            checked={s.reducedMotion}
            onChange={(v) => settings.set('reducedMotion', v)}
          />
          <div className="border-t pt-4">
            {!confirming ? (
              <Button variant="outline" className="w-full" onClick={() => setConfirming(true)}>
                <Trash2 /> Reset my local data
              </Button>
            ) : (
              <div className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3">
                <p className="text-sm">Delete your best score, top 5, saves and settings on this device? This can&apos;t be undone.</p>
                <div className="flex gap-2">
                  <Button variant="outline" className="flex-1" onClick={() => setConfirming(false)} disabled={busy}>Cancel</Button>
                  <Button
                    variant="destructive"
                    className="flex-1"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try { await onReset(); } finally { setBusy(false); setConfirming(false); }
                    }}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
