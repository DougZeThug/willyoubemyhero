// What a pulled card is, and what it was to whoever pulled it. The stand says it under the card
// as it lands and the recap prints it on the receipt, and the two have to say the same.
import { cardBadge, type Edition } from "@/lib/card-edition";
import type { Rarity } from "@/lib/card-rarity";
import { upgradeLabel, type PackOutcome } from "@/lib/pack-outcome";
import type { SecretCardView } from "@/lib/secret-cards";
import { secretTierLabel, secretTierStyle } from "@/lib/secret-rarity";
import type { StandSlot } from "@/lib/stand-view";

/** What a card is, in one phrase and its own colour: a finish, a tier, or a secret's level. */
export function pullDetail(args: {
  secret: SecretCardView | null;
  rarity: Rarity;
  edition: Edition | null;
}): { text: string; colour: string } {
  const { secret, rarity, edition } = args;
  if (secret) {
    return { text: secretTierLabel(secret.tier), colour: secretTierStyle(secret.tier).accent };
  }
  const badge = cardBadge({ label: rarity.label, reason: "", accent: rarity.accent }, edition);
  return { text: badge.headline, colour: badge.color };
}

/** What this pull was to its owner. Null when nobody can say yet. */
export function pullNews(args: {
  outcome: PackOutcome;
  /** Copies held once this one landed. */
  copies: number | null;
  climbed: { label: string } | null;
}): { kind: PackOutcome; text: string } | null {
  const { outcome, copies, climbed } = args;
  if (climbed) return { kind: "upgrade", text: `Upgrade to ${climbed.label}` };
  if (copies == null) return null;
  if (outcome === "new") return { kind: "new", text: "First pull" };
  // Down to one again once the other is sold, and still not a first pull.
  return { kind: "duplicate", text: copies > 1 ? `Spare · ${copies} held` : "Spare" };
}

export const slotName = ({ slot, ep }: StandSlot) =>
  slot.kind === "secret" ? slot.card.name : (ep?.participant?.name ?? "—");

export const slotDetail = ({ slot, rarity, edition }: StandSlot) =>
  pullDetail({ secret: slot.kind === "secret" ? slot.card : null, rarity, edition });

/** The news of one slot of a pack. */
export function slotNews({ slot, outcome, copies }: StandSlot) {
  return pullNews({ outcome, copies, climbed: outcome === "upgrade" ? upgradeLabel(slot) : null });
}

const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * A whole pack as a heading, and what is left over for the line under it.
 *
 * The best of it leads: somebody who opened one pack should be able to answer "what did you
 * get?" by reading one line. Only what has been turned and what can be said counts, so a pack
 * whose collection is still unknown says how many prints there were and nothing about them.
 */
export function packHeadline(
  slots: readonly StandSlot[],
  revealed: readonly number[],
): { lead: string; rest: string } {
  const count = { new: 0, upgrade: 0, duplicate: 0 };
  let unknown = 0;
  slots.forEach((slot, i) => {
    if (!revealed.includes(i)) return;
    const news = slotNews(slot);
    if (news) count[news.kind] += 1;
    else unknown += 1;
  });
  // Only a first copy is said to be in the vault. The others can be sold from the receipt
  // under this heading, which would make a liar of it.
  const lines = [
    count.new > 0 && { lead: `${counted(count.new, "new print")} in your Vault`, short: `${count.new} new` }, // prettier-ignore
    count.upgrade > 0 && { lead: `${counted(count.upgrade, "upgrade")} from today's pack`, short: counted(count.upgrade, "upgrade") }, // prettier-ignore
    count.duplicate > 0 && { lead: `${counted(count.duplicate, "spare")} from today's pack`, short: counted(count.duplicate, "spare") }, // prettier-ignore
    unknown > 0 && { lead: `${counted(unknown, "print")} from today's pack`, short: counted(unknown, "print") }, // prettier-ignore
  ].filter((line) => line !== false);
  const [first, ...others] = lines;
  return {
    lead: first?.lead ?? "Today's pack",
    rest: others.map((line) => line.short).join(" · "),
  };
}
