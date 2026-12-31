// The Trading Post's client-safe half: view types and the labels rendered from
// them. No imports from anything *.server.ts, so this is safe in the bundle.
import { editionStyle, toEdition, type Edition } from "./card-edition";
import { secretTierStyle, type SecretTier } from "./secret-rarity";
import { rarityRank, rarityStyle, type Rarity } from "./card-rarity";
import { SECRET_RARITY } from "./secret-cards";
import { nth } from "./utils";

/**
 * How a completed trade is described in the public feed.
 *
 * This is the shape of `trades.proposer_gave` / `recipient_gave`. A roster item
 * names its card because that card is public. A secret item now names its card
 * too — the league asked the feed to say which secret moved, and that was a
 * deliberate widening of the old kind-only redaction: a NAME, for a card that
 * actually changed hands, and nothing else. Art, flavour, foil and tier stay
 * server-only, and an untraded card still appears nowhere, so the catalogue is
 * not enumerable from this table. Do not widen it further — see the column
 * comments in 20260827130000_name_traded_secrets.sql.
 *
 * Both fields are optional because rows written before that migration, and any
 * whose card row has since gone, carry neither.
 */
export type TradeSummaryItem =
  | { kind: "roster"; eventParticipantId: string }
  | { kind: "secret"; secretCardId?: string; name?: string };

/**
 * The broadcast event name a trade nudge is sent under.
 *
 * Here rather than in nudge.server.ts because BOTH sides need it and the client
 * cannot import a *.server.ts. A mismatch between the string the server sends and
 * the string the browser binds is a silent, total, error-free failure in both
 * directions — the kind of bug that costs an afternoon — so there is exactly one
 * of it. The payload is always empty; see the header of nudge.server.ts for why
 * that is a guarantee rather than a detail.
 */
export const TRADE_NUDGE_EVENT = "trade";

/** Mirrors the CHECK on trade_offers.status. */
export type TradeOfferStatus = "pending" | "accepted" | "declined" | "cancelled" | "voided";

const OFFER_STATUSES: readonly TradeOfferStatus[] = [
  "pending",
  "accepted",
  "declined",
  "cancelled",
  "voided",
];

export function isTradeOfferStatus(value: string): value is TradeOfferStatus {
  return (OFFER_STATUSES as readonly string[]).includes(value);
}

/**
 * One card on the table, as the two parties to an offer see it.
 *
 * A secret carries its name and art here where the public feed will not: you
 * cannot judge an offer of "a secret card" sight unseen, and both people are
 * already inside the trade. That is the whole scoped exception this feature
 * makes to the silence rule in secret-cards.functions.ts, and it is scoped by
 * being reachable only through an offer you are party to.
 */
export type TradeItemView =
  | {
      kind: "roster";
      copyId: string;
      eventParticipantId: string;
      /**
       * Whose card it is, on anything that came inside an offer. An offer outlives the event it
       * was made in, and the phone only knows the names of the one that is on.
       */
      name?: string;
      edition: Edition;
      /** See SecretSpare.viewerOwns — same rule, same reason. */
      viewerOwns?: boolean;
    }
  | {
      kind: "secret";
      pullId: string;
      /** See SecretSpare.cardId. Two cards can share a name, so this is what tells them apart. */
      cardId?: string;
      name: string;
      artUrl: string | null;
      tier: SecretTier;
      /** The set it belongs to, so a card carries its shelf into the offer. */
      collection: string | null;
      /**
       * In a list of spares: its owner holds no other copy of that card. On a deal, which is the
       * question that counts there: once the whole deal is done its owner holds none.
       */
      lastCopy: boolean;
      /** Whether the person reading this already holds a copy of the card. */
      viewerOwns?: boolean;
    };

export type TradeOfferView = {
  id: string;
  status: TradeOfferStatus;
  proposerId: string;
  recipientId: string;
  createdAt: string;
  resolvedAt: string | null;
  /**
   * Whether every card in it was read. On a pending offer anything less comes with both sides
   * empty: half a deal looks like a whole one, and is the one thing nobody may say yes to. A
   * settled one is history, and a card that has since been sold is allowed to be missing.
   */
  complete: boolean;
  proposerGives: TradeItemView[];
  recipientGives: TradeItemView[];
  /** Only on a trade that went through, and only when there are any. */
  gone?: { proposerGave: GoneCard[]; recipientGave: GoneCard[] };
};

/**
 * A card that changed hands and whose copy has since been sold or turned into Dust, by the name in
 * the record of the trade. The copy went with the sale. That it was in the swap did not.
 */
