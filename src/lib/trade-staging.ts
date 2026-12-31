// The offer being built, before it is an offer.
//
// Pure and client-safe, like `trades.ts` next door — but a different job. That
// file holds the view types and the labels rendered from them; this one holds the
// half-built trade: which copies are staged, which the picker may show, and what
// is stopping the flow moving on.
//
// It lives here rather than inside trade-builder.tsx because the ROUTE needs it
// too — it hands an intent down — and a module that exports components must
// export nothing else or fast refresh stops working for everything importing it
// (`react-refresh/only-export-components`; `allowConstantExport` covers
// MAX_PER_SIDE and not the two builders below). It is deliberately NOT imported
// by trades.functions.ts: the RPC has its own zod schema, and a shared
// constructor between the two would be a way for the client to decide what the
// server accepts.
import { editionRank } from "./card-edition";
import { secretTierRank } from "./secret-rarity";
import { copyIdOf, finishName, keptFinishes, titlesOf, type Listed, type SpareTitle } from "./spare-titles"; // prettier-ignore
import type { TradeIntent } from "./trade-intent";
import type { BlockedSpare, RosterSpare, SecretSpare, TradeItemView, TradeSpares } from "./trades";

/** Matches the RPC and the zod schema. Enforced here so the button can go quiet first. */
export const MAX_PER_SIDE = 4;

/** A staged item, keyed so a tap can toggle it back off. */
export type Staged = {
  key: string;
  item: TradeItemView;
  payload: Record<string, unknown>;
  /** Which secret it is, where the viewer may know. Two can share a name. Never sent. */
  cardId?: string;
};

// Both sides of the table are built from these, and so is the intent pre-stage.
// One place, because the payload is what `create_trade_offer` reads and a second
// copy of it is a second thing to get wrong.
export const stagedSecret = (s: SecretSpare): Staged => ({
  key: `s:${s.pullId}`,
  item: {
    kind: "secret",
    pullId: s.pullId,
    name: s.name,
    artUrl: s.artUrl,
    tier: s.tier,
    collection: s.collection,
    lastCopy: s.lastCopy,
    viewerOwns: s.viewerOwns,
  },
  payload: { kind: "secret", secretPullId: s.pullId },
  ...(s.cardId && { cardId: s.cardId }),
});

export const stagedRoster = (r: RosterSpare): Staged => ({
  key: `c:${r.copyId}`,
  item: {
    kind: "roster",
    copyId: r.copyId,
    eventParticipantId: r.eventParticipantId,
    edition: r.edition,
    viewerOwns: r.viewerOwns,
  },
  payload: { kind: "roster", cardCopyId: r.copyId },
});

/**
 * Everything one person has on the table, in the order the picker shows it.
 *
 * Secrets lead, rarest copy first: they are what anyone opening the picker is
 * actually scrolling for, and on a phone the base cards used to bury them. Every
 * secret they hold, single copies included — `lastCopy` carries through so the
 * tile can say which ones they cannot get back.
 *
 * Then one tile per COPY, so "my gold Alice" and "my standard Alice" are
 * separately pickable. Earned tier first, then the card, then the finish — so the
 * champion's card leads and the copies of one card still sit together.
 *
 * Takes a RANK function rather than a card lookup, so nothing in src/lib has to
 * know what a rendered card looks like. Callers pass
 * `(id) => rarityRank(lookup(id).rarity.tier)`.
 */
export function pickerItems(
  spares: TradeSpares | undefined,
  rosterRank: (eventParticipantId: string) => number,
): Staged[] {
  return [
    ...[...(spares?.secrets ?? [])]
      .sort(
        (a, b) => secretTierRank(a.tier) - secretTierRank(b.tier) || a.name.localeCompare(b.name),
      ) // prettier-ignore
      .map(stagedSecret),
    // Annotated by `stagedRoster`'s return type rather than cast — an
    // `as TradeItemView` here once silently dropped `lastCopy` off the secret
    // tiles above and the marker simply never rendered.
    ...[...(spares?.roster ?? [])]
      .sort(
        (a, b) =>
          rosterRank(a.eventParticipantId) - rosterRank(b.eventParticipantId) ||
          a.eventParticipantId.localeCompare(b.eventParticipantId) ||
          editionRank(a.edition) - editionRank(b.edition),
      )
      .map(stagedRoster),
  ];
}

