import { Fragment, type CSSProperties } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight, X } from "lucide-react";
import { HoloCard } from "@/components/holo-card";
import type { Edition } from "@/lib/card-edition";
import type { ImageUrlSet } from "@/lib/media";
import type { Rarity } from "@/lib/card-rarity";
import { cn } from "@/lib/utils";

/** One finish or level of a card, with the look a print has at it. */
export type NewLook = {
  label: string;
  accent: string;
  rarity: Rarity;
  /** Roster cards only: a player's finish is a frame around the print. */
  edition?: Edition;
};

/**
 * One card that arrived since the last visit.
 *
 * Shaped by the caller, like everything TodayCard renders: this component owns no
 * query and no store, so it can be drawn in a test from a bag of values and cannot
 * mount a second copy of the vault's data.
 *
 * `copies` is counted by the vault from the collection it already holds. It never crosses the
 * wire from the server, and it is never a denominator.
 */
export type NewSinceItem = {
  /** event_participants.id, which /players/$id is addressed by, or a secret's own. */
  id: string;
  kind: "roster" | "secret";
  name: string;
  url: ImageUrlSet | string | null;
  copies: number;
  /** Each finish or level once, from the plainest to the best. */
  looks: readonly NewLook[];
  /** Whose looks those are: every copy they have, the ones that arrived, or the best one. */
  known: "all" | "new" | "best";
};

/** Two levels are two prints to look at. Two copies at one level are the same print twice. */
export const manyLooks = (item: NewSinceItem) => item.kind === "secret" && item.looks.length > 1;

/**
 * What arrived since you last looked, as a row you can swipe.
 *
 * §12 asked for this and for what it must NOT be: no permanent badges on the
 * shelves below, no denominators, and gone the moment it has been acted on. So
 * there is no persistent state here — the strip is a function of one timestamp,
 * and tapping anything in it moves that timestamp.
 *
 * Each of them says what is different now. It used to be a small print with "×2" on its corner
 * and the level of the better copy under it, which read as two of that level.
 */
export function NewSinceStrip({
  items,
  onOpen,
  onDismiss,
  className,
}: {
  items: readonly NewSinceItem[];
  /** Fired before navigation, so the strip is marked seen either way. */
  onOpen: (item: NewSinceItem) => void;
  onDismiss: () => void;
  className?: string;
}) {
  if (items.length === 0) return null;

  return (
    <section aria-labelledby="new-since-heading" className={cn("mt-2", className)}>
      <div className="flex items-center justify-between gap-2">
        <h3 id="new-since-heading" className="text-label font-semibold text-primary">
          New since your last visit
        </h3>
        {/* 44px, like every other control PR 1 swept. Dismissing is the same
            write tapping a card makes, so somebody who has read the row and does
            not want to open anything is not stuck with it for a day. */}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss what's new"
          className="-mr-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground"
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      </div>

      <ul className="nf-news" data-testid="new-since-strip">
        {items.map((item) => (
          <li key={`${item.kind}:${item.id}`}>
            {item.kind === "roster" ? (
              <Link
                to="/players/$id"
                params={{ id: item.id }}
                // Into the viewer, the same as a tap on the shelf below: this
                // strip is here to say a card arrived, and the card is what
                // somebody tapping it came to see (§6).
                search={{ view: 1 }}
                onClick={() => onOpen(item)}
                className="group nf-news-item"
              >
                <Arrival item={item} />
              </Link>
            ) : (
              // A button and not a link, deliberately: a secret has no URL, which
              // is the one thing about it that must not change. See the header of
              // card-viewer.tsx.
              <button type="button" onClick={() => onOpen(item)} className="group nf-news-item">
                <Arrival item={item} />
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Arrival({ item }: { item: NewSinceItem }) {
  return (
    <>
      <span aria-hidden className="nf-news-prints">
        {/* Two are enough to see that they differ. A third would leave no room for the words. */}
        {item.looks.slice(-2).map((look) => (
          // Ringed in the colour of the word beside it: at this size the foil alone does not
          // tell two levels of one print apart.
          <span key={look.label} style={{ "--ring": look.accent } as CSSProperties}>
            <HoloCard
              frontUrl={item.url}
              backUrl={null}
              name={item.name}
              rarity={look.rarity}
              edition={look.edition}
              intensity="subtle"
              interactive={false}
            />
          </span>
        ))}
      </span>
      <span className="nf-news-words">
        <span className="nf-mark block text-mint">
          {item.copies > 1 ? `${item.copies} copies` : "New"}
        </span>{" "}
        <span className="line-clamp-2 font-bold leading-tight [overflow-wrap:anywhere] group-hover:text-primary">
          {item.name}
        </span>{" "}
        <span className="block text-label text-muted-foreground">
          <WhatChanged item={item} />
        </span>{" "}
        <span className="mt-0.5 inline-flex items-center gap-0.5 text-label font-semibold text-mint">
          {!manyLooks(item) ? "View card" : item.looks.length === 2 ? "View both" : "View them"}
          <ChevronRight aria-hidden className="h-4 w-4" />
        </span>
      </span>
    </>
  );
}

/**
 * What they have now that they did not have before, in the names of the finishes.
 *
 * From the plainest to the best and never in the order they came, and only what is known.
 */
function WhatChanged({ item: { copies, looks, known } }: { item: NewSinceItem }) {
  const names = looks.map(({ label, accent }, i) => (
    <Fragment key={label}>
      {i > 0 && (i === looks.length - 1 ? " and " : ", ")}
      <b className="font-semibold" style={{ color: accent }}>
        {label}
      </b>
    </Fragment>
  ));
  if (copies === 1) return <>{names}</>;
  if (known === "best") return <>Your best is {names}</>;
  if (known === "new")
    return (
      <>
        {looks.length > 1 ? "The new ones are" : "New one:"} {names}
      </>
    );
  if (looks.length > 1) return <>You now have {names}</>;
  return (
    <>
      {copies === 2 ? "Both" : "All"} {names}
    </>
  );
}