export type GoneCard = { kind: "roster" | "secret"; name: string };

/** For a side of a settled swap whose copies are gone and which no record of a trade names. */
export const UNKNOWN_CARDS = "Card details unavailable";

/** Said wherever an offer stands whose cards could not all be read. */
export const OFFER_UNREAD = "We couldn’t load every card in this trade. Try again.";
/** Said to somebody whose yes was to a deal that is not the one on the table any more. */
export const OFFER_CHANGED = "This trade changed. Look at it again before you accept.";

/**
 * What exactly is on the table, as the list of facts somebody says yes to: which copy, at which
 * finish or level, on which side, and whether it is the last one its owner has.
 *
 * The phone sends the list it showed and the server makes its own from a fresh read, with this
 * same function, so a yes only ever counts for the deal that was looked at.
 */
export function offerKeys(offer: Pick<TradeOfferView, "proposerGives" | "recipientGives">) {
  const side = (giver: string, items: readonly TradeItemView[]) =>
    items.map((i) =>
      i.kind === "roster"
        ? `${giver}:roster:${i.copyId}:${i.edition}`
        : `${giver}:secret:${i.pullId}:${i.tier}${i.lastCopy ? ":last" : ""}`,
    );
  return [
    ...side("proposer", offer.proposerGives),
    ...side("recipient", offer.recipientGives),
  ].sort();
}

/** Whether two of those lists are the same deal. */
export const sameDeal = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((key, i) => key === b[i]);

/**
 * One tradeable COPY of a roster card.
 *
 * A copy rather than a count, because which one you hand over is now a choice —
 * "my gold Alice" and "my standard Alice" are different things to offer. Every
 * copy of a card you hold two or more of is listed; the rule that you must keep
 * one is enforced across the whole offer, in `trade_leaves_a_copy`.
 */
export type RosterSpare = {
  copyId: string;
  eventParticipantId: string;
  edition: Edition;
  /**
   * Whether the person READING this list already holds a copy of that card.
   *
   * Decided on the server because the client cannot work it out for secrets, and
   * because it drives a privacy rule rather than a decoration: unowned art on a
   * counterparty's side of the table renders face-down, so browsing somebody's
   * spares never spoils art you have not pulled.
   */
  viewerOwns: boolean;
  /**
   * Who decided this copy's finish — `card_copies.edition_asserted_by`.
   *
   * Here because dust pays by edition and only for a finish Postgres derived, so
   * a burn affordance cannot quote an honest number without it. Not a leak on top
   * of `edition`, which is already in this response: it says how the finish was
   * arrived at, not anything further about the card or its owner.
   */
  assertedBy: "client" | "server";
  /**
   * The league day a pack of yours minted this copy on. Present only on your own list and
   * only on a copy you pulled yourself, also after it has been to somebody else and back.
   * record_card_pulls mints at most one copy per card per day, so a card and a day name exactly
   * one copy — the one a pack's receipt is about. Traded, sold or burnt, it is gone from the
   * list, and the receipt says so rather than burning another.
   */
  pulledOn?: string;
  /** That day is today. Still sent for a tab left open since before `pulledOn` was. */
  pulledToday?: true;
  /** See `CommittedTo`. Your own list only. */
  committed?: CommittedTo;
  /**
   * How many offers and listings this copy is in, where that is more than one. It can leave only
   * once, but `list_card_for_dust` counts what is open when it keeps the last copy with you.
   */
  commitments?: number;
};

/**
 * What keeps a copy you still hold from being sold: a pending offer, whoever made it, or your
 * own listing. The same two things `sell_secret_card` and `mill_card_copy` refuse as `staked`.
 */
export type CommittedTo = "offer" | "market";

/**
 * A tradeable secret copy. Deliberately no `secretCardId`: staking one needs the
 * ledger row's id and nothing else, and the card is already described by the
 * name and art beside it.
 *
 * Any copy is tradeable, duplicate or not — a secret you own one of is still
 * yours to give. `lastCopy` is what makes that visible rather than surprising:
 * true when its owner holds no other copy, so the tile can say so before somebody
 * hands away the only mythic they have.
 */