/** One card of theirs and every copy of it that can go, next to each other. */
export type StagedTitle = SpareTitle<{ staged: Staged; item: TradeItemView }>;

/** The same list as cards rather than copies, each item with its print's id where that is known. */
export const stagedTitles = (
  spares: TradeSpares | undefined,
  rosterRank: (eventParticipantId: string) => number = () => 0,
): StagedTitle[] =>
  titlesOf(
    pickerItems(spares, rosterRank).map((staged) => {
      const { item, cardId } = staged;
      return { staged, item: item.kind === "secret" ? { ...item, cardId } : item };
    }),
  );

/**
 * The cards this person owns and cannot stake, with the reason.
 *
 * Defaulted here rather than at each call site: `getTradeSpares` sends `blocked`
 * empty for anybody but you, and several test fixtures omit the field entirely.
 */
export function blockedItems(spares: TradeSpares | undefined): BlockedSpare[] {
  return spares?.blocked ?? [];
}

/** A stable key for a blocked tile — the same shape `Staged.key` uses. */
export function blockedKey(b: BlockedSpare): string {
  return b.item.kind === "secret" ? `bs:${b.item.pullId}` : `bc:${b.item.copyId}`;
}

/**
 * Add or remove one card from a side, refusing past the cap.
 *
 * `capped` is separate from `next` so the caller can say why nothing happened.
 * A tap that removes is never capped, however full the side is — otherwise
 * somebody at four cards could not swap one out for another.
 */
export function toggleStaged(
  list: readonly Staged[],
  staged: Staged,
  max: number = MAX_PER_SIDE,
): { next: Staged[]; capped: boolean } {
  if (list.some((s) => s.key === staged.key)) {
    return { next: list.filter((s) => s.key !== staged.key), capped: false };
  }
  if (list.length >= max) return { next: [...list], capped: true };
  return { next: [...list, staged], capped: false };
}

/**
 * The spare an intent means, once the spares for that side have landed.
 *
 * The MODEST copy on both sides: hand over the plainest spare you hold rather
 * than your platinum, and ask for their plainest rather than their best. You
 * asked for the card, not for the metal — and either can be swapped in the
 * picker, which is one tap away. An intent that names its copy means that one and no other.
 */
export function spareForIntent(want: TradeIntent, spares: TradeSpares | undefined): Staged | null {
  if (!spares) return null;
  if (want.kind === "secret") {
    // By id, because two secrets may share a name and staging the wrong card
    // into a real trade is not a mistake somebody would spot. The name is the
    // fallback for a spares response older than the id field.
    const isThisCard = (s: SecretSpare) =>
      s.cardId ? s.cardId === want.secretCardId : s.name === want.name;
    // Sorted, not found: `getTradeSpares` answers with one row per PULL and no
    // promised order, so somebody holding a mythic and a common of the same card
    // had an arbitrary one of them staged — and half the time it was the mythic,
    // which is the opposite of what the roster branch does. secretTierRank counts
    // UP from the rarest, so sorting by it descending puts the plainest first.
    const copies = spares.secrets
      .filter((s) => isThisCard(s) && (!want.copyId || s.pullId === want.copyId))
      .sort((a, b) => secretTierRank(b.tier) - secretTierRank(a.tier));
    return copies[0] ? stagedSecret(copies[0]) : null;
  }
  const copies = spares.roster
    .filter((r) => r.eventParticipantId === want.eventParticipantId)
    .filter((r) => !want.copyId || r.copyId === want.copyId)
    .sort((a, b) => editionRank(b.edition) - editionRank(a.edition));
  return copies[0] ? stagedRoster(copies[0]) : null;
}

