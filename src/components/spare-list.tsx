import { useMemo, type ComponentProps, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { CardSearch, useBackAt, worthSearching } from "@/components/card-search";
import { LevelPips } from "@/components/level-pips";
import { CardThumb } from "@/components/quote-panel";
import type { KnownAs } from "@/hooks/use-known-as";
import { useSetOf } from "@/hooks/use-secret-collections";
import { editionStyle, toEdition } from "@/lib/card-edition";
import type { ImageUrlSet } from "@/lib/media";
import { secretTierStyle } from "@/lib/secret-rarity";
import { finishName, keptFinishes, sparesIn, titlesOf, type SpareTitle } from "@/lib/spare-titles";
import type { CommittedTo, TradeItemView } from "@/lib/trades";
import { plural } from "@/lib/format";
import { vaultSearch } from "@/lib/vault-search";
import { cn } from "@/lib/utils";

/** One copy that can be picked, and what happens to be said beside it. */
export type SpareCopy = {
  key: string;
  item: TradeItemView;
  /** "+75": what picking this one moves. */
  moves?: ReactNode;
  /** A word about this copy alone. */
  note?: ReactNode;
  /** Why it can't be picked right now. It is still theirs, so it is still in the list. */
  taken?: string;
  /** What it is promised to, for the line of another copy that says this one stays. */
  committed?: CommittedTo;
  /** How many of this card can still go from here, where that is fewer than are free. */
  room?: number;
};

/** Where somebody is in such a list. Kept by whoever opens it, so Back finds it as it was. */
export type SpareLook = {
  query: string;
  /** Whether cards held once are in it too. */
  last: boolean;
  /** The card whose copies are showing. */
  open: string | null;
  /** The card last picked from. */
  at: string | null;
};
export const FRESH_LOOK: SpareLook = { query: "", last: false, open: null, at: null };

export type SpareListProps<Copy extends SpareCopy> = {
  /** In the order they should be read. */
  copies: readonly Copy[];
  faceOf: (item: TradeItemView) => { name: string; url: ImageUrlSet | string | null };
  knownAs: KnownAs;
  look: SpareLook;
  onLook: (look: SpareLook) => void;
  onPick: (copy: Copy) => void;
  /** What letting go of the only copy means here, or nothing where the list is of every card. */
  once?: string;
  /** Whether to say which finish stays behind. */
  keeps?: boolean;
  movesClass?: string;
  /** What a card held more than once could move, beside its line. */
  titleMoves?: (copies: readonly Copy[]) => ReactNode;
};

/**
 * Cards to let one copy go of: a line for each card, and its copies behind the line.
 *
 * What is really spare comes first. A card held once is asked for on its own, because it is the
 * one that leaves the Vault: a hundred of those used to stand in front of four that could go.
 * With `once` off the list makes no such difference, for a counter that takes nothing away.
 */
export function SpareList<Copy extends SpareCopy>({
  copies,
  faceOf,
  knownAs,
  look,
  onLook,
  onPick,
  once,
  keeps = true,
  movesClass = "text-mint",
  titleMoves,
}: SpareListProps<Copy>) {
  const setOf = useSetOf();
  const list = useBackAt(look.at);
  const all = useMemo(() => titlesOf(copies), [copies]);
  const finds = vaultSearch(look.query);
  const found = finds
    ? all.filter(({ copies: [{ item }] }) => finds(faceOf(item).name, knownAs(item)))
    : all;
  const spare = once ? found.filter((t) => t.spare) : found;
  const last = once ? found.filter((t) => !t.spare) : [];
  const spares = sparesIn(all);
  const inAll = all.filter((t) => t.toSpare > 0).length;

  const row = (title: SpareTitle<Copy>) => {
    const [first] = title.copies;
    const { item } = first;
    const face = faceOf(item);
    const set = setOf(item);
    const single = title.copies.length === 1;
    const open = !single && look.open === title.key;
    const free = title.copies.filter((copy) => !copy.taken);
    const moves = single ? first.moves : titleMoves?.(free);
    const pick = (copy: Copy) => {
      onLook({ ...look, at: title.key });
      onPick(copy);
    };
    return (
      <li key={title.key} data-spare={title.spare || undefined}>
        <PickLine
          taken={single && !!first.taken}
          // At twice the text size the numbers go under the name instead of squeezing it.
          className={cn("nf-line flex-wrap gap-y-1", open && "border-transparent")}
          data-row={title.key}
          aria-expanded={single ? undefined : open}
          onClick={() =>
            single ? pick(first) : onLook({ ...look, open: open ? null : title.key })
          }
        >
          <CardThumb {...face} />
          <span className="min-w-0 flex-[1_1_6rem]">
            <span className="block font-bold leading-tight [overflow-wrap:anywhere]">
              {face.name}
            </span>
            {set && (
              <span className="block text-meta text-muted-foreground [overflow-wrap:anywhere]">
                {set}
              </span>
            )}
            {single ? (
              <CopyLine copy={first} />
            ) : (
              <span className="block text-meta text-muted-foreground">
                {title.copies.length} copies
                {once && `, ${title.toSpare || "none"} to spare`}
              </span>
            )}
          </span>
          {moves && free.length > 0 && <span className={cn("nf-moves", movesClass)}>{moves}</span>}
          {single ? (
            !first.taken && (
              <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
            )
          ) : (
            <ChevronDown
              aria-hidden
              className={cn(
                "h-5 w-5 shrink-0 text-mint transition-transform motion-reduce:transition-none",
                open && "rotate-180",
              )}
            />
          )}
        </PickLine>
        {open && (
          <ul aria-label={`Your copies of ${face.name}`} className="mb-2 ml-[58px]">
            {title.copies.map((copy) => (
              <li key={copy.key}>
                <PickLine
                  taken={!!copy.taken}
                  className="nf-line min-h-[52px] flex-wrap gap-y-1"
                  onClick={() => pick(copy)}
                >
                  <span className="min-w-0 flex-[1_1_6rem]">
                    <CopyLine copy={copy} place={placeAmongAlike(title.copies, copy)} />
                    {keeps && !copy.taken && (
                      <span className="block text-meta text-muted-foreground">
                        You keep {keptFinishes(title.copies, copy)}
                      </span>
                    )}
                  </span>
                  {!copy.taken && (
                    <>
                      {copy.moves && (
                        <span className={cn("nf-moves", movesClass)}>{copy.moves}</span>
                      )}
                      <ChevronRight
                        aria-hidden
                        className="h-4 w-4 shrink-0 text-muted-foreground"
                      />
                    </>
                  )}
                </PickLine>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <div ref={list}>
      {worthSearching(all.length, look.query) && (
        <CardSearch
          query={look.query}
          onQuery={(query) => onLook({ ...look, query, at: null })}
          className="sticky top-0 z-10 -mx-1 bg-card px-1 pt-1 pb-2"
        />
      )}
      {once && !finds && (
        <p className="text-meta text-muted-foreground">
          {spares > 0
            ? `${spares} spare ${spares === 1 ? "copy" : "copies"}, of ${plural(inAll, "card")}.`
            : all.some((t) => t.spare)
              ? "No spare copies free right now."
              : "No spare copies yet."}
        </p>
      )}
      {spare.length > 0 && <ul>{spare.map(row)}</ul>}
      {finds && spare.length === 0 && (
        <p role="status" className="py-3 text-meta text-muted-foreground">
          {last.length > 0 ? "No spare goes by that." : "None of these cards goes by that."}
        </p>
      )}
      {once && last.length > 0 && (
        <section aria-label="Last copies" className="mt-4">
          <button
            type="button"
            aria-pressed={look.last}
            className="nf-chip"
            onClick={() => onLook({ ...look, last: !look.last })}
          >
            Include last copies
            <span className="tabular">{last.length}</span>
          </button>
          <p className="mt-2 text-meta text-muted-foreground">{once}</p>
          {look.last && <ul>{last.map(row)}</ul>}
        </section>
      )}
    </div>
  );
}

/**
 * A line of the list: a button, or nothing to press where the copy on it can't go. That one can
 * still be given the focus, for a copy that went while somebody was asking for it (useBackAt).
 */
function PickLine({
  taken,
  onClick,
  ...line
}: ComponentProps<"button"> & { taken: boolean; "data-row"?: string }) {
  if (!taken) return <button type="button" onClick={onClick} {...line} />;
  const { className, children, "data-row": row } = line;
  return (
    <div tabIndex={-1} className={className} data-row={row} data-taken="">
      {children}
    </div>
  );
}

/** "copy 2", for the second of two that are alike: both are there, and they are not one. */
function placeAmongAlike(copies: readonly SpareCopy[], copy: SpareCopy): number | null {
  const alike = copies.filter((c) => finishName(c.item) === finishName(copy.item));
  return alike.length > 1 ? alike.indexOf(copy) + 1 : null;
}

/** A secret's level or a player card's finish. */
function CopyLine({
  copy: { item, note, taken },
  place,
}: {
  copy: SpareCopy;
  place?: number | null;
}) {
  const accent =
    item.kind === "roster"
      ? editionStyle(toEdition(item.edition)).accent
      : secretTierStyle(item.tier).accent;
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-meta text-muted-foreground">
      {/* Only a secret has a level; a finish has no pips. */}
      {item.kind === "secret" && <LevelPips tier={item.tier} />}
      <span className="font-semibold" style={{ color: accent }}>
        {finishName(item)}
      </span>
      {place && <span>copy {place}</span>}
      {note}
      {item.kind === "secret" && item.lastCopy && (
        <span className="font-bold text-warn">Last copy</span>
      )}
      {taken && <span className="font-semibold text-foreground">{taken}</span>}
    </span>
  );
}
