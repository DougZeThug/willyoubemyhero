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

/** "2 new · 1 spare", counting only what has been turned and what can be said. */
export function tally(slots: readonly StandSlot[], revealed: readonly number[]): string {
  const count = { new: 0, upgrade: 0, duplicate: 0 };
  slots.forEach((slot, i) => {
    const news = revealed.includes(i) ? slotNews(slot) : null;
    if (news) count[news.kind] += 1;
  });
  return [
    count.new && `${count.new} new`,
    count.upgrade && `${count.upgrade} ${count.upgrade === 1 ? "upgrade" : "upgrades"}`,
    count.duplicate && `${count.duplicate} ${count.duplicate === 1 ? "spare" : "spares"}`,
  ]
    .filter(Boolean)
    .join(" · ");
}
