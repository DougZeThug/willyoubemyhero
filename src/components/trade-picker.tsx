import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { CardSearch, worthSearching } from "@/components/card-search";
import { PickerTile } from "@/components/picker-tile";
import type { RosterCardLookup } from "@/components/trade-offer-card";
import type { KnownAs } from "@/hooks/use-known-as";
import type { ImageUrlSet } from "@/lib/media";
import type { Gain } from "@/lib/trade-gain";
import {
  MAX_PER_SIDE,
  blockedItems,
  blockedKey,
  stagedTitles,
  type Staged,
  type StagedTitle,
} from "@/lib/trade-staging";
import {
  BLOCKED_LABEL,
  tradeItemBareName,
  type BlockedSpare,
  type TradeItemView,
  type TradeSpares,
} from "@/lib/trades";
import { vaultSearch } from "@/lib/vault-search";
import { cn } from "@/lib/utils";

/** What one side's list is narrowed to. The builder keeps it, so the sheet reopens as it was. */
export type PickerLook = {
  query: string;
  /** Your side: cards held once as well. */
  last: boolean;
  /** Their side: only what your Vault doesn't have. */
  missing: boolean;
};
/** How many of a card there are now, and would be after this deal. */
export type PickerHeld = (item: TradeItemView) => { now: number; after: number } | null;
/** What a copy of theirs would be to the person choosing. */
export type PickerGain = (item: TradeItemView) => Gain | null;
export const FRESH_PICK: PickerLook = { query: "", last: false, missing: false };

const GRID =
  // Tracks sized off the card rather than a column count: 110px is the least one can be read at,
  // and three of them plus the drawer's padding need 386px, so at 320 and 375 three columns sat on
  // each other. auto-fill drops to two across on a narrow phone. The gap is what lets three fit at
  // 390. What is over goes to the pictures.
  "grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-x-2 gap-y-4";

const lacking = (item: TradeItemView) => item.viewerOwns === false;

const isLacking = (title: StagedTitle) => lacking(title.copies[0].item);

/** What of a side is showing, and the one thing it can be narrowed by. */
function narrowed(
  titles: readonly StagedTitle[],
  blocked: readonly BlockedSpare[],
  {
    mine,
    many,
    look,
    picked,
    goesBy,
  }: {
    mine: boolean;
    many: boolean;
    look: PickerLook;
    picked: ReadonlySet<string>;
    /** Null while nothing is asked for. */
    goesBy: ((item: TradeItemView) => boolean) | null;
  },
) {
  const found = goesBy ? titles.filter((t) => goesBy(t.copies[0].item)) : titles;
  if (!mine) {
    const missing = found.filter(isLacking);
    // With nothing missing the chip is gone, and a list still narrowed by it had no way out.
    const some = titles.some(isLacking);
    const hides = some && look.missing && missing.length === 0 && found.length > 0;
    return {
      shown: some && look.missing ? missing : found,
      stuck: [],
      chip: some && {
        label: "Missing from my Vault",
        on: look.missing,
        count: missing.length,
        next: { ...look, missing: !look.missing },
      },
      hides,
      nothing: !hides
        ? "None of these cards goes by that."
        : // Only where the server said so of each of them.
          found.every((t) => t.copies[0].item.viewerOwns === true)
          ? "You already own every match."
          : "This filter hides the matches.",
    };
  }
  const [spare, lasts] = [found.filter((t) => t.spare), found.filter((t) => !t.spare)];
  // A handful is all in view already, and with nothing to spare there is nothing to put first.
  const both = many && titles.some((t) => t.spare) && titles.some((t) => !t.spare);
  const on = !both || look.last;
  // "Where is my card?" is asked by name, and then the answer is here whatever else is hidden.
  const stuck = goesBy ? blocked.filter((b) => goesBy(b.item)) : on ? blocked : [];
  return {
    shown: [...spare, ...lasts.filter((t) => on || picked.has(t.copies[0].staged.key))],
    stuck,
    chip: both && {
      label: "Include last copies",
      on,
      count: lasts.length,
      next: { ...look, last: !on },
    },
    hides: false,
    nothing:
      lasts.length > 0
        ? "No spare goes by that."
        : stuck.length > 0
          ? "Nothing you can trade goes by that."
          : "None of these cards goes by that.",
  };
}