export type SecretSpare = {
  pullId: string;
  /**
   * `secret_cards.id`, and ONLY where this row's card is one the viewer can
   * already see — their own spares, or a counterparty's copy of a card they hold
   * too. Undefined on a concealed row, deliberately: a stable id on an anonymous
   * card would let somebody correlate the same unknown card across two people's
   * lists and count how many distinct unknowns are out there, which is a route to
   * the set size that nothing in this app may give.
   *
   * Here so a card can be named by identity rather than by `name`, which is not
   * unique: two secrets called the same thing would otherwise stage each other.
   */
  cardId?: string;
  name: string;
  artUrl: string | null;
  tier: SecretTier;
  lastCopy: boolean;
  /**
   * The set this card is filed into, and only where the viewer can already see
   * the card — the same gate `cardId` above is behind, for a weaker version of
   * the same reason. A set on an anonymous card would sort the unknowns into
   * piles, and a pile of unknowns is a step towards counting them. Null when the
   * card is unfiled, or withheld.
   */
  collection: string | null;
  /** See RosterSpare.viewerOwns. */
  viewerOwns: boolean;
  /** See `CommittedTo`. Your own list only. */
  committed?: CommittedTo;
};

/**
 * Why a card you own is not on the table.
 *
 * The picker used to simply omit these, which reads as "the app lost my card" —
 * the single most common complaint about trading. Shown greyed with the reason
 * instead, and only ever for your OWN collection: listing what a counterparty
 * cannot trade would widen what an offer screen tells you about their vault.
 */
export type BlockedReason = "only-copy";

export const BLOCKED_LABEL: Record<BlockedReason, string> = {
  "only-copy": "only copy",
};

export type BlockedSpare = { item: TradeItemView; reason: BlockedReason };

export type TradeSpares = {
  participantId: string;
  roster: RosterSpare[];
  secrets: SecretSpare[];
  /** Populated only when you are looking at yourself. */
  blocked: BlockedSpare[];
  /**
   * Every roster copy you hold, spares and only-copies alike. Yourself only.
   *
   * `roster` above is the tradeable subset, and milling needs that same subset —
   * but re-rolling a finish deliberately has no spare rule (`reroll_copy_edition`
   * takes your only copy quite happily), and the card most worth settling is
   * precisely the one you hold once. This is the list the dust shop re-rolls
   * from; `blocked` cannot serve it because a TradeItemView carries no
   * provenance, and widening that would change what the trade screen shows about
   * the other side.
   */
  ownedRoster: RosterSpare[];
};

export type TradeFeedEntry = {
  id: string;
  proposerId: string;
  recipientId: string;
  proposerGave: TradeSummaryItem[];
  recipientGave: TradeSummaryItem[];
  executedAt: string;
};

const STATUS_LABELS: Record<TradeOfferStatus, string> = {
  pending: "Pending",
  accepted: "Done",
  declined: "Declined",
  cancelled: "Pulled",
  // Distinct from declined on purpose: nobody said no, the cards moved first.
  voided: "Expired",
};

export function offerStatusLabel(status: string): string {
  return isTradeOfferStatus(status) ? STATUS_LABELS[status] : "Unknown";
}

/**
 * What an offer's state means to the eye: live (pending), won (accepted), dead
 * (declined, pulled or expired), quiet (anything the client does not know yet).
 */
export function offerStatusTone(status: string): "live" | "won" | "dead" | "quiet" {
  if (status === "pending") return "live";
  if (status === "accepted") return "won";
  if (status === "declined" || status === "cancelled" || status === "voided") return "dead";
  return "quiet";
}

/** One offer from `me`'s side of the table: who the other person is, what leaves, what arrives. */
export function offerPerspective(offer: TradeOfferView, me: string) {
  const iAmProposer = offer.proposerId === me;
  return {
    iAmProposer,
    theirId: iAmProposer ? offer.recipientId : offer.proposerId,
    iGive: iAmProposer ? offer.proposerGives : offer.recipientGives,
    iGet: iAmProposer ? offer.recipientGives : offer.proposerGives,
    gaveSince: (iAmProposer ? offer.gone?.proposerGave : offer.gone?.recipientGave) ?? [],
    gotSince: (iAmProposer ? offer.gone?.recipientGave : offer.gone?.proposerGave) ?? [],
  };
}

/** The card's own name with no tier or finish in front, for a sentence that has no room for them. */
export function tradeItemBareName(
  item:
    | { kind: "secret"; name: string }
    | { kind: "roster"; eventParticipantId: string; name?: string },
  rosterName: (eventParticipantId: string) => string,
): string {
  return item.kind === "secret" ? item.name : (item.name ?? rosterName(item.eventParticipantId));
}

/**
 * The prints a side of a deal leaves its owner without, each named once however many copies of
 * it go. Two prints that share a name are two losses, and are said to be.
 */
