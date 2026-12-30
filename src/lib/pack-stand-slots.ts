import type { StandSlot } from "./stand-view";
import { rarityStyle, type rarityMap } from "@/lib/card-rarity";
import { toEdition } from "@/lib/card-edition";
import { MILL_BY_EDITION, secretSellValue } from "@/lib/dust";
import type { PackSlot } from "@/lib/pack";
import { copiesNow, copyNow, type HeldCopies } from "@/lib/pack-now";
import { copiesAfter, slotOutcome, type LocalBefore } from "@/lib/pack-outcome";
import { secretFoil } from "@/lib/secret-cards";

/** A slot sold from the summary: what it fetched, and the count it left behind. */
export type SoldSlot = { awarded: number; copies: number | null };

type Secrets = readonly { id: string; count: number }[];
type Vault = {
  /** A guest holds no copies the server could look for. What they hold is on the phone. */
  member: boolean;
  /** No combine is on. The server lists nobody's spares then, whatever they hold. */
  outOfSeason: boolean;
  /** The league day this pack was dealt on. */
  day: string | null;
  mySecrets: { data: Secrets | undefined; fetching: boolean; errored: boolean };
  mySpares: HeldCopies;
};

/** Where the copy of one slot is, how many of its card are held, and which of them would stay. */
function standing(
  slot: PackSlot,
  sold: boolean,
  { member, outOfSeason, day, mySecrets, mySpares }: Vault,
): Pick<StandSlot, "now" | "held" | "others" | "all"> {
  // Sold from this screen, it has gone before the vault hears of it.
  if (sold) return { now: "gone", held: null, others: null };
  if (member && !outOfSeason) {
    const mine = copiesNow(slot, day, mySpares);
    return {
      now: copyNow(slot, day, mySpares),
      // Not a number while it is being asked for again: that one may be from before the deal.
      held: mySpares.fetching ? null : (mine?.count ?? null),
      others: mine?.others ?? null,
      all: mine?.all ?? null,
    };
  }
  // A guest's player cards are on this phone and nowhere else, so the count at the deal is the
  // count. A member's may have been traded on since. Secrets are the server's to count for both.
  if (slot.kind === "roster") return { now: null, others: null, ...(member && { held: null }) };
  const { data, fetching, errored } = mySecrets;
  const held = fetching || errored || !data ? null : countOf(data, slot.id);
  return { now: null, held, others: null };
}

const countOf = (secrets: Secrets | undefined, id: string) =>
  secrets?.find((c) => c.id === id)?.count ?? 0;

/**
 * Every slot, resolved for the stand and the summary.
 *
 * This is the one place the pack's numbers are decided: the tier from the
 * bundle, the finish from the deal, the outcome from what was held before,
 * the count for the ribbon, and what a spare is worth — the last two gated
 * exactly as they always were: duplicates only, members only, silent while
 * the commissioner has dust switched off (`pricing`). Whether that very copy can
 * still be sold is `now`, and is asked of the vault and never of the deal.
 */
export function buildStandSlots(
  input: Vault & {
    slots: PackSlot[] | null;
    participants: NonNullable<StandSlot["ep"]>[];
    rarities: ReturnType<typeof rarityMap>;
    localBefore: Record<string, LocalBefore>;
    sold: Record<number, SoldSlot>;
    pricing: boolean;
  },
): StandSlot[] {
  const { slots, participants, rarities, localBefore, mySecrets, sold, pricing } = input;
  return (slots ?? []).map((slot, i) => {
    const vault = standing(slot, i in sold, input);
    const place = `pack:${input.day ?? ""}:${i + 1}`;
    if (slot.kind === "secret") {
      const outcome = slotOutcome(slot);
      // The ribbon's count is about THIS pull, so it never falls below two for a
      // duplicate — "by definition never your first" — however the vault has
      // moved since. The stand reads one as NEW, which a sale or a trade later
      // the same day must not turn a duplicate into. What the vault holds NOW is
      // `held` below, and it is that, not this, the dialog and the receipt quote.
      // Sold from this screen: the count as it stood the moment the sale
      // landed. Not "the server's count minus one" — the sale invalidates
      // getMySecrets, so the refetch already has the copy gone and the
      // subtraction would count it twice.
      const mine = countOf(mySecrets.data, slot.id);
      const copies = sold[i] ? sold[i].copies : !slot.duplicate ? 1 : Math.max(2, mine);
      return {
        slot,
        place,
        rarity: secretFoil(slot.card.foil, slot.card.borderFx, slot.card.tier),
        edition: null,
        outcome,
        copies,
        ...vault,
        sellValue:
          pricing && slot.duplicate && !(i in sold) ? secretSellValue(slot.card.tier) : null,
        ep: null,
      };
    }
    const local = localBefore[slot.id];
    const outcome = slotOutcome(slot, local);
    // The ribbon's count is the collection as it stood at the deal, and is about
    // this pull. What the vault holds NOW is `held`, and it is that the dialog
    // quotes: a trade since the deal (the other phone accepting an offer) moves it.
    // Sold from this screen, the receipt is the count the sale itself read.
    const copies = sold[i] ? sold[i].copies : copiesAfter(slot, local);
    // `MILL_BY_EDITION` rather than `millValue`, and that is safe rather than
    // optimistic: the finish is the one Postgres minted. A finish it did not
    // decide is null, and null prices nothing — no number is better than a
    // number that moves.
    const sellValue =
      pricing && !(i in sold) && (copies ?? 1) > 1 && slot.edition != null
        ? MILL_BY_EDITION[toEdition(slot.edition)]
        : null;
    return {
      slot,
      place,
      rarity: rarities.get(slot.id) ?? rarityStyle("base"),
      edition: slot.edition,
      outcome,
      copies,
      ...vault,
      sellValue,
      ep: participants.find((p) => p.id === slot.id) ?? null,
    };
  });
}
