// Where the copies a pack dealt are today.
//
// A receipt is a record of what was dealt, and stays one. What somebody can do with a card is a
// question about the very copy that was dealt, and only the server's list of what they hold
// answers it: neither a count nor another copy at the same level says that this one is still here.
import { toEdition } from "./card-edition";
import type { PackSlot } from "./pack";
import { toSecretTier } from "./secret-rarity";
import type { TradeSpares } from "./trades";

export type CopyNow =
  /** Theirs, spoken for by nobody, and as it was dealt. */
  | "held"
  /** It was, by an answer that is being asked for again. */
  | "confirming"
  /** Nobody has answered yet. */
  | "checking"
  /** Nobody could say. */
  | "unread"
  | "gone"
  | "offer"
  | "market"
  /** Another finish than the one on the receipt. */
  | "changed"
  /** The only copy left of a player card, which always stays behind. */
  | "last";

/** Beside a line of the receipt, in place of a price. */
export const NOW_SAYS: Record<Exclude<CopyNow, "held" | "confirming">, string> = {
  checking: "Checking…",
  unread: "Can’t check right now",
  gone: "No longer in your Vault",
  offer: "In a pending offer",
  market: "Up for sale",
  changed: "Its finish has changed",
  last: "Your last copy",
};

/** The member's own spares, reduced to what this depends on. */
export type HeldCopies = {
  data: Pick<TradeSpares, "secrets" | "ownedRoster"> | undefined;
  fetching: boolean;
  errored: boolean;
};

/** The roster copy a pack minted on its day. One a card and a day, so this is never another. */
export const dealtCopy = (
  owned: TradeSpares["ownedRoster"],
  slot: { id: string },
  day: string | null,
) => owned.find((c) => c.eventParticipantId === slot.id && c.pulledOn === day);

/** The same for either kind of slot, with whether it still is what was dealt. */
function find(slot: PackSlot, day: string | null, data: NonNullable<HeldCopies["data"]>) {
  if (slot.kind === "secret") {
    const pull = data.secrets.find((s) => s.pullId === slot.pullId);
    // Any copy of a secret can go, the last one too.
    return pull && { ...pull, same: pull.tier === toSecretTier(slot.card.tier), last: false };
  }
  const copy = dealtCopy(data.ownedRoster, slot, day);
  if (!copy) return undefined;
  const held = data.ownedRoster.filter((c) => c.eventParticipantId === slot.id).length;
  const same = copy.edition === toEdition(slot.edition) && copy.assertedBy === "server";
  return { committed: copy.committed, same, last: held < 2 };
}

/**
 * Where the copy in one slot is, or null for a slot that names no copy: a guest's, one carried
 * over from a guest, or one an older build stored.
 */
export function copyNow(slot: PackSlot, day: string | null, held: HeldCopies): CopyNow | null {
  if (slot.kind === "secret" ? !slot.pullId : slot.edition == null) return null;
  if (held.errored) return "unread";
  if (!held.data) return "checking";
  const copy = find(slot, day, held.data);
  // An answer on its way may be the first one that knows of this pack.
  if (!copy) return held.fetching ? "checking" : "gone";
  if (copy.committed) return copy.committed;
  if (!copy.same) return "changed";
  if (copy.last) return "last";
  return held.fetching ? "confirming" : "held";
}
