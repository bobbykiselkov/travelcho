import { useRef, useState } from 'react';
import { ArrowLeft, TriangleAlert, Upload } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/routescape/Icon';
import { tripDayRange } from '@/lib/story';
import { TripFileError, readTripFile } from '@/lib/tripFile';
import type { Trip } from '@/lib/types';
import { tripName } from '@/lib/useTrip';
import { cn } from '@/lib/utils';

/** "4 stops · 12 – 19 May 2026": what a trip holds, for its row in the list. */
function tripDetail(trip: Trip): string {
  const n = trip.stops.length;
  const parts = [n === 0 ? 'No stops yet' : n === 1 ? '1 stop' : `${n} stops`];
  const days = tripDayRange(trip.stops);
  if (days) parts.push(days);
  return parts.join(' · ');
}

/**
 * Every saved trip, the latest change first, in place of the open trip in the panel. Pick one to
 * open it, delete one (after a confirm), start a new one, or import one from a JSON or CSV file.
 */
export function TripList({ trips, activeId, onOpen, onCreate, onImport, onDelete, onBack }: {
  trips: Trip[];
  activeId: string;
  onOpen: (id: string) => void;
  onCreate: () => void;
  /** Add a trip read from a file and open it. */
  onImport: (trip: Trip) => void;
  onDelete: (id: string) => void;
  onBack: () => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  // `attempt` keys the message, so a second failed import replays its entrance instead of changing nothing.
  const [importError, setImportError] = useState<{ message: string; attempt: number } | null>(null);

  const importFile = async (file: File) => {
    try {
      onImport(await readTripFile(file));
    } catch (err) {
      const message = err instanceof TripFileError ? err.message : "This file couldn't be read.";
      setImportError((prev) => ({ message, attempt: (prev?.attempt ?? 0) + 1 }));
    }
  };

  return (
    <>
      <div className="flex items-center gap-2 px-5 pb-3">
        <Button variant="ghost" size="icon-sm" className="-ml-2 text-muted-foreground" aria-label="Back to the open trip" onClick={onBack}>
          <ArrowLeft strokeWidth={1.75} className="size-[18px]" />
        </Button>
        <h2 className="heading-md">Your trips</h2>
        <span className="data-sm ml-auto text-muted-foreground">{trips.length}</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
        <ul aria-label="Trips" className="flex flex-col gap-0.5">
          {trips.map((trip) => {
            const name = tripName(trip);
            const current = trip.id === activeId;
            return (
              <li key={trip.id} className="group/trip relative flex items-center rounded-lg hover:bg-accent has-focus-visible:bg-accent">
                <button
                  type="button"
                  aria-current={current ? 'true' : undefined}
                  onClick={() => onOpen(trip.id)}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-2 text-left outline-none"
                >
                  <span
                    aria-hidden
                    className={cn(
                      'grid size-9 flex-none place-items-center rounded-full border',
                      current ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground',
                    )}
                  >
                    <Icon name={current ? 'check' : 'route'} size={16} />
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className={cn('label truncate', !trip.title.trim() && 'text-muted-foreground')}>{name}</span>
                    <span className="caption truncate text-muted-foreground">
                      {current && <span className="text-foreground">Open · </span>}
                      {tripDetail(trip)}
                    </span>
                  </span>
                </button>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Delete ${name}`}
                      title="Delete trip"
                      className="mr-1 size-8 text-muted-foreground hover:text-destructive sm:opacity-0 sm:group-hover/trip:opacity-100 sm:group-focus-within/trip:opacity-100"
                    >
                      <Icon name="x" size={14} />
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Delete “{name}”?</AlertDialogTitle>
                      <AlertDialogDescription>
                        This deletes the trip, its {trip.stops.length === 1 ? 'stop' : `${trip.stops.length} stops`} and their photos. You can't undo it.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Keep trip</AlertDialogCancel>
                      <AlertDialogAction variant="destructive" onClick={() => onDelete(trip.id)}>
                        Delete trip
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </li>
            );
          })}
        </ul>
      </div>

      <footer className="border-t border-border px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {importError && (
          <p
            key={importError.attempt}
            role="alert"
            className="caption mb-3 flex gap-1.5 text-destructive motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-180 motion-safe:ease-quick"
          >
            <TriangleAlert strokeWidth={1.75} className="mt-px size-3.5 flex-none" aria-hidden />
            {importError.message}
          </p>
        )}
        <div className="flex gap-2">
          <Button variant="brand" className="flex-1" onClick={onCreate}>
            <Icon name="plus" size={18} /> New trip
          </Button>
          <Button variant="outline" onClick={() => fileInput.current?.click()} title="Import a trip from a JSON or CSV file">
            <Upload strokeWidth={1.75} /> Import
          </Button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept=".json,.csv,application/json,text/csv"
          className="hidden"
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void importFile(file);
          }}
        />
      </footer>
    </>
  );
}
