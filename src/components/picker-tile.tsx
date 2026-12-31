import { Check } from "lucide-react";
import { SetChip } from "@/components/set-chip";
import { TileFace, type RosterCardLookup } from "@/components/trade-offer-card";
import { useSetName } from "@/hooks/use-secret-collections";
import { editionLabel, editionStyle, toEdition } from "@/lib/card-edition";
import type { ImageUrlSet } from "@/lib/media";
import { SECRET_TIER_ORDER, secretTierLevel, secretTierStyle } from "@/lib/secret-rarity";
import type { Gain } from "@/lib/trade-gain";
import { tradeItemBareName, type TradeItemView } from "@/lib/trades";
import { cn } from "@/lib/utils";

type PickerTileProps = {
  item: TradeItemView;
  lookup: RosterCardLookup;
  /** One of theirs, that would come to the person choosing. */
  theirs?: boolean;
  /** Another card in this list goes by the same name, and the set is what tells them apart. */
  twin?: boolean;
  onClick?: () => void;
  selected?: boolean;
  /** Rendered dimmed with this caption instead of as a control. */
  blockedLabel?: string;
  /** How many copies of it the person choosing has. */
  copies?: number;
  /** The same, once some of them are chosen: what there is now, and what would be left. */
  held?: { now: number; after: number } | null;
  /** How it does against the best one the person choosing has. */
  gain?: Gain | null;
  /** The list has said over all of it that every card there is an only copy. */
  lastSaid?: boolean;
  /** The event's universal back, for a card of theirs that has never been pulled here. */
  backUrl?: ImageUrlSet | string | null;
};

/** "Mythic", in its colour. Null for a standard finish: most copies are one, so it tells nothing. */
function levelOf(item: TradeItemView) {
  if (item.kind === "secret") return secretTierStyle(item.tier);
  const label = editionLabel(item.edition);
  return label ? { label, accent: editionStyle(toEdition(item.edition)).accent } : null;
}

/** What could be lost, in the one line there is for it: choosing a copy moves nothing. */
function stakeOf({ item, theirs, copies = 1, held }: PickerTileProps) {
  if (copies > 1) return held ? `${held.now} → ${held.after} held` : `${copies} copies`;
  // Any secret can be traded, single or not, so this is all that stands between somebody and
  // giving away their only Mythic.
  if (item.kind !== "secret" || !item.lastCopy) return null;
  return theirs ? "Their last copy" : "Last copy";
}

/** All of it, for whoever hears the list: a name read out can't be glanced at. */
function spokenOf(props: PickerTileProps, name: string, set: string | null) {
  const { item, gain } = props;
  const level = levelOf(item);
  return [
    name,
    set,
    level?.label,
    item.kind === "secret" && `Level ${secretTierLevel(item.tier)} of ${SECRET_TIER_ORDER.length}`,
    hiddenIn(props) && "Not yours yet",
    gain?.best && "New best",
    gain && `You own ${gain.owned}`,
    stakeOf(props),
  ]
    .filter(Boolean)
    .join(", ");
}

const hiddenIn = ({ item, theirs }: PickerTileProps) => !!theirs && item.viewerOwns === false;

/** What stands under the picture: a name, a level, and what is at stake. */
function Words(props: PickerTileProps & { name: string }) {
  const { item, gain, copies = 1, held } = props;
  const level = levelOf(item);
  const stake = stakeOf(props);
  return (
    <div className="mt-2 text-center">
      <div className="line-clamp-3 text-[0.875rem] font-bold leading-tight [overflow-wrap:anywhere]">
        {props.name}
      </div>
      {props.twin && !hiddenIn(props) && item.kind === "secret" && (
        <SetChip line collection={item.collection} className="[overflow-wrap:anywhere]" />
      )}
      {level && (
        <div className="mt-0.5 text-badge font-semibold" style={{ color: level.accent }}>
          {gain?.best && <span className="text-muted-foreground">{gain.owned} → </span>}
          {level.label}
        </div>
      )}
      {stake && (
        <div
          // Said once for the whole list, its line is kept: choosing the card brings it back.
          style={props.lastSaid && !props.selected ? { opacity: 0 } : undefined}
          className={cn(
            "text-meta",
            copies === 1 || held?.after === 0 ? "font-bold text-warn" : "text-muted-foreground",
          )}
        >
          {stake}
        </div>
      )}
    </div>
  );
}

/**
 * One copy in a list somebody chooses from: its picture, and under it only what decides whether
 * to look closer.
 *
 * It carried everything the last look before sending has, and over a hundred cards that was columns
 * of small print with pictures in between. The set, the pips and the whole sum are on the table,
 * one tap from here.
 */
export function PickerTile(props: PickerTileProps) {
  const { item, lookup, selected, blockedLabel } = props;
  const setName = useSetName();
  const hidden = hiddenIn(props);
  const name = tradeItemBareName(item, (id) => lookup(id).name);
  const body = (
    <>
      <div className="relative">
        <TileFace item={item} lookup={lookup} concealed={hidden} backUrl={props.backUrl} />
        {/* Says why the art is hidden, so a face-down card reads as a rule rather than as missing
            artwork. On the back itself, where it takes no room from the pictures. */}
        {hidden && <span className="nf-unseen">Not yours yet</span>}
      </div>
      <Words {...props} name={name} />
    </>
  );

  // Untradeable, and saying so where the card is: a card that simply vanishes
  // from the picker reads as data loss, which is what people actually report.
  if (blockedLabel) {
    return (
      <div className="opacity-40 grayscale" aria-disabled="true">
        {body}
        <div className="mt-0.5 text-center text-meta font-semibold text-muted-foreground">
          {blockedLabel}
        </div>
      </div>
    );
  }
  // Which shelf of yours has something missing is the one thing a hidden card must not tell.
  const set = item.kind === "secret" && !hidden ? setName(item.collection) : null;
  return (
    <button
      type="button"
      onClick={props.onClick}
      aria-pressed={selected}
      aria-label={spokenOf(props, name, set)}
      className={cn(
        "nf-pickable relative w-full rounded-[10px] p-1 text-left transition-[background-color,box-shadow] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]",
        selected && "bg-mint/10 ring-2 ring-mint",
      )}
    >
      {body}
      {selected && (
        <span aria-hidden className="nf-picked">
          <Check className="h-4 w-4" strokeWidth={3} />
        </span>
      )}
    </button>
  );
}
