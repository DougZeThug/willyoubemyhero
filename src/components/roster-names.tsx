import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { LockedCard } from "@/components/locked-card";
import { Skeleton } from "@/components/ui/skeleton";
import type { ImageUrlSet } from "@/lib/media";
import { cn } from "@/lib/utils";

export type RosterName = {
  id: string;
  name: string;
  /** "3 current holders", or null when nobody could say. */
  heldBy: string | null;
  /** What its card is called while it flies to its own page (card-flight.ts). */
  flight: string;
};

/**
 * The roster for somebody who has no card of anybody yet: who is in here, by name.
 *
 * As a binder page it was a wall of the same gray back eighteen times, each with the same line
 * under it, and on a wide screen that wall was most of the page. A name is what they are looking
 * for. The back is only there to say that there is a card behind it, and what it means that they
 * have not got it is said once, over all of them.
 */
export function RosterNames({
  query,
  onQuery,
  players,
  back,
  onOpen,
}: {
  query: string;
  onQuery: (query: string) => void;
  /** Who answers to the query, and everybody while there is none. */
  players: readonly RosterName[];
  back: ImageUrlSet | null;
  onOpen: (flight: string) => void;
}) {
  const someone = query.trim();
  return (
    // As tall as it was, near enough, or the field slides down the page as the names go.
    <div className={cn(someone && "min-h-[70dvh]")}>
      <input
        type="search"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        aria-label="Find a roster player"
        placeholder="Find a roster player"
        autoComplete="off"
        className="nf-field mb-4"
      />
      <p
        role="status"
        className={cn(players.length > 0 ? "sr-only" : "p-4 text-center text-muted-foreground")}
      >
        {someone === ""
          ? ""
          : players.length === 0
            ? // The same words whether or not a hidden card has that name. Anything more helpful
              // here would be telling somebody that one does.
              `No roster match for “${someone}”. Packs also include teams, pets and friends.`
            : `${players.length} ${players.length === 1 ? "player" : "players"} called “${someone}”.`}
      </p>
      {someone === "" && (
        <p className="mb-2 text-label text-muted-foreground">
          Their cards come out of packs, and none of them is in your Vault yet.
        </p>
      )}
      <ul className="nf-who">
        {players.map(({ id, name, heldBy, flight }) => (
          <li key={id}>
            <Link
              to="/players/$id"
              params={{ id }}
              search={{ view: 1 }}
              // Only on to who is on the screen, for somebody who has looked a name up.
              state={{ binder: players.map((p) => p.id) }}
              onClick={() => onOpen(flight)}
              className="nf-line group"
            >
              <span className="nf-who-back" data-flight={flight}>
                <LockedCard back={back} name={name} inGrid className="rounded-[5px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="nf-tile-name nf-who-name group-hover:text-primary">{name}</span>
                {heldBy && <span className="block text-meta text-muted-foreground">{heldBy}</span>}
              </span>
              <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The same rows while the roster is on its way. */
export function RosterNamesWaiting({ count }: { count: number }) {
  return (
    <div aria-hidden className="nf-who">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} data-testid="card-skeleton" className="nf-line">
          <Skeleton className="nf-who-back skeleton-sweep aspect-[5/7] animate-none rounded-[5px]" />
          <Skeleton className="skeleton-sweep h-4 w-1/2 animate-none rounded" />
        </div>
      ))}
    </div>
  );
}