/** Whether what is staged is the card an intent means, whichever copy of it was picked. */
export function isIntended(want: TradeIntent, { item, cardId }: Staged): boolean {
  if (want.kind === "roster") {
    return item.kind === "roster" && item.eventParticipantId === want.eventParticipantId;
  }
  return (
    item.kind === "secret" && (cardId ? cardId === want.secretCardId : item.name === want.name)
  );
}

/**
 * How many cards somebody could really hand over: every special print, and of a player's card
 * all but the one that always stays behind. What the RPC would let go, rather than the number
 * of tiles there are to choose from.
 */
export function tradeableCount(spares: TradeSpares): number {
  const cards = new Set(spares.roster.map((r) => r.eventParticipantId));
  return spares.roster.length - cards.size + spares.secrets.length;
}

/**
 * What is on the table, as the newest answer describes it.
 *
 * Another trade can land while this one is being built, and a print this person had never held
 * then has an id in the spares that the copy picked before it doesn't. One print under two names
 * is counted as two. A copy that is no longer among the spares stays as it was picked: whether
 * it can still go is for sending to say.
 */
export function restaged(list: readonly Staged[], spares: TradeSpares | undefined): Staged[] {
  const now = new Map(pickerItems(spares, () => 0).map((s) => [s.key, s]));
  return list.map((s) => now.get(s.key) ?? s);
}

/**
 * Which print a copy is of, as far as this person may know. A print they don't hold comes without
 * its id, so its copies go by their name, and one marked as its owner's only copy by itself.
 */
const printOf = (s: { cardId?: string; pullId: string; name: string; lastCopy: boolean }) =>
  s.cardId ?? (s.lastCopy ? s.pullId : `?${s.name}`);

/**
 * One side of the deal, with `lastCopy` saying what the whole of it would leave behind: what its
 * owner holds, less what goes, plus what comes back.
 *
 * Exact for your own side. On theirs, two prints of one name that you have never held can't be
 * told apart, and then this says nothing it isn't sure of. Their own phone does that sum on the
 * server, before they answer.
 */
export function settledSide(
  gives: readonly Staged[],
  gets: readonly Staged[],
  spares: TradeSpares | undefined,
): TradeItemView[] {
  const prints = (list: readonly Staged[]) =>
    list.flatMap((s) => (s.item.kind === "secret" ? [printOf({ ...s.item, cardId: s.cardId })] : [])); // prettier-ignore
  const [held, going, coming] = [(spares?.secrets ?? []).map(printOf), prints(gives), prints(gets)];
  return gives.map((s) => {
    if (s.item.kind !== "secret") return s.item;
    const print = printOf({ ...s.item, cardId: s.cardId });
    const count = (list: readonly string[]) => list.filter((p) => p === print).length;
    const lastCopy = count(held) - count(going) + count(coming) <= 0;
    return { ...s.item, cardId: s.cardId, lastCopy };
  });
}

/**
 * The player cards of which every copy is on the table.
 *
 * One of those always stays with its owner, on both sides and whatever comes back for it: that
 * is `trade_leaves_a_copy`, which refuses the whole offer. A secret knows no such rule, its last
 * copy may go, and what that means is said by `settledSide`. The two are never mixed.
 *
 * Only out of an answer that names the card. Of one it doesn't name, sending has to say.
 */
export function mustKeep(list: readonly Staged[], spares: TradeSpares | undefined): string[] {
  const cards = (items: readonly TradeItemView[]) =>
    items.flatMap((item) => (item.kind === "roster" ? [item.eventParticipantId] : []));
  const held = [
    ...(spares?.roster ?? []).map((r) => r.eventParticipantId),
    ...cards(blockedItems(spares).map((b) => b.item)),
  ];
  const going = cards(list.map((s) => s.item));
  const count = (ids: readonly string[], id: string) => ids.filter((x) => x === id).length;
  return [...new Set(going)].filter((id) => {
    const has = count(held, id);
    return has > 0 && count(going, id) >= has;
  });
}

