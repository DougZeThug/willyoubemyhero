import { useCallback, useMemo } from "react";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { CardSearch } from "@/components/card-search";
import { TradeItemTile, type RosterCardLookup } from "@/components/trade-offer-card";
import type { KnownAs } from "@/hooks/use-known-as";
import type { ImageUrlSet } from "@/lib/media";
import { titlesOf, type SpareTitle } from "@/lib/spare-titles";
import {
  MAX_PER_SIDE,
  blockedItems,
  blockedKey,
  pickerItems,
  type Staged,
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
export const FRESH_PICK: PickerLook = { query: "", last: false, missing: false };

/** Fewer cards than this are read faster than a field is typed in or a list is narrowed. */
const WORTH_SEARCHING = 7;

const GRID =
  // Tracks sized off the tile rather than a column count: a `lg` tile is a fixed 110px, and three
  // of them plus the drawer's padding need 386px, so at 320 and 375 three columns sat on each
  // other. auto-fill drops to two across on a narrow phone. The gap is what lets three fit at 390.
  "grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] justify-items-center gap-x-2 gap-y-4";

/** A copy with the id of its print, where this person may know it. */
const whole = ({ item, cardId }: Staged): TradeItemView =>
  item.kind === "secret" ? { ...item, cardId } : item;

const lacking = (item: TradeItemView) => item.viewerOwns === false;

type Title = SpareTitle<{ staged: Staged; item: TradeItemView }>;
const isLacking = (title: Title) => lacking(title.copies[0].item);

/** What of a side is showing, and the one thing it can be narrowed by. */
function narrowed(
  titles: readonly Title[],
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
    return {
      shown: look.missing ? missing : found,
      stuck: [],
      chip: titles.some(isLacking) && {
        label: "Missing from my Vault",
        on: look.missing,
        count: missing.length,
        next: { ...look, missing: !look.missing },
      },
      nothing: "None of these cards goes by that.",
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
  const { spares, rosterRank, lookup, knownAs, look, places } = props;
  const mine = props.side === "give";
  // A card's copies next to each other, the card with the best of them first.
  const titles = useMemo(
    () => titlesOf(pickerItems(spares, rosterRank).map((s) => ({ staged: s, item: whole(s) }))),
    [spares, rosterRank],
  );
  const blocked = blockedItems(spares);
  const many = titles.length + blocked.length >= WORTH_SEARCHING;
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
  // As a ref and not an effect: it runs when the view changes, and also when the sheet puts its
  // content on the page, which is a beat after itself.
  const arrive = useCallback(
    (list: HTMLDivElement | null) => {
      if (list && ready) list.scrollTop = places.get(place) ?? 0;
    },
    [place, places, ready],
  );

  const searchable = ready && many;

  return (
    <Drawer open={props.open} onOpenChange={props.onOpenChange}>
      {/* One height whatever is found, or the field would sink away under the thumb typing in it. */}
      <DrawerContent className={searchable ? "h-[85dvh]" : "max-h-[85dvh]"}>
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
        </DrawerHeader>

        <div
          ref={arrive}
          onScroll={(e) => places.set(place, e.currentTarget.scrollTop)}
          className="min-h-0 flex-1 overflow-y-auto px-5 pt-1 pb-6"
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
            <PickerList {...props} view={view} empty={titles.length === 0} />
          )}
        </div>

        {/* Outside the scroller, so a long list cannot bury the way out of it.
            The grab handle and a drag down close this too, but neither is
            something a first-time reader knows is there. */}
        <div className="border-t border-line px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3">
          <button type="button" onClick={() => props.onOpenChange(false)} className="nf-btn w-full">
            Done
          </button>
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function PickerList({
  side,
  view: { shown, stuck, chip, nothing },
  empty,
  staged,
  lookup,
  backUrl,
  outOfSeason,
  onToggle,
  onLook,
}: TradePickerProps & { view: ReturnType<typeof narrowed>; empty: boolean }) {
  const mine = side === "give";
  return (
    <>
      {chip && (
        <button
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
            copies.map(({ staged: copy }) => (
              <li key={copy.key}>
                <TradeItemTile
                  item={copy.item}
                  lookup={lookup}
                  size="lg"
                  selected={staged.some((s) => s.key === copy.key)}
                  copies={mine ? copies.length : undefined}
                  concealed={!mine && lacking(copy.item)}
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
      {/* Only ever your own side: the server sends `blocked` empty for anybody else. */}
      {stuck.length > 0 && (
        <>
          <h4 className="nf-mark mt-6 text-muted-foreground">Can&apos;t be traded</h4>
          <ul className={cn(GRID, "mt-2")}>
            {stuck.map((b) => (
              <li key={blockedKey(b)}>
                <TradeItemTile
                  item={b.item}
                  lookup={lookup}
                  size="lg"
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