export function printsLost(items: readonly TradeItemView[]): string[] {
  const lost = new Map<string, Set<string>>();
  for (const item of items) {
    if (item.kind !== "secret" || !item.lastCopy) continue;
    lost.set(item.name, (lost.get(item.name) ?? new Set()).add(item.cardId ?? item.name));
  }
  return [...lost].map(([name, cards]) =>
    cards.size > 1 ? `${name} (${cards.size} prints)` : name,
  );
}

/** The same card, whichever copy of it: what a held count is a count of. */
const cardOf = (item: TradeItemView) =>
  item.kind === "roster"
    ? `r|${item.eventParticipantId}`
    : (item.cardId ?? `s|${item.collection ?? ""}|${item.name}`);

/** What a deal does to the number of a card somebody holds, out of how many they hold now. */
export function heldAfter(
  item: TradeItemView,
  now: number | null | undefined,
  leaving: readonly TradeItemView[],
  arriving: readonly TradeItemView[],
): { now: number; after: number } | null {
  if (now === null || now === undefined) return null;
  const same = (list: readonly TradeItemView[]) =>
    list.filter((other) => cardOf(other) === cardOf(item)).length;
  return { now, after: Math.max(0, now - same(leaving) + same(arriving)) };
}

/**
 * How long a declined or pulled-back offer can still be put back.
 *
 * Twelve times the five seconds the toast is on screen, and the gap is slack
 * rather than a second chance: the toast is the only way to reach this, so the
 * window is not an offer to somebody who dismissed it. What it buys is the time
 * between the tap and the handler — a phone on one bar, a tab backgrounded
 * mid-request, a retry — none of which should be able to spend a five-second
 * budget. Short enough, still, that the other side has not had time to build a
 * reply around the no.
 *
 * Read by `reopenTradeOffer`, and passed to the RPC rather than hard-coded
 * there so the two cannot drift.
 */
export const TRADE_UNDO_WINDOW_SECONDS = 60;

/**
 * "2 cards + Tucker" — what one side handed over, from the public summary.
 *
 * Secrets are named now: accept_trade_offer records the card's name, because the
 * league wanted the feed to say which secret moved. `name` stays OPTIONAL rather
 * than required — trades settled before that widening carry `{kind:"secret"}` and
 * nothing else, and a summary whose card row has since gone still arrives nameless
 * — so the count wording ("a secret" / "2 secrets") is the fallback rather than
 * dead code. Roster items are still counted, never named: naming them would mean
 * resolving an event_participant_id, which this pure function cannot do.
 */
export function tradeSummaryParts(items: readonly TradeSummaryItem[]): string[] {
  return tradeSummaryLines(items).map((line) => line.says);
}

/** The same, each with the one card it is about, where it is about one that has a name. */
export function tradeSummaryLines(
  items: readonly TradeSummaryItem[],
): { says: string; card: TradeSummaryItem | null }[] {
  const roster = items.filter((i) => i.kind === "roster").length;
  // By name, because the two places that print this get their items in different orders: the
  // review as they were picked, the feed as the database filed them.
  const named = items
    .flatMap((i) => (i.kind === "secret" && i.name ? [{ says: i.name, card: i }] : []))
    .sort((a, b) => a.says.localeCompare(b.says));
  const nameless = items.length - roster - named.length;
  const lines: { says: string; card: TradeSummaryItem | null }[] = [];
  if (roster > 0) lines.push({ says: `${roster} card${roster === 1 ? "" : "s"}`, card: null });
  lines.push(...named);
  if (nameless > 0) {
    lines.push({ says: nameless === 1 ? "a secret" : `${nameless} secrets`, card: null });
  }
  return lines;
}

/**
 * The same summary as one string.
 *
 * The parts are exported separately because the feed highlights each one,
 * and it used to get them by splitting this result back apart on " + " — so
 * a secret named "Salt + Pepper" rendered as two separately lit pieces.
 */
export function tradeSummaryLabel(items: readonly TradeSummaryItem[]): string {
  const parts = tradeSummaryParts(items);
  return parts.length ? parts.join(" + ") : "nothing";
}

/** Same for an offer's side, which carries hydrated items, and cards sold since, not summaries. */
export function tradeItemsLabel(
  items: readonly TradeItemView[],
  since: readonly GoneCard[] = [],
): string {
  return tradeSummaryLabel(
    [...items, ...since].map((i): TradeSummaryItem =>
      // Roster cards are only counted here, so whose they are does not matter.
      i.kind === "roster"
        ? { kind: "roster", eventParticipantId: "" }
        : { kind: "secret", name: i.name },
    ),
  );
}

