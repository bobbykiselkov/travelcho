import { Loader2 } from 'lucide-react';
import { Icon } from '@/components/routescape/Icon';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { searchPlaces } from '@/lib/api';
import type { PlaceResult } from '@/lib/types';
import { cn } from '@/lib/utils';

interface Props {
  /** Bias results towards here (the last stop), so "Porto" after Lisbon finds Portugal's. */
  near?: { lat: number; lng: number };
  onPick: (place: PlaceResult) => void;
}

/** The answer for one query; results for an older query stay on screen while the new one loads. */
type Answer = { query: string; results: PlaceResult[]; failed: boolean };

const DEBOUNCE_MS = 250;

/**
 * Search-as-you-type place finder (ARIA combobox). Results open inline below the field,
 * not as a floating popover, so they stay inside the panel on the mobile bottom sheet too.
 */
export function PlaceSearch({ near, onPick }: Props) {
  const [query, setQuery] = useState('');
  const [answer, setAnswer] = useState<Answer>({ query: '', results: [], failed: false });
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const q = query.trim();
  // The bias is coarse (whole degrees), so editing a stop's name doesn't re-run the search.
  const nearLat = near ? Math.round(near.lat) : undefined;
  const nearLng = near ? Math.round(near.lng) : undefined;
  useEffect(() => {
    if (q.length < 2) return;
    const ctrl = new AbortController();
    const bias = nearLat !== undefined && nearLng !== undefined ? { lat: nearLat, lng: nearLng } : undefined;
    const timer = setTimeout(() => {
      searchPlaces(q, bias, ctrl.signal)
        .then((results) => {
          setAnswer({ query: q, results, failed: false });
          setActive(0);
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setAnswer({ query: q, results: [], failed: true });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q, nearLat, nearLng]);

  const searchable = q.length >= 2;
  const loading = searchable && answer.query !== q;
  const results = searchable ? answer.results : [];
  const failed = searchable && !loading && answer.failed;
  const showList = open && searchable;

  const pick = (place: PlaceResult) => {
    onPick(place);
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      if (results.length) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const place = results[active];
      if (place && showList) pick(place);
    } else if (e.key === 'Escape') {
      if (showList) setOpen(false);
      else setQuery('');
    }
  };

  return (
    <div>
      {/* The clear button sits 4px + 1px border inside the field: concentric corners, floored at half the radius. */}
      <div className="relative [--inner-radius:max(calc(var(--radius-lg)-5px),calc(var(--radius-lg)/2))]">
        <Icon name="search" size={18} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-label="Search a place to add"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
          autoComplete="off"
          name="place-search"
          placeholder="Search a place"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          className="bg-glass-strong pr-11 pl-10 shadow-none"
        />
        {loading ? (
          <Loader2
            aria-label="Searching"
            strokeWidth={1.75}
            className="absolute top-1/2 right-3.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
          />
        ) : (
          query && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Clear search"
              className="absolute top-1/2 right-1 -translate-y-1/2 rounded-(--inner-radius) text-muted-foreground"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
            >
              <Icon name="x" size={16} />
            </Button>
          )
        )}
      </div>

      {/* Results 4px + 1px border in: concentric corners. Opens at once (with "Searching…" if
          nothing is in yet), growing down from the field. */}
      {showList && (
        <div className="glass-row mt-2 origin-top overflow-hidden rounded-xl p-1 [--inner-radius:calc(var(--radius-xl)-5px)] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-[0.97] motion-safe:duration-200 motion-safe:ease-quick">
          <ul id={listId} role="listbox" aria-label="Places">
            {results.map((place, i) => (
              <li
                key={`${place.name}|${place.detail}|${i}`}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                // mousedown, not click: picking must win against the input's blur.
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(place);
                }}
                onMouseMove={() => setActive(i)}
                // New results come in one after another, 40ms apart (capped), so the list reads as a sequence.
                style={{ animationDelay: `${Math.min(i, 6) * 40}ms` }}
                className={cn(
                  'flex min-h-11 cursor-pointer items-center gap-3 rounded-(--inner-radius) px-2.5 py-2',
                  'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1 motion-safe:fill-mode-both motion-safe:duration-300 motion-safe:ease-quick',
                  i === active && 'bg-glass-tint',
                )}
              >
                <Icon name="pin" size={18} className="text-muted-foreground" />
                <span className="min-w-0">
                  <span className="heading-sm block truncate">{place.name}</span>
                  {place.detail && <span className="body-sm block truncate text-muted-foreground">{place.detail}</span>}
                </span>
              </li>
            ))}
          </ul>
          {!loading && !failed && results.length === 0 && (
            <p className="body-sm px-2.5 py-2.5 text-muted-foreground">Nothing matches “{q}”. Check the spelling, or click the map.</p>
          )}
          {failed && (
            <p className="body-sm px-2.5 py-2.5 text-destructive">Search isn't working right now. Click the map to add a stop.</p>
          )}
          {loading && results.length === 0 && (
            <p className="body-sm px-2.5 py-2.5 text-muted-foreground">Searching…</p>
          )}
        </div>
      )}
    </div>
  );
}
