import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Icon } from '@/components/routescape/Icon';
import { ModeSelector } from '@/components/routescape/Mode';
import { reverseGeocode } from '@/lib/api';
import { TRANSPORT } from '@/lib/transport';
import type { TransportMode } from '@/lib/types';

interface Props {
  lat: number;
  lng: number;
  /** Name of the previous stop, or null when this will be the starting point. */
  fromName: string | null;
  defaultMode: TransportMode;
  /** Name from the place search; skips the reverse lookup. */
  initialName?: string;
  onCancel: () => void;
  onConfirm: (name: string, mode: TransportMode | undefined) => void;
}

const fallbackName = (lat: number, lng: number) => `${lat.toFixed(3)}, ${(((lng + 540) % 360) - 180).toFixed(3)}`;

export function TransportModal({ lat, lng, fromName, defaultMode, initialName, onCancel, onConfirm }: Props) {
  const isStart = fromName === null;
  const [mode, setMode] = useState<TransportMode>(defaultMode);
  const [name, setName] = useState(initialName ?? '');
  const [looking, setLooking] = useState(!initialName);
  const edited = useRef(false);

  useEffect(() => {
    if (initialName) return;
    const ctrl = new AbortController();
    reverseGeocode(lat, lng, ctrl.signal)
      .then((found) => {
        if (!edited.current) setName(found ?? fallbackName(lat, lng));
      })
      .catch(() => {
        if (!ctrl.signal.aborted && !edited.current) setName(fallbackName(lat, lng));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLooking(false);
      });
    return () => ctrl.abort();
  }, [lat, lng, initialName]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirm(name.trim() || fallbackName(lat, lng), isStart ? undefined : mode);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent showCloseButton={false} className="gap-0 p-0 sm:max-w-[30rem]">
        <form onSubmit={submit} className="flex flex-col gap-5 p-5">
          <DialogHeader className="gap-1">
            <DialogTitle>{isStart ? 'Start your trip here' : 'Add a stop'}</DialogTitle>
            <DialogDescription>{isStart ? 'Your route begins at this place.' : `From ${fromName}.`}</DialogDescription>
          </DialogHeader>

          <Field>
            <FieldLabel htmlFor="stop-name" className="label">
              Place name
            </FieldLabel>
            <div className="relative">
              <Input
                id="stop-name"
                // Focus the name on desktop only; on touch screens it would pop the keyboard over the map.
                autoFocus={window.matchMedia('(pointer: fine)').matches}
                name="stop-name"
                autoComplete="off"
                value={name}
                placeholder={looking ? 'Looking up this place…' : 'Name this stop'}
                onChange={(e) => {
                  edited.current = true;
                  setName(e.target.value);
                }}
                className="heading-sm"
              />
              {looking && !name && (
                <Loader2
                  aria-label="Looking up the place name"
                  strokeWidth={1.75}
                  className="absolute top-1/2 right-3.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
                />
              )}
            </div>
          </Field>

          {!isStart && (
            <div className="flex flex-col gap-2">
              <span id="mode-label" className="label">
                How do you get there?
              </span>
              <ModeSelector value={mode} onChange={setMode} aria-label="How do you get there?" />
              <p className="body-sm text-muted-foreground" aria-live="polite">
                {TRANSPORT[mode].label}: {TRANSPORT[mode].hint.toLowerCase()}.
              </p>
            </div>
          )}

          <DialogFooter className="mx-0 mb-0 gap-2 border-0 bg-transparent p-0">
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="brand">
              <Icon name={isStart ? 'pin' : 'plus'} size={18} />
              {isStart ? 'Start here' : 'Add stop'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