/**
 * One card, named the way somebody says it out loud: "Standard Alice", "Epic Gary".
 *
 * `tradeItemsLabel` above COUNTS roster cards, because it cannot resolve an
 * event_participant_id. This one is handed the resolver, and exists for the one
 * screen that has to be exact rather than brief: the confirm sheet on Accept.
 *
 * The finish is printed for EVERY copy, standard included — deliberately
 * `editionStyle().label` rather than `editionLabel`, which returns null for
 * standard because a chip reading "Standard" on seven cards in ten is noise. In
 * this one sentence it is the opposite of noise: it is what says which of your
 * two Alices is the one leaving. Do not "fix" this back to editionLabel.
 */
export function tradeItemName(
  item: TradeItemView,
  rosterName: (eventParticipantId: string) => string,
): string {
  if (item.kind === "secret") return `${secretTierStyle(item.tier).label} ${item.name}`;
  return `${editionStyle(toEdition(item.edition)).label} ${tradeItemBareName(item, rosterName)}`;
}

/**
 * The one question Accept asks before it moves two people's cards.
 *
 * Named cards only where a sentence can carry them — one a side. Past that both
 * sides fall back to the counted summary, symmetrically, because "Swap your Gold
 * Bob + Standard Alice + Epic Gary for Bob's ..." is not a question anybody reads
 * standing in a garden. Symmetrically matters: naming one side and counting the
 * other reads as though the two were different kinds of thing.
 *
 * An empty side is an offer nobody can be asked about, and the sheet that asks never
 * opens on one (`TradeOfferView.complete`). It still gets a plain question here rather
 * than "Swap your nothing for".
 *
 * The possessive is always `'s`, including for a name ending in s. House style
 * over grammar: "Chris's" is what the rest of the app would say, and a special
 * case here would be the only place in the codebase that knows about apostrophes.
 */
export function tradeSwapPrompt(args: {
  give: readonly TradeItemView[];
  get: readonly TradeItemView[];
  theirName: string;
  rosterName: (eventParticipantId: string) => string;
}): string {
  const { give, get, theirName, rosterName } = args;
  if (give.length === 0 || get.length === 0) return `Take this offer from ${theirName}?`;
  const namesFit = give.length === 1 && get.length === 1;
  const mine = namesFit ? tradeItemName(nth(give, 0), rosterName) : tradeItemsLabel(give);
  const theirs = namesFit ? tradeItemName(nth(get, 0), rosterName) : tradeItemsLabel(get);
  return `Swap your ${mine} for ${theirName}'s ${theirs}?`;
}

/**
 * The palette a completed swap is celebrated in: the rarity of the best thing
 * that just arrived on the reader's side of it.
 *
 * Here rather than in the route because the route has no test of its own and
 * this is the part worth pinning. The screen used to hand `burst` a literal
 * "podium" for every accept, so a dnf card traded in threw a gold celebration
 * and a base one read as a podium finish — the exact cross-screen mismatch the
 * header of card-confetti.ts says that module exists to end. Every other screen
 * where a card arrives passes the card's own tier.
 *
 * A secret outranks every roster tier, and not only because it is the rarer
 * thing in this app: it has no `RarityTier` at all, so there is nothing for
 * `rarityRank` to compare it with. It gets the shared secret palette rather than
 * its own foil, because a foil needs the card's id and border effect and
 * `TradeItemView` carries neither — the set green is the closest honest answer
 * from what an offer actually knows.
 */
export function arrivalRarity(
  offer: TradeOfferView | undefined,
  me: string | null | undefined,
  rarities: ReadonlyMap<string, Rarity>,
): Rarity {
  // Which side arrived is derived rather than assumed: accept is an inbox
  // gesture today, but reading it off the offer costs nothing and cannot drift.
  const got = !offer ? [] : offer.proposerId === me ? offer.recipientGives : offer.proposerGives;
  if (got.some((i) => i.kind === "secret")) return SECRET_RARITY;
  const tiers = got.flatMap((i) =>
    i.kind === "roster" ? [rarities.get(i.eventParticipantId) ?? rarityStyle("base")] : [],
  );
  // Rarest wins, because one accept can move several cards and there is one
  // burst. `rarityRank` is 0 for a champion, so the smallest is the best.
  return tiers.reduce(
    (best, r) => (rarityRank(r.tier) < rarityRank(best.tier) ? r : best),
    rarityStyle("base"),
  );
}
