// Where the copies a pack dealt are today.
//
// A receipt is a record of what was dealt, and stays one. What somebody can do with a card is a
// question about the very copy that was dealt, and only the server's list of what they hold
// answers it: neither a count nor another copy at the same level says that this one is still here.
import { editionRank, editionStyle, toEdition, type Edition } from "./card-edition";
import { millValue, secretSellValue } from "./dust";
import type { PackSlot } from "./pack";
import { secretTierRank, secretTierStyle, toSecretTier, type SecretTier } from "./secret-rarity";
import type { TradeIntent } from "./trade-intent";
import type { CommittedTo, TradeSpares } from "./trades";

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

/**
 * One very copy, for the Trading Post: the one the slot dealt, or another of the card where somebody
 * chose that by its own id.
 */
export const tradeOf = (
  slot: PackSlot,
  owned: TradeSpares["ownedRoster"],
  day: string | null,
  chosen?: string,
): TradeIntent =>
  slot.kind === "secret"
    ? { side: "give", kind: "secret", secretCardId: slot.id, name: slot.card.name, copyId: chosen ?? slot.pullId } // prettier-ignore
    : { side: "give", kind: "roster", eventParticipantId: slot.id, copyId: chosen ?? dealtCopy(owned, slot, day)?.copyId }; // prettier-ignore

/** A copy by its finish, and what it is promised to: enough to say what somebody would keep. */
export type CopyAs = { finish: string; committed?: CommittedTo };

/** The same with the finish by its id, which is what the server can hold a promise against. */
export type KeptCopy = CopyAs & { grade: Edition | SecretTier };

/** One copy they hold, with all it takes to let that one go and no other. */
export type HeldCopy = KeptCopy & {
  /** Its own: a secret's `pullId`, a player card's `copyId`. */
  id: string;
  /** What the house pays for it. */
  value: number;
  /** The one the slot dealt. */
  dealt: boolean;
  now: CopyNow;
};

const secretAs = (tier: string | null | undefined) => {
  const grade = toSecretTier(tier);
  return { grade, finish: secretTierStyle(grade).label };
};
const playerAs = (edition: string | null | undefined) => {
  const grade = toEdition(edition);
  return { grade, finish: editionStyle(grade).label };
};

/** "Common", "Gold": the finish a slot was dealt with, and its id. */
export const dealtAs = (slot: PackSlot) =>
  slot.kind === "secret" ? secretAs(slot.card.tier) : playerAs(slot.edition);

/** The copy one slot dealt, with whether it still is what was dealt, and every other of the card. */
function find(slot: PackSlot, day: string | null, data: NonNullable<HeldCopies["data"]>) {
  if (slot.kind === "secret") {
    const pull = data.secrets.find((s) => s.pullId === slot.pullId);
    const others = data.secrets.filter((s) => s.cardId === slot.id && s !== pull);
    return {
      dealt: pull && { ...pull, same: pull.tier === toSecretTier(slot.card.tier) },
      others: others.map(({ tier, committed }) => ({ ...secretAs(tier), committed })),
      // The list says of every pull whether it is the last one. Not the last, and no other to be
      // found, is an answer with a card's id missing: nobody can say then what would be left.
      known: !pull || pull.lastCopy || others.length > 0,
    };
  }
  const copy = dealtCopy(data.ownedRoster, slot, day);
  const others = data.ownedRoster.filter((c) => c.eventParticipantId === slot.id && c !== copy);
  const same = copy?.edition === toEdition(slot.edition) && copy.assertedBy === "server";
  return {
    dealt: copy && { ...copy, same },
    others: others.map(({ edition, committed }) => ({ ...playerAs(edition), committed })),
    known: true,
  };
}

/** Every copy of the card in one slot, the plainest first. */
function copiesOf(
  slot: PackSlot,
  day: string | null,
  { data, fetching }: Pick<HeldCopies, "fetching"> & { data: NonNullable<HeldCopies["data"]> },
): HeldCopy[] {
  const free = fetching ? "confirming" : "held";
  if (slot.kind === "secret") {
    return data.secrets
      .filter((s) => s.cardId === slot.id)
      .sort((a, b) => secretTierRank(b.tier) - secretTierRank(a.tier))
      .map(({ pullId, tier, committed }) => ({
        id: pullId,
        ...secretAs(tier),
        committed,
        value: secretSellValue(tier),
        dealt: pullId === slot.pullId,
        now: committed ?? free,
      }));
  }
  const dealt = dealtCopy(data.ownedRoster, slot, day);
  return data.ownedRoster
    .filter((c) => c.eventParticipantId === slot.id)
    .sort((a, b) => editionRank(toEdition(b.edition)) - editionRank(toEdition(a.edition)))
    .map((c, _, all) => ({
      id: c.copyId,
      ...playerAs(c.edition),
      committed: c.committed,
      value: millValue(toEdition(c.edition), c.assertedBy),
      dealt: c === dealt,
      now: c.committed ?? (all.length === 1 ? "last" : free),
    }));
}

/**
 * What is theirs of the card in one slot, or null while nobody can say.
 *
 * Out of the very answer that says whether the dealt copy can go. The two used to come from two
 * reads, and with one of them slow or lost a sale was on offer that could not say what it cost.
 */
export function copiesNow(
  slot: PackSlot,
  day: string | null,
  held: HeldCopies,
): { count: number; others: KeptCopy[]; all: HeldCopy[] } | null {
  const { data, errored } = held;
  if (errored || !data) return null;
  const { dealt, others, known } = find(slot, day, data);
  if (!known) return null;
  return {
    count: others.length + (dealt ? 1 : 0),
    others,
    all: copiesOf(slot, day, { ...held, data }),
  };
}

/**
 * Where the copy in one slot is, or null for a slot that names no copy: a guest's, one carried
 * over from a guest, or one an older build stored.
 */
export function copyNow(slot: PackSlot, day: string | null, held: HeldCopies): CopyNow | null {
  if (slot.kind === "secret" ? !slot.pullId : slot.edition == null) return null;
  if (held.errored) return "unread";
  if (!held.data) return "checking";
  const { dealt, others } = find(slot, day, held.data);
  // An answer on its way may be the first one that knows of this pack.
  if (!dealt) return held.fetching ? "checking" : "gone";
  if (dealt.committed) return dealt.committed;
  if (!dealt.same) return "changed";
  // Any copy of a secret can go, the last one too.
  if (slot.kind === "roster" && others.length === 0) return "last";
  return held.fetching ? "confirming" : "held";
}
