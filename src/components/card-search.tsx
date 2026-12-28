import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/** Fewer cards than this are read faster than a field is typed in or a list is narrowed. */
const WORTH_SEARCHING = 7;

/**
 * Whether a list gets the field. It keeps one that has something in it, however short the list
 * has become: a word nobody can see or take out would go on hiding the rest.
 */
export const worthSearching = (cards: number, query: string) =>
  cards >= WORTH_SEARCHING || query !== "";

/**
 * The field over a list of cards inside a sheet. It stays put while the list goes by under it, so
 * the way to the next card is never a screen away.
 */
export function CardSearch({
  query,
  onQuery,
  label = "Find a card",
  className,
}: {
  query: string;
  onQuery: (query: string) => void;
  label?: string;
  className?: string;
}) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className={cn("relative", className)}>
      <input
        ref={field}
        type="search"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        // Done with typing, not with the sheet.
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        aria-label={label}
        placeholder="Card, person, team or set"
        autoComplete="off"
        enterKeyHint="search"
        className="nf-field pr-12 text-ellipsis"
      />
      {query !== "" && (
        <button
          type="button"
          aria-label="Clear the search"
          className="absolute inset-y-0 right-0 grid w-12 place-items-center text-muted-foreground"
          onClick={() => {
            onQuery("");
            field.current?.focus();
          }}
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

/**
 * Bring the row somebody last had back under their eyes when its list returns, and the focus with
 * it. Takes the row's key once, as the list mounts.
 */
export function useBackAt(at: string | null) {
  const list = useRef<HTMLDivElement>(null);
  const once = useRef(at);
  useEffect(() => {
    const key = once.current;
    if (!key) return;
    const row = list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`);
    row?.scrollIntoView({ block: "center" });
    row?.focus({ preventScroll: true });
  }, []);
  return list;
}