/**
 * "Rare", for a Common that is going: the copies of that card which stay, or null where they are
 * only more of the same, or none.
 *
 * What is given lies on the table and can be seen. Of two finishes the one that stays is nowhere
 * else in the deal, and it is the one somebody would mind having mixed up.
 */
export function staysOf(
  item: TradeItemView,
  gives: readonly TradeItemView[],
  mine: TradeSpares | undefined,
): string | null {
  const copies: Listed[] =
    item.kind === "roster"
      ? (mine?.ownedRoster ?? [])
          .filter((r) => r.eventParticipantId === item.eventParticipantId)
          .map((r) => ({ item: stagedRoster(r).item, committed: r.committed }))
      : (mine?.secrets ?? [])
          .filter((s) => item.cardId !== undefined && s.cardId === item.cardId)
          .map((s) => ({ item: stagedSecret(s).item, committed: s.committed }));
  const going = new Set(gives.map(copyIdOf));
  const same = copies.every(
    (copy) => going.has(copyIdOf(copy.item)) || finishName(copy.item) === finishName(item),
  );
  return same ? null : keptFinishes(copies, ...gives.map((gone) => ({ item: gone })));
}

/** Whether there is an answer yet to go by. An empty one that is being asked again is none. */
export const counted = (read: { data?: TradeSpares; isFetching: boolean }): boolean =>
  !!read.data &&
  !(
    read.isFetching &&
    read.data.roster.length + read.data.secrets.length + blockedItems(read.data).length === 0
  );

/**
 * What the Trading Post says back to somebody who arrived from a card to give it away.
 *
 * "Spare" is a claim about their collection, and so is "last": neither is made before the answer
 * is in, and a card that is held once is never called a spare. The copy is called by its finish as
 * soon as it is known, chosen by them or for them: they may hold a better one, or a plainer.
 */
export function offeringLine(
  what: string,
  them: string | null,
  /** The copy that would go, null when there is none, undefined while nobody has said. */
  copy: Staged | null | undefined,
  /** It was one copy they came with, and others may still be there. */
  named = false,
): string {
  if (copy === null) {
    return named
      ? `That copy of ${what} can’t be offered any more.`
      : `You have no spare ${what} to offer.`;
  }
  const last = copy?.item.kind === "secret" && copy.item.lastCopy;
  const it = copy ? `${finishName(copy.item)} ${what}` : what;
  if (them) return `Offering ${it} to ${them}${last ? " · Your last copy" : "."}`;
  if (last) return `Offer ${it} · Your last copy`;
  const whose = copy ? (named ? "your " : "your spare ") : "";
  return `Offering ${whose}${it} — pick who to send it to.`;
}

export type BuilderStep = "who" | "trays" | "review";

/** Who → trays → review, and back. Linear, so the order is the array. */
export const BUILDER_STEPS: readonly BuilderStep[] = ["who", "trays", "review"];

/**
 * What is stopping this step moving on, in words, or null when nothing is.
 *
 * A sentence rather than a boolean because it is rendered: a disabled control
 * with no stated reason is exactly what the offline work rejected. Pure so the
 * three rules can be read in one place and tested without a render.
 */
export function stepBlocker(
  step: BuilderStep,
  state: {
    theirId: string | null;
    give: readonly Staged[];
    want: readonly Staged[];
    /** What `mustKeep` means for either side, in words. */
    keep?: string | null;
  },
): string | null {
  if (step === "who") return state.theirId ? null : "Pick who to trade with.";
  if (step === "trays") {
    if (state.keep) return state.keep;
    if (state.give.length === 0) return "Add at least one of your cards.";
    if (state.want.length === 0) return "Ask for at least one of theirs.";
  }
  return null;
}