type TradePickerProps = {
  side: "give" | "want";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  spares: TradeSpares | undefined;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  staged: Staged[];
  /** Your side: said under each copy of a card once one of them is chosen. */
  heldOf?: PickerHeld;
  /** Their side: said under a card you have, before it is chosen and after. */
  gainOf?: PickerGain;
  /** What the choice so far comes to: a card that would be gone, or one that can't all go. */
  says: ReactNode;
  lookup: RosterCardLookup;
  knownAs: KnownAs;
  rosterRank: (eventParticipantId: string) => number;
  backUrl: ImageUrlSet | null;
  outOfSeason: boolean;
  onToggle: (staged: Staged) => void;
  look: PickerLook;
  onLook: (look: PickerLook) => void;
  /** How far down each view of this list was, by what it was narrowed to. */
  places: Map<string, number>;
};

/**
 * One side's cards, as a bottom sheet: the half of the screen a thumb reaches (§26).
 *
 * Yours opens on what is spare. An only copy can be traded too, but a hundred of them used to
 * stand between somebody and the four that cost nothing, so they are let in by asking.
 */
export function TradePicker(props: TradePickerProps) {
  const { spares, rosterRank, lookup, knownAs, look, onLook, places } = props;
  const mine = props.side === "give";
  // A card's copies next to each other, the card with the best of them first.
  const titles = useMemo(() => stagedTitles(spares, rosterRank), [spares, rosterRank]);
  const blocked = blockedItems(spares);
  const many = worthSearching(titles.length + blocked.length, look.query);
  const finds = vaultSearch(look.query);
  const view = narrowed(titles, blocked, {
    mine,
    many,
    look,
    picked: new Set(props.staged.map((s) => s.key)),
    goesBy:
      finds &&
      ((item) =>
        finds(
          tradeItemBareName(item, (id) => lookup(id).name),
          knownAs(item),
        )),
  });

  // Each view of the list keeps its own place: a search starts at the top of its answers, and
  // clearing it goes back to where the whole list was.
  const place = `${props.side}|${look.query.trim()}|${view.chip && view.chip.on}`;
  const ready = !props.loading && !props.failed;
  // Let go of for good, and not only while it has nothing to do: the next card they get that is
  // missing here would otherwise shut out all the others by itself.
  const spent = ready && !mine && look.missing && !titles.some(isLacking);
  useEffect(() => {
    if (spent) onLook({ ...look, missing: false });
  }, [spent, look, onLook]);
  // As a ref and not an effect: it runs when the view changes, and also when the sheet puts its
  // content on the page, which is a beat after itself.
  const arrive = useCallback(
    (list: HTMLDivElement | null) => {
      if (list && ready) list.scrollTop = places.get(place) ?? 0;
    },
    [place, places, ready],
  );

  const searchable = ready && many;
  // By the whole list and never by what it is narrowed to: found among cards held twice, an only
  // copy has to say so itself. One card alone has nothing to be said over.
  const allLast = !mine && titles.length > 1 && titles.every((title) => !title.spare);
  // Two cards of one name, by the whole list as well: which of them a search has found is no
  // plainer for the other one being gone.
  const nameOf = (item: TradeItemView) => tradeItemBareName(item, (id) => lookup(id).name);
  const names = titles.map((title) => nameOf(title.copies[0].item));
  const twice = new Set(names.filter((name, i) => names.indexOf(name) !== i));
  const twin = (item: TradeItemView) => twice.has(nameOf(item));

  return (
    <Drawer open={props.open} onOpenChange={props.onOpenChange}>
      {/* One height whatever is found, or the field would sink away under the thumb typing in it. */}
      <DrawerContent className={searchable ? "h-[85dvh]" : "max-h-[85dvh]"}>
        {/* With large letters what stands over and under the cards can need the whole sheet. The
            cards keep a part of it then, and all of it scrolls. */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <DrawerHeader className="pb-2">
            <DrawerTitle>{props.title}</DrawerTitle>
            {/* The cap where the choosing happens, not only on the tray behind. */}
            <DrawerDescription>
              {props.staged.length} / {MAX_PER_SIDE} chosen
            </DrawerDescription>
            {searchable && (
              <CardSearch
                query={look.query}
                onQuery={(query) => props.onLook({ ...look, query })}
                label={mine ? "Find one of your cards" : "Find one of their cards"}
                className="mt-2"
              />
            )}
            {ready && allLast && view.shown.length > 0 && (
              <p className="mt-2 flex items-baseline gap-1.5 text-sm font-semibold text-warn">
                <TriangleAlert aria-hidden className="h-3.5 w-3.5 shrink-0 translate-y-0.5" />
                Each of these is their only copy.
              </p>
            )}
          </DrawerHeader>

          <div
            ref={arrive}
            onScroll={(e) => places.set(place, e.currentTarget.scrollTop)}
            className={cn(
              // Past its end it hands a swipe on to the sheet, which can be scrolled itself and keeps
              // it from the page. Kept in here, the way back up to the search was lost.
              "flex-1 overflow-y-auto overscroll-y-auto px-5 pt-1 pb-6",
              // Never more than fits over "Done", and less than one card is high: no gap under a few.
              view.shown.length > 0 ? "min-h-[min(10rem,calc(85dvh-6rem))]" : "shrink-0 basis-auto",
            )}
          >
            {props.loading ? (
              <p className="text-meta text-muted-foreground">Counting spares…</p>
            ) : props.failed ? (
              <div role="status">
                <p className="text-meta text-warn">Couldn&apos;t count the spares.</p>
                <button
                  type="button"
                  onClick={props.onRetry}
                  className="nf-btn nf-btn-alt mt-2 w-full"
                >
                  Try again
                </button>
              </div>
            ) : (
              <PickerList
                {...props}
                view={view}
                empty={titles.length === 0}
                allLast={allLast}
                twin={twin}
              />
            )}
          </div>

          {/* Outside the scroller, so a long list cannot bury the way out of it.
            The grab handle and a drag down close this too, but neither is
            something a first-time reader knows is there. */}
          <div className="border-t border-line px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3">
            {/* Down here, where it takes its room off the end of the list: over the cards it would
              push them out from under the thumb that is choosing. */}
            <div role="status" className="text-sm font-semibold text-warn [&>*]:mb-3">
              {typeof props.says === "string" ? <p>{props.says}</p> : props.says}
            </div>
            <button
              type="button"
              onClick={() => props.onOpenChange(false)}
              className="nf-btn w-full"
            >
              Done
            </button>
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function PickerList({
  side,
  view: { shown, stuck, chip, hides, nothing },
  empty,
  allLast,
  twin,
  staged,
  heldOf,
  gainOf,
  lookup,
  backUrl,
  outOfSeason,
  onToggle,
  onLook,
}: TradePickerProps & {
  view: ReturnType<typeof narrowed>;
  empty: boolean;
  /** Said once over the list already. */
  allLast: boolean;
  twin: (item: TradeItemView) => boolean;
}) {
  const mine = side === "give";
  const narrower = useRef<HTMLButtonElement>(null);
  return (
    <>
      {chip && (
        <button
          ref={narrower}
          type="button"
          aria-pressed={chip.on}
          onClick={() => onLook(chip.next)}
          className="nf-chip mb-3"
        >
          {chip.label}
          <span className="tabular">{chip.count}</span>
        </button>
      )}
      {shown.length > 0 ? (
        <ul className={GRID}>
          {shown.flatMap(({ copies }) =>
            copies.map(({ staged: copy, item }) => (
              <li key={copy.key}>
                <PickerTile
                  item={copy.item}
                  lookup={lookup}
                  theirs={!mine}
                  twin={twin(copy.item)}
                  selected={staged.some((s) => s.key === copy.key)}
                  copies={mine ? copies.length : undefined}
                  held={
                    copies.some((c) => staged.some((s) => s.key === c.staged.key))
                      ? heldOf?.(item)
                      : null
                  }
                  gain={gainOf?.(item)}
                  lastSaid={allLast}
                  backUrl={backUrl}
                  onClick={() => onToggle(copy)}
                />
              </li>
            )),
          )}
        </ul>
      ) : (
        <p role="status" className="text-meta text-muted-foreground">
          {!empty
            ? nothing
            : outOfSeason
              ? "Trading opens with the next combine."
              : "No spares to trade."}
        </p>
      )}
      {hides && chip && (
        <button
          type="button"
          onClick={() => {
            // This button goes with its reason. The filter it lifts stays, so the focus goes there
            // and not into the search, which would bring the keyboard up over the answer.
            narrower.current?.focus();
            onLook(chip.next);
          }}
          className="nf-btn nf-btn-alt mt-3 w-full"
        >
          Show matches
        </button>
      )}
      {/* Only ever your own side: the server sends `blocked` empty for anybody else. */}
      {stuck.length > 0 && (
        <>
          <h4 className="nf-mark mt-6 text-muted-foreground">Can&apos;t be traded</h4>
          <ul className={cn(GRID, "mt-2")}>
            {stuck.map((b) => (
              <li key={blockedKey(b)}>
                <PickerTile
                  item={b.item}
                  lookup={lookup}
                  twin={twin(b.item)}
                  blockedLabel={BLOCKED_LABEL[b.reason]}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
