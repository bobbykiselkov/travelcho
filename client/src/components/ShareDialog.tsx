import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Share } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { shareUrl } from '@/lib/share';
import { downloadTrip, type TripFileFormat } from '@/lib/tripFile';
import type { Trip } from '@/lib/types';
import { tripName } from '@/lib/useTrip';

/**
 * "Share this trip": the trip's link (the whole trip is in it, see lib/share) with Copy, and the
 * device's share sheet where there is one, and the trip as a JSON or CSV file to download (see
 * lib/tripFile). Photos aren't in the link or the files, and the dialog says so.
 */
export function ShareDialog({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  /** The file format just downloaded, shown as "Saved" for 2 s like Copy's "Copied". */
  const [saved, setSaved] = useState<TripFileFormat | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const name = tripName(trip);
  const hasPhotos = trip.stops.some((s) => (s.photos?.length ?? 0) > 0);
  const canShare = typeof navigator.share === 'function';

  useEffect(() => {
    let cancelled = false;
    shareUrl(trip)
      .then((link) => !cancelled && setUrl(link))
      .catch(() => !cancelled && setError("This browser can't make a share link."));
    return () => {
      cancelled = true;
    };
  }, [trip]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(null), 2000);
    return () => clearTimeout(timer);
  }, [saved]);

  const save = (format: TripFileFormat) => {
    downloadTrip(trip, format);
    setSaved(format);
  };

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // No clipboard access: select the link so it can be copied by hand.
      input.current?.select();
    }
  };

  const share = () => {
    if (!url) return;
    navigator.share({ title: name, url }).catch(() => {
      // Dismissed, or not allowed: the link is still there to copy.
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} className="gap-5 p-5 sm:max-w-[30rem]">
        <DialogHeader className="gap-1">
          <DialogTitle>Share “{name}”</DialogTitle>
          <DialogDescription>
            Anyone with this link can play the trip and save a copy of it. The whole trip is in the link: nothing is uploaded.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <Input
              ref={input}
              readOnly
              value={url ?? ''}
              placeholder={error ? '' : 'Making the link…'}
              aria-label="Share link"
              onFocus={(e) => e.currentTarget.select()}
              className="data-sm min-w-0 flex-1"
            />
            <Button variant="outline" onClick={() => void copy()} disabled={!url} aria-live="polite">
              {copied ? <Check strokeWidth={1.75} /> : <Copy strokeWidth={1.75} />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          {error && <p className="caption text-destructive">{error}</p>}
        </div>

        <div className="flex flex-col gap-2">
          <p className="label">Save as a file</p>
          <p className="caption text-muted-foreground">To keep, edit in a spreadsheet, or import on another device.</p>
          <div className="flex gap-2">
            {(['json', 'csv'] as const).map((format) => (
              <Button key={format} variant="outline" className="flex-1" onClick={() => save(format)} aria-live="polite">
                {saved === format ? <Check strokeWidth={1.75} /> : <Download strokeWidth={1.75} />}
                {saved === format ? 'Saved' : format.toUpperCase()}
              </Button>
            ))}
          </div>
        </div>

        {hasPhotos && <p className="caption -mt-2 text-muted-foreground">Photos stay on this device and aren't in the link or the files.</p>}

        <DialogFooter className="mx-0 mb-0 gap-2 border-0 bg-transparent p-0">
          <DialogClose asChild>
            <Button type="button" variant="ghost">
              Done
            </Button>
          </DialogClose>
          {canShare && (
            <Button variant="brand" onClick={share} disabled={!url}>
              <Share strokeWidth={1.75} /> Share…
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A share link that couldn't be opened: say why. */
export function ShareLinkFailed({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} className="gap-5 p-5 sm:max-w-[28rem]">
        <DialogHeader className="gap-1">
          <DialogTitle>This trip couldn't be opened</DialogTitle>
          <DialogDescription>{message}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="mx-0 mb-0 gap-2 border-0 bg-transparent p-0">
          <DialogClose asChild>
            <Button type="button" variant="brand">
              OK
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
