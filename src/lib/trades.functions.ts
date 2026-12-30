import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireMember } from "./require-auth.server";
import { toSecretTier } from "./secret-rarity";
import { toEdition } from "./card-edition";
import { leagueDay } from "./league-day";
import { offerKeys, sameDeal, TRADE_UNDO_WINDOW_SECONDS } from "./trades";
import type {
  BlockedSpare,
  CommittedTo,
  GoneCard,
  SecretSpare,
  TradeFeedEntry,
  TradeItemView,
  TradeOfferView,
  TradeSpares,
  TradeSummaryItem,
} from "./trades";
import type { SecretPullRow } from "./secret-cards-rows";
import type {
  AcceptTradeAnswer,
  CardCopyRow,
  CreateTradeOfferResult,
  ReopenTradeOfferResult,
  TradeOfferItemRow,
  TradeOfferRow,
  TradeRow,
} from "./trades-rows";
import { uuid as zuuid } from "./zod-uuid";
import { sqlNull } from "./rpc-null";
import { adminDb } from "./admin-db.server";
import { activeEventId } from "./active-event.server";
import { nudge } from "./send-nudge";
import { secretFaces, viewerSecretCardIds } from "./secret-visibility.server";
import { noStore } from "./no-store.server";
import { readAllRows, readAllRowsById } from "./paged-read.server";

/**
 * The Trading Post: moving a spare card from one member to another.
 *
 * THE PARTICIPANT ID ALWAYS COMES FROM THE VERIFIED TOKEN. Every guarded handler
 * below starts with `await requireMember()` and uses what it returns as the
 * actor. The counterparty id is the one id these handlers legitimately take from
 * a payload, and it is only ever used as the OTHER side — `create_trade_offer`
 * re-derives who owns what from it, so naming somebody else buys you nothing but
 * their spares list.
 *
 * WHAT THIS DELIBERATELY EXPOSES, and it is the one scoped exception the trading
 * feature makes to the privacy rules around collections: `getTradeSpares` will
 * tell a member what somebody else has spare. You cannot compose an offer
 * blind. It is narrowed to spares (never the whole collection), it is
 * member-guarded (never anon), and it is `no-store`. Since per-copy trading it
 * also carries the FINISH on each copy, which it deliberately did not before —
 * see the note on the query itself for why that is now unavoidable, and why it
 * still never reaches the public record.
 *
 * It does NOT breach the invariant at the top of secret-cards.functions.ts —
 * no handler here accepts a secret CARD id. `createTradeOffer` takes ledger-row
 * ids, which are only useful to somebody who already owns the row: every one of
 * them is checked against the giver by `trade_item_is_spare` inside the RPC.
 */

const itemSchema = z.discriminatedUnion("kind", [
  // A COPY, not a card. Which of your three Alices you are handing over is the
  // whole point of card_copies — naming the card leaves it undecidable, and every
  // traded card arriving `standard` was the symptom.
  z.object({ kind: z.literal("roster"), cardCopyId: zuuid() }),
  z.object({ kind: z.literal("secret"), secretPullId: zuuid() }),
]);

// Four a side, matching the RPC. Enforced in both places on purpose: this one
// gives a person a sentence, and the RPC's is what actually holds.
const MAX_PER_SIDE = 4;
const sideSchema = z.array(itemSchema).min(1).max(MAX_PER_SIDE);

/**
 * Hydrate the secret half of a set of ledger rows into something renderable.
 *
 * The card ids are derived from rows the caller is already entitled to see —
 * their own spares, a counterparty's spares, or an offer they are party to — and
 * never read from a request. That is what keeps the "no member-facing handler
 * accepts a secret card id" invariant intact through this file.
 */
async function hydrateSecrets(
  rows: Pick<SecretPullRow, "id" | "secret_card_id" | "tier">[],
  /** Pull ids whose owner holds no other copy of that card. */
  lastCopyIds: ReadonlySet<string> = new Set(),
  /** Secret card ids the VIEWER already holds a copy of — drives face-down art. */
  viewerCardIds: ReadonlySet<string> = new Set(),
  /**
   * Withhold the name and art of a card the viewer does not hold, server-side.
   *
   * Off inside an offer — the scoped exception `TradeItemView` describes, where
   * both people are already in the trade. ON for a counterparty's spares list,
   * which used to ship every face and rely on the tile to turn it over: one GET
   * per member walked most of the league's catalogue with signed art, which is
   * exactly the enumeration `secret_cards` is server-only to prevent. The
   * marketplace shelf has always done it this way (see market.functions.ts).
   */
  concealUnowned = false,
): Promise<Map<string, SecretSpare>> {
  const out = new Map<string, SecretSpare>();
  if (rows.length === 0) return out;

  // A card that has no row of its own is left out rather than handed over under a stand-in
  // name, and the caller says what a missing one means.
  //
  // Names are public enough to judge an offer; the art is what stays hidden. Every
  // card referenced by rows the caller is already entitled to see is named, but
  // only the ones they actually hold (or all of them, when concealment is off)
  // get art. That keeps the catalogue enumeration protection intact while still
  // letting a member read "Dragon, mythic" on a face-down tile.
  const faces = await secretFaces(
    rows.map((r) => r.secret_card_id),
    { shown: (id) => !concealUnowned || viewerCardIds.has(id), nameUnshown: true, strict: true },
  );

  for (const row of rows) {
    const face = faces.get(row.secret_card_id)!;
    if (!face.known) continue;
    const owns = viewerCardIds.has(row.secret_card_id);
    out.set(row.id, {
      pullId: row.id,
      // Gated on being shown for the reason on the field: an id attached to a card
      // whose name is being withheld is a handle for counting the catalogue.
      cardId: !concealUnowned || owns ? row.secret_card_id : undefined,
      name: face.name,
      artUrl: face.artUrl,
      // Gated like the art, for a weaker version of the reason `cardId` is: a set
      // on a card whose name is being withheld sorts the unknowns into piles.
      // The name is public enough to judge an offer by; which shelf it came off
      // is not.
      collection: face.collection,
      tier: toSecretTier(row.tier),
      lastCopy: lastCopyIds.has(row.id),
      viewerOwns: owns,
    });
  }
  return out;
}

/**
 * What the person holding the phone already has, as two id sets.
 *
 * Only ever used to decide whether a card on the OTHER side of the table can show
 * its art: a card you already own is nothing to spoil, one you do not renders
 * face-down. Both queries are scoped to the caller's own rows, so this adds no
 * exposure of anybody else's collection. Throws when either cannot be read.
 */
async function viewerHoldings(
  me: string,
): Promise<{ roster: ReadonlySet<string>; secrets: ReadonlySet<string> }> {
  const sb = await adminDb();
  const [{ data: copies, error }, secrets] = await Promise.all([
    sb
      .from("card_copies")
      .select("event_participant_id")
      .eq("participant_id", me)
      .returns<Pick<CardCopyRow, "event_participant_id">[]>(),
    viewerSecretCardIds(me, { strict: true }),
  ]);
  if (error) throw error;
  return {
    roster: new Set(copies.map((r) => r.event_participant_id)),
    secrets,
  };
}

/** What a copy is said to be promised to, and how many offers and listings it really is in. */
type Commitment = { to: CommittedTo; times: number };

/**
 * Which of somebody's own copies are spoken for, by the id of the copy or the pull.
 *
 * The two questions the selling RPCs ask under their lock, asked ahead of the tap, so a receipt
 * can say why a card they still have cannot be sold. Either side of an offer counts there, one
 * somebody else made for a card of theirs included, so either side counts here.
 */
async function committedCopies(me: string): Promise<ReadonlyMap<string, Commitment>> {
  const sb = await adminDb();
  // Two queries a side rather than an `.or(…)`, as in getMyTradeOffers.
  const pending = (side: "proposer_id" | "recipient_id") =>
    sb.from("trade_offers").select("id").eq("status", "pending").eq(side, me);
  const [made, got, listed] = await Promise.all([
    pending("proposer_id"),
    pending("recipient_id"),
    sb
      .from("market_listings")
      .select("card_copy_id, secret_pull_id")
      .eq("seller_id", me)
      .eq("status", "active"),
  ]);
  const error = made.error ?? got.error ?? listed.error;
  if (error) throw error;
  const offers = [...(made.data ?? []), ...(got.data ?? [])].map((o) => o.id);
  const staked = offers.length > 0 ? await readItems(offers) : [];
  const out = new Map<string, Commitment>();
  const mark = (rows: typeof listed.data, to: CommittedTo) => {
    for (const { card_copy_id, secret_pull_id } of rows ?? []) {
      const id = card_copy_id ?? secret_pull_id;
      if (id) out.set(id, { to, times: (out.get(id)?.times ?? 0) + 1 });
    }
  };
  // One copy can be both. Up for sale is said then: it is the one its owner can take back alone,
  // and the one that keeps it off the shelf a second time.
  mark(staked, "offer");
  mark(listed.data, "market");
  return out;
}

/** The columns of a copy the spares listing reads. */
type SpareCopyRow = Pick<
  CardCopyRow,
  | "id"
  | "event_participant_id"
  | "edition"
  | "edition_asserted_by"
  | "source"
  | "acquired_on"
  | "created_at"
>;

/**
 * The league day a pack of theirs minted each of these copies on, by copy.
 *
 * A trade clears the day off the copy, and a copy can be traded away and back again. The mint
 * stays written down in card_mints, and as both rows were made in the one transaction they carry
 * the very same moment: that is what knows a copy again. Only asked where one came by hand.
 */
async function mintDays(participantId: string, copies: readonly SpareCopyRow[]) {
  const days = new Map<string, string>();
  const handed: SpareCopyRow[] = [];
  for (const copy of copies) {
    if (copy.source === "trade" || copy.source === "market") handed.push(copy);
    else if (copy.source === "pull" && copy.acquired_on) days.set(copy.id, copy.acquired_on);
  }
  if (handed.length === 0) return days;
  const sb = await adminDb();
  const { data, error } = await sb
    .from("card_mints")
    .select("event_participant_id, minted_on, created_at")
    .eq("participant_id", participantId)
    .in("event_participant_id", [...new Set(handed.map((c) => c.event_participant_id))]);
  if (error) throw error;
  for (const copy of handed) {
    const mint = data.find(
      (m) =>
        m.event_participant_id === copy.event_participant_id && m.created_at === copy.created_at,
    );
    if (mint) days.set(copy.id, mint.minted_on);
  }
  return days;
}

/**
 * What one member has spare, for composing an offer against.
 *
 * Works for yourself and for a counterparty — see the exception documented at the
 * top of this file. "Two or more copies of the card" for a roster card and "any
 * copy you hold" for a secret are the same two rules `trade_item_is_spare`
 * applies inside the RPC; neither reads `is_duplicate`. Today's pull is
 * included: the daily deal is gated on `pack_opens`, which no trade or sale
 * touches, so a card is a spare the moment it lands (20260930120000).
 */
export const getTradeSpares = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ participantId: zuuid() }).parse(d))
  .handler(async ({ data }): Promise<TradeSpares> => {
    const asker = await requireMember();
    noStore();
    // Blocked cards are your own business only: a counterparty's untradeable
    // copies are collection detail an offer screen has no reason to publish.
    const mine = asker === data.participantId;

    const empty: TradeSpares = {
      participantId: data.participantId,
      ownedRoster: [],
      roster: [],
      secrets: [],
      blocked: [],
    };
    const eventId = await activeEventId();
    if (!eventId) return empty;

    const sb = await adminDb();
    // Constrain to this event's own cards first, exactly as getCardPullCounts and
    // getMyCardStats do, so this can never be used to enumerate another event.
    const { data: eps, error: epsError } = await sb
      .from("event_participants")
      .select("id")
      .eq("event_id", eventId);
    if (epsError) throw epsError;
    const ids = eps.map((r) => r.id);

    // Whole, and not as much of them as one answer holds: a sale tells the database every copy that
    // was said to stay, and one that is missing from here would refuse it each time.
    const [allCopies, held] = await Promise.all([
      ids.length
        ? readAllRowsById<SpareCopyRow>((after) =>
            sb
              .from("card_copies")
              // THE EDITION IS IN THIS RESPONSE, and that is a deliberate widening
              // rather than an oversight: you cannot choose which copy to hand over,
              // or judge which one you are being offered, without seeing the finish
              // on it. The exposure is inherent to per-copy trading.
              //
              // It used to carry a caveat that the value was only a client's claim.
              // It is not, any more — 20260826120000 moved the derivation into
              // `record_card_pulls`, so a `'pull'` copy's finish is Postgres's own.
              // `edition_asserted_by` rides along because dust pays by edition and
              // only for a server-decided one, so the burn affordance has to be able
              // to quote the honest number; `adopt` and commissioner `grant` copies
              // stay `'client'` and pay the flat floor.
              //
              // It stays out of the PUBLIC record either way: see the summary
              // builder in accept_trade_offer.
              .select(
                "id, event_participant_id, edition, edition_asserted_by, source, acquired_on, created_at",
              )
              .eq("participant_id", data.participantId)
              .in("event_participant_id", ids)
              .gt("id", after)
              .order("id")
              .returns<SpareCopyRow[]>(),
          )
        : [],
      // EVERY copy, duplicate or not. A secret you own one of is still yours to
      // give — unlike a roster card there is no public count riding on you keeping
      // one. Which means this query is also where `lastCopy` is worked out, so the
      // tile can say so before somebody hands away their only mythic.
      readAllRowsById((after) =>
        sb
          .from("secret_card_pulls")
          .select("id, secret_card_id, tier")
          .eq("participant_id", data.participantId)
          .gt("id", after)
          .order("id")
          .returns<Pick<SecretPullRow, "id" | "secret_card_id" | "tier">[]>(),
      ),
    ]);

    const perCard = new Map<string, number>();
    for (const r of held) perCard.set(r.secret_card_id, (perCard.get(r.secret_card_id) ?? 0) + 1);
    const lastCopyIds = new Set(
      held.filter((r) => perCard.get(r.secret_card_id) === 1).map((r) => r.id),
    );

    // What the ASKER holds, so a card they have never pulled can be shown
    // face-down on the counterparty's side. Your own list is all yours by
    // definition, so skip the round trip when looking at yourself.
    const viewer = mine
      ? { roster: new Set<string>(), secrets: new Set<string>() }
      : await viewerHoldings(asker);
    // And nobody else's business either way: which of a counterparty's cards are in another
    // offer is that offer's.
    const spokenFor = mine ? await committedCopies(asker) : new Map<string, Commitment>();
    const commitment = (id: string) => {
      const found = spokenFor.get(id);
      return found ? { committed: found.to } : {};
    };
    /** Said of a player's copy only: a secret has no last copy that must stay. */
    const commitments = (id: string) => {
      const { times = 0 } = spokenFor.get(id) ?? {};
      return times > 1 ? { commitments: times } : {};
    };

    const secrets = await hydrateSecrets(
      held,
      lastCopyIds,
      mine ? undefined : viewer.secrets,
      // Somebody else's spares: a card you have never pulled arrives with no
      // name and no art, not merely a flag asking the tile to hide them.
      !mine,
    );
    // Every ledger row points at a card, so a card that did not come back is a short answer.
    if (secrets.size < held.length) throw new Error("Could not read every card");

    // Every copy of a card they hold two or more of. All of them, not "the ones
    // beyond the first": the giver picks which copy to keep, so listing only the
    // worst would quietly take that choice away. The rule that they keep ONE is
    // enforced across the whole offer by trade_leaves_a_copy, not by this list.
    const byCard = new Map<string, SpareCopyRow[]>();
    for (const row of allCopies) {
      const list = byCard.get(row.event_participant_id) ?? [];
      list.push(row);
      byCard.set(row.event_participant_id, list);
    }

    // Everything you hold that the rules keep off the table, with the reason —
    // shown greyed rather than silently dropped, because a missing card reads as
    // a bug and "only copy" reads as a rule.
    const blocked: BlockedSpare[] = mine
      ? [...byCard.values()]
          .filter((list) => list.length === 1)
          .flat()
          .map<BlockedSpare>((r) => ({
            item: {
              kind: "roster",
              copyId: r.id,
              eventParticipantId: r.event_participant_id,
              edition: toEdition(r.edition),
              // Your own card, so nothing to conceal.
              viewerOwns: true,
            },
            reason: "only-copy",
          }))
      : [];

    const today = leagueDay();
    // Yours only: see RosterSpare.pulledOn. A counterparty's list does not say when any
    // of their copies landed.
    const minted = mine ? await mintDays(asker, allCopies) : new Map<string, string>();
    const mintDay = (id: string) => {
      const pulledOn = minted.get(id);
      return pulledOn
        ? { pulledOn, ...(pulledOn === today && { pulledToday: true as const }) }
        : {};
    };
    /** One RosterSpare per copy, whatever the size of the holding it came from. */
    const asSpare = (r: SpareCopyRow) => ({
      copyId: r.id,
      eventParticipantId: r.event_participant_id,
      edition: toEdition(r.edition),
      // Anything that is not literally 'server' is treated as untrusted, the
      // same direction the SQL errs in: a provenance nobody has taught this
      // about should under-promise rather than over-promise a payout.
      assertedBy: r.edition_asserted_by === "server" ? ("server" as const) : ("client" as const),
      viewerOwns: mine || viewer.roster.has(r.event_participant_id),
      ...mintDay(r.id),
      ...commitment(r.id),
      ...commitments(r.id),
    });

    return {
      participantId: data.participantId,
      // Yourself only, exactly like `blocked`: what somebody else holds one of is
      // collection detail an offer screen has no reason to publish. The dust shop
      // re-rolls from this, and a re-roll has no spare rule — the card most worth
      // settling is the one you hold once.
      ownedRoster: mine ? [...byCard.values()].flat().map(asSpare) : [],
      roster: [...byCard.values()]
        .filter((list) => list.length >= 2)
        .flat()
        .map(asSpare),
      secrets: held
        .map((r) => secrets.get(r.id)!)
        .map((sp) => (mine ? { ...sp, viewerOwns: true, ...commitment(sp.pullId) } : sp)),
      blocked,
    };
  });

/** The columns of an offer that a view is made from. */
const OFFER_COLS =
  "id, event_id, proposer_id, recipient_id, status, created_at, resolved_at, staked_count";

/** The cards in a set of offers. Read by the offers' ids, never by anything a phone names. */
async function readItems(offerIds: string[]): Promise<TradeOfferItemRow[]> {
  const sb = await adminDb();
  const { data, error } = await sb
    .from("trade_offer_items")
    .select("id, offer_id, giver_side, kind, card_copy_id, secret_pull_id")
    .in("offer_id", offerIds)
    .returns<TradeOfferItemRow[]>();
  if (error) throw error;
  return data;
}

/**
 * A read that may fail without taking the screen with it.
 *
 * Null is "nobody knows", and never "there is nothing": the offers that needed it say they could
 * not be loaded, and the ones that didn't still open.
 */
async function orUnread<T>(what: string, read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    console.error(`[trades] ${what} failed`, error);
    return null;
  }
}

/**
 * Whose cards these are. An offer outlives its event, and the phone only knows who is in the one
 * that is on, so the names go along.
 */
async function playerNames(ids: string[]): Promise<Map<string, string | undefined>> {
  const sb = await adminDb();
  const { data, error } = await sb
    .from("event_participants")
    .select("id, participant:participants!event_participants_participant_id_fkey(name)")
    .in("id", [...new Set(ids)])
    .returns<{ id: string; participant: { name: string } | null }[]>();
  if (error) throw error;
  return new Map(data.map((p) => [p.id, p.participant?.name]));
}

type OfferedCopy = Extract<TradeItemView, { kind: "roster" }>;

/**
 * Which card each copy is of, whose it is, and the finish on it. Read off the copy rather than
 * stored on the item, so it cannot drift from the row that will actually move — the same reason
 * accept_trade_offer resolves it this way.
 */
async function readCopies(ids: string[]): Promise<Map<string, Omit<OfferedCopy, "viewerOwns">>> {
  if (ids.length === 0) return new Map();
  const sb = await adminDb();
  const { data: rows, error } = await sb
    .from("card_copies")
    .select("id, event_participant_id, edition")
    .in("id", ids)
    .returns<Pick<CardCopyRow, "id" | "event_participant_id" | "edition">[]>();
  if (error) throw error;
  const names = await playerNames(rows.map((r) => r.event_participant_id));
  return new Map(
    rows.flatMap((r) => {
      const name = names.get(r.event_participant_id);
      const copy = {
        kind: "roster" as const,
        copyId: r.id,
        eventParticipantId: r.event_participant_id,
        edition: toEdition(r.edition),
      };
      return name ? [[r.id, { ...copy, name }]] : [];
    }),
  );
}

type StakedPull = Pick<SecretPullRow, "id" | "participant_id" | "secret_card_id" | "tier">;

async function readPulls(
  ids: string[],
  viewerCardIds: ReadonlySet<string>,
): Promise<{ pulls: StakedPull[]; faces: Map<string, SecretSpare> }> {
  if (ids.length === 0) return { pulls: [], faces: new Map() };
  const sb = await adminDb();
  const { data: pulls, error } = await sb
    .from("secret_card_pulls")
    .select("id, participant_id, secret_card_id, tier")
    .in("id", ids)
    .returns<StakedPull[]>();
  if (error) throw error;
  return { pulls, faces: await hydrateSecrets(pulls, undefined, viewerCardIds) };
}

/**
 * How many copies of the prints on the table each of these people holds, keyed by `heldKey`.
 *
 * Only these people and only these prints, so it tells the two parties nothing they cannot see in
 * each other's spares list. Every page of it: a list cut short at PostgREST's cap would call a
 * spare somebody's last copy.
 */
async function readHeld(people: string[], pulls: StakedPull[]): Promise<Map<string, number>> {
  const held = new Map<string, number>();
  const cards = [...new Set(pulls.map((p) => p.secret_card_id))];
  if (cards.length === 0 || people.length === 0) return held;
  const sb = await adminDb();
  const rows = await readAllRows((from, to) =>
    sb
      .from("secret_card_pulls")
      .select("id, participant_id, secret_card_id")
      .in("participant_id", people)
      .in("secret_card_id", cards)
      .order("id")
      .range(from, to)
      .returns<Pick<SecretPullRow, "id" | "participant_id" | "secret_card_id">[]>(),
  );
  for (const r of rows) {
    const key = heldKey(r.participant_id, r.secret_card_id);
    held.set(key, (held.get(key) ?? 0) + 1);
  }
  return held;
}

type Traded = GoneCard & { card: string | undefined };

/**
 * What changed hands in these offers, from the record accept_trade_offer wrote at that moment.
 *
 * The offer's own items point at the copies, and go when a copy is sold or milled. This stays as it
 * was. It is the public feed's row (`trades`), so it has names and nothing that would show a card
 * to somebody who never held it, and the ids in it stay here.
 */
async function readRecords(offerIds: string[]) {
  const sb = await adminDb();
  const { data: rows, error } = await sb
    .from("trades")
    .select("offer_id, proposer_gave, recipient_gave")
    .in("offer_id", offerIds)
    .returns<Pick<TradeRow, "offer_id" | "proposer_gave" | "recipient_gave">[]>();
  if (error) throw error;
  const names = await playerNames(
    rows.flatMap((r) =>
      [...r.proposer_gave, ...r.recipient_gave].flatMap((i) =>
        i.kind === "roster" ? i.eventParticipantId : [],
      ),
    ),
  );
  const said = (items: readonly TradeSummaryItem[]) =>
    items.map((i): Traded =>
      i.kind === "roster"
        ? {
            kind: i.kind,
            card: i.eventParticipantId,
            name: names.get(i.eventParticipantId) ?? "A card",
          }
        : { kind: i.kind, card: i.secretCardId, name: i.name ?? "A secret" },
    );
  return new Map(
    rows.map((r) => [
      r.offer_id,
      { proposer: said(r.proposer_gave), recipient: said(r.recipient_gave) },
    ]),
  );
}

const heldKey = (participantId: string | null, cardId: string | undefined) =>
  `${participantId}:${cardId}`;

/**
 * Turn offer rows plus their items into views, hydrating every card in one pass.
 *
 * A read that fails here fails the offers that needed it, not the inbox. What it may never do is
 * leave a card out in silence: see `TradeOfferView.complete`.
 */
async function toOfferViews(
  offers: TradeOfferRow[],
  items: TradeOfferItemRow[],
  /** The reader, so a card they do not hold can be rendered face-down. */
  me: string,
): Promise<TradeOfferView[]> {
  const viewer = await orUnread("the reader's own cards", viewerHoldings(me));
  const [copies, secrets] = await Promise.all([
    orUnread("copies on the table", readCopies(items.flatMap((i) => i.card_copy_id ?? []))),
    orUnread(
      "prints on the table",
      readPulls(
        items.flatMap((i) => i.secret_pull_id ?? []),
        viewer?.secrets ?? new Set(),
      ),
    ),
  ]);

  // Only what can still be answered needs to know what it would leave behind.
  const pending = offers.filter((o) => o.status === "pending");
  const waiting = new Set(pending.map((o) => o.id));
  const staked = new Set(items.filter((i) => waiting.has(i.offer_id)).map((i) => i.secret_pull_id));
  const held = await orUnread(
    "how many are held",
    readHeld(
      [...new Set(pending.flatMap((o) => [o.proposer_id, o.recipient_id]))],
      (secrets?.pulls ?? []).filter((p) => staked.has(p.id)),
    ),
  );

  // A swap that went through and has lost an item since. Whoever sold a card they got in a trade
  // used to find "Nothing left on this side" on the receipt, as if nothing had come.
  const itemsOf = (offer: TradeOfferRow) => items.filter((i) => i.offer_id === offer.id);
  const short = new Set(
    offers
      .filter((o) => o.status === "accepted" && o.staked_count !== itemsOf(o).length)
      .map((o) => o.id),
  );
  const records =
    short.size > 0
      ? await orUnread("the record of past trades", readRecords([...short]))
      : new Map<string | null, never>();
  /** What was handed over from one side and is not among its items any more. */
  function since(offer: TradeOfferRow, giver: TradeOfferItemRow["giver_side"]): GoneCard[] {
    const there = itemsOf(offer)
      .filter((i) => i.giver_side === giver)
      .map(({ kind, card_copy_id, secret_pull_id }) => ({
        kind,
        card:
          kind === "roster"
            ? copies?.get(card_copy_id ?? "")?.eventParticipantId
            : secrets?.pulls.find((p) => p.id === secret_pull_id)?.secret_card_id,
      }));
    return (records?.get(offer.id)?.[giver] ?? []).flatMap(({ card, kind, name }: Traded) => {
      // One for one, so the second of two copies of a card is still missed. An old record can say
      // no more than "a secret", and then any secret that is still there is taken to be it.
      const at = there.findIndex((t) => t.kind === kind && (card === undefined || t.card === card));
      if (at >= 0) there.splice(at, 1);
      return at >= 0 ? [] : [{ kind, name }];
    });
  }

  /** Null when it is known to be short of a card and nobody can say which. */
  function goneFrom(offer: TradeOfferRow): TradeOfferView["gone"] | null {
    if (!short.has(offer.id)) return undefined;
    if (records === null) return null;
    const gone = {
      proposerGave: since(offer, "proposer"),
      recipientGave: since(offer, "recipient"),
    };
    return gone.proposerGave.length + gone.recipientGave.length > 0 ? gone : undefined;
  }

  /**
   * One item, plus whether this reader is the one it went TO.
   *
   * `received` is the trades half of `withListedSecrets` in market.functions.ts,
   * and it exists for the same reason that one does: `viewerOwns` asks what you
   * hold NOW, so a card you have since TRADED ON went face-down on the one
   * screen whose whole job is to tell you what arrived. Worse, it did so beside
   * the card that LEFT, which the give side draws in full colour — a receipt
   * where your own half is lit and the other half is a deck back.
   *
   * TRADED ON, and not milled or sold, which this flag cannot reach.
   * accept_trade_offer re-parents (UPDATE card_copies SET participant_id), so a
   * card passed along again leaves its trade_offer_items row standing for `view`
   * to find. mill_card_copy and sell_secret_card DELETE the row, and
   * trade_offer_items.card_copy_id / .secret_pull_id are ON DELETE CASCADE, so
   * the item goes with it and `view` is never called. That card is named from the
   * record of the trade instead: see `since` above. Both halves are pinned in
   * tests/db/trades.test.ts.
   *
   * A widening, stated rather than smuggled: a roster card is a face-down slot
   * in the vault and on its player page until you hold a copy, so a receipt for
   * a card you have passed along shows art the rest of the app has gone back to
   * hiding from you. That is the intent — the swap happened and the card was
   * yours — and it takes the set chip with it, which the tile suppresses on a
   * concealed card for the same reason it suppresses the art.
   *
   * Scoped to the RECEIVING side of an ACCEPTED offer, which is what keeps it
   * from becoming an art reveal: declined, cancelled and voided moved nothing,
   * so propose-then-take-it-back is not two taps to see somebody's card.
   */
  function view(item: TradeOfferItemRow, received: boolean): TradeItemView | null {
    if (item.kind === "roster") {
      const copy = copies?.get(item.card_copy_id ?? "");
      return copy
        ? { ...copy, viewerOwns: received || !!viewer?.roster.has(copy.eventParticipantId) }
        : null;
    }
    const secret = secrets?.faces.get(item.secret_pull_id ?? "");
    return secret ? { kind: "secret", ...secret, viewerOwns: received || secret.viewerOwns } : null;
  }

  return offers.map((offer): TradeOfferView => {
    const mine = itemsOf(offer);
    // Which side, if either, landed in the reader's collection when this settled.
    // Only `accepted` moved anything at all.
    const tookFrom: TradeOfferItemRow["giver_side"] | null =
      offer.status !== "accepted" ? null : offer.proposer_id === me ? "recipient" : "proposer";
    const side = (giver: TradeOfferItemRow["giver_side"]) =>
      mine
        .filter((i) => i.giver_side === giver)
        .map((i) => view(i, tookFrom === giver))
        .filter((v): v is TradeItemView => v !== null);
    const gives = side("proposer");
    const gets = side("recipient");

    const head = {
      id: offer.id,
      status: offer.status,
      proposerId: offer.proposer_id,
      recipientId: offer.recipient_id,
      createdAt: offer.created_at,
      resolvedAt: offer.resolved_at,
    };
    const needs = (kind: TradeOfferItemRow["kind"]) => mine.some((i) => i.kind === kind);
    const read =
      viewer !== null &&
      !(needs("roster") && copies === null) &&
      !(needs("secret") && secrets === null);
    // A card whose ledger row has since gone is dropped rather than rendered as a blank. That
    // is history doing what history does, and it is fine only once nobody can say yes to it.
    if (offer.status !== "pending") {
      const gone = read ? goneFrom(offer) : null;
      return {
        ...head,
        complete: gone !== null,
        proposerGives: gives,
        recipientGives: gets,
        ...(gone && { gone }),
      };
    }

    const complete =
      read &&
      !(needs("secret") && held === null) &&
      gives.length > 0 &&
      gets.length > 0 &&
      gives.length + gets.length === mine.length &&
      // Null only on an offer older than the column. Every row it still has is on the screen,
      // and those rows are all that accept_trade_offer moves.
      (offer.staked_count === null || offer.staked_count === mine.length);
    if (!complete) return { ...head, complete, proposerGives: [], recipientGives: [] };

    /** `lastCopy` on a deal: what this one leaves behind, and what comes back counts too. */
    const settle = (list: TradeItemView[], other: TradeItemView[], owner: string) =>
      list.map((item): TradeItemView => {
        if (item.kind !== "secret") return item;
        const same = (l: TradeItemView[]) =>
          l.filter((i) => i.kind === "secret" && i.cardId === item.cardId).length;
        const now = held?.get(heldKey(owner, item.cardId)) ?? 0;
        return { ...item, lastCopy: now - same(list) + same(other) <= 0 };
      });
    return {
      ...head,
      complete,
      proposerGives: settle(gives, gets, offer.proposer_id),
      recipientGives: settle(gets, gives, offer.recipient_id),
    };
  });
}

/** How many resolved offers the history strip carries. Long enough to explain a change. */
const RECENT_LIMIT = 10;

/**
 * Everything the Trading Post screen needs about you: offers waiting on you,
 * offers you are waiting on, and what has been settled lately.
 *
 * The `recent` list is how a decline is ever seen. There is still no push TABLE for
 * one, and there will not be — a ticker would have to be anon-readable to be
 * published, so even a contentless one would broadcast "trade activity happened" to
 * the whole league. What there is now is a broadcast topic, which is not a table and
 * publishes nothing: see nudge.server.ts, and `nudgeTopic` below. Window focus
 * refetching stays the backstop, and party phones lock and unlock constantly.
 *
 * That shelf is ordered by WHEN AN OFFER SETTLED. It used to be ordered by when the
 * offer was made, which answers a different question: an offer proposed on Monday
 * and declined on Friday filed itself under Monday, behind everything made since,
 * and could be pushed off the end of a ten-row list by offers that settled before
 * it did. A decline nobody sees is a decline that never happened.
 */
export const getMyTradeOffers = createServerFn({ method: "GET" }).handler(
  async (): Promise<{
    inbox: TradeOfferView[];
    outbox: TradeOfferView[];
    recent: TradeOfferView[];
    nudgeTopic: string | null;
  }> => {
    const me = await requireMember();
    noStore();
    const sb = await adminDb();

    // Handed out here rather than from a server function of its own. A member
    // cannot derive their own topic — it is HMAC'd with SESSION_SECRET — and this
    // response is already member-guarded, already no-store, and already the exact
    // query the badge reads, so the topic rides along for free.
    const { tradeNudgeTopic } = await import("./nudge.server");
    const nudgeTopic = tradeNudgeTopic(me);

    // Two equality queries a side rather than one `.or(...)`: that filter is built
    // by interpolating a value into PostgREST's expression DSL, which nothing else
    // in this app does, and trade_offers_not_self_ck guarantees no row can come
    // back from both sides. Thirteen people; the round trips cost nothing.
    //
    // Live is unbounded because reality bounds it — an offer is pending only until
    // somebody answers it. Settled is not: a resolved offer is never deleted and
    // composing one is two taps, so one member's history grows for the life of the
    // league. Reading the lot and slicing to ten afterwards was fine for Postgres
    // and is the same shape getMyStall had to be talked out of; the cap belongs in
    // the query. What it protects is the `.in(...)` below, which would otherwise
    // expand every offer anybody had ever made into a PostgREST URL that gets
    // longer every week.
    const live = (col: "proposer_id" | "recipient_id") =>
      sb
        .from("trade_offers")
        .select(OFFER_COLS)
        .eq(col, me)
        .eq("status", "pending")
        // Newest first. This used to fall out of one JS sort across both sides;
        // split per side, each query has to ask, or the carousel opens on
        // whichever row the heap handed back and announces "1 of 3" about it.
        .order("created_at", { ascending: false })
        .returns<TradeOfferRow[]>();
    const settled = (col: "proposer_id" | "recipient_id") =>
      sb
        .from("trade_offers")
        .select(OFFER_COLS)
        .eq(col, me)
        .neq("status", "pending")
        // `nullsFirst` because DESC puts nulls at the TOP in Postgres. Every
        // resolution path sets resolved_at, so this is unreachable — but the
        // column is nullable, and the failure it would buy is a dateless row
        // taking the head of the shelf and pushing a real receipt off the end.
        .order("resolved_at", { ascending: false, nullsFirst: false })
        .limit(RECENT_LIMIT)
        .returns<TradeOfferRow[]>();

    // TWO BATCHES, LIVE FIRST, and the order is load-bearing rather than tidy.
    //
    // Run all four at once and an offer answered mid-request can land in NEITHER
    // list: the settled read reaches Postgres while it is still pending and skips
    // it, the live read arrives after the answer and skips it too, and the offer
    // simply vanishes off the screen until something refetches. Reading live
    // first closes that — whatever settles after the live snapshot is caught by
    // the settled one, and anything caught by both is deduped below.
    //
    // It leaves the mirror case, which is much narrower: an offer put back with
    // Undo inside its sixty seconds, between the two batches, is missed by both
    // for one fetch. That is a tap the person is watching, `undoResolve` calls
    // refreshMine() straight after it, and the next focus refetch closes it
    // regardless — where a decline nobody is watching would sit vanished.
    const [sent, received] = await Promise.all([live("proposer_id"), live("recipient_id")]);
    const [sentDone, receivedDone] = await Promise.all([
      settled("proposer_id"),
      settled("recipient_id"),
    ]);
    for (const r of [sent, received, sentDone, receivedDone]) if (r.error) throw r.error;

    /** Newest resolution first; a row carrying none falls back to when it was made. */
    const settledAt = (o: TradeOfferRow) => o.resolved_at ?? o.created_at;
    // Ten a side, each already sorted, so the top ten of the merge is the true top
    // ten however lopsided the two histories are.
    const resolved = [...(sentDone.data ?? []), ...(receivedDone.data ?? [])]
      .sort((a, b) => settledAt(b).localeCompare(settledAt(a)))
      .slice(0, RECENT_LIMIT);

    // An offer answered between the two batches comes back from both — pending in
    // the earlier read, resolved in the later one — and would draw as a live
    // offer with Accept on it AND as a receipt. The settled read is the later
    // fact, so it wins: the same call getMyStall makes, for the same reason. A
    // receipt one refetch early beats a live offer with a dead Accept on it.
    const done = new Set(resolved.map((o) => o.id));
    const outboxRows = (sent.data ?? []).filter((o) => !done.has(o.id));
    const inboxRows = (received.data ?? []).filter((o) => !done.has(o.id));

    const wanted = [...outboxRows, ...inboxRows, ...resolved];
    if (wanted.length === 0) return { inbox: [], outbox: [], recent: [], nudgeTopic };

    const items = await readItems(wanted.map((o) => o.id));
    const views = await toOfferViews(wanted, items, me);
    const byId = new Map(views.map((v) => [v.id, v]));
    return {
      inbox: inboxRows.map((o) => byId.get(o.id)!),
      outbox: outboxRows.map((o) => byId.get(o.id)!),
      recent: resolved.map((o) => byId.get(o.id)!),
      nudgeTopic,
    };
  },
);

/**
 * Put an offer on the table.
 *
 * The proposer is the token holder, whatever the payload says. Everything else —
 * that the recipient is a real claimed member, that both sides are one to four
 * well-formed items, and that every staked card is a spare its own side actually
 * holds — is checked inside `create_trade_offer`, because the offer and its items
 * span two tables and supabase-js has no transactions.
 */
export const createTradeOffer = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        recipientId: zuuid(),
        /** What you are handing over. */
        give: sideSchema,
        /** What you are asking for. */
        want: sideSchema,
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const me = await requireMember();
    const sb = await adminDb();

    const { data: result, error } = await sb.rpc("create_trade_offer", {
      _proposer_id: me,
      _recipient_id: data.recipientId,
      _event_id: sqlNull(await activeEventId()),
      _give: data.give,
      _want: data.want,
    });
    if (error) throw new Error(error.message);

    // Past the RPC, so the recipient is a real reachable member rather than
    // whatever the payload named.
    await nudge(data.recipientId);
    return result as CreateTradeOfferResult;
  });

/**
 * Take an offer. The whole swap happens inside `accept_trade_offer`, under a
 * deterministic participant lock order and a re-validation of every staked card.
 *
 * WHAT THAT RE-VALIDATION CANNOT KNOW is what the person saw. It moves every card in the offer
 * that is still held, and an inbox that lost one on the way to the phone asked about a smaller
 * deal. So the yes comes with the deal it was given to (`offerKeys`), and is checked against
 * the offer as it reads now. A card that will not read, or a list that differs, is no yes: the
 * RPC is not called and the offer stays where it was.
 *
 * The gap between that check and the RPC is safe to leave. A pending offer's items are written
 * once, burning, selling and re-rolling a staked card are refused, and the RPC re-reads under
 * lock whatever is left.
 *
 * `{ ok: false, reason }` is passed through rather than thrown: `resolved` means
 * somebody already answered this one and `voided` means a card had moved on, and
 * both are toasts rather than errors.
 */
export const acceptTradeOffer = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        offerId: zuuid(),
        // Optional so that an app still open from before this rule gets the sentence below
        // rather than a validation dump.
        reviewed: z
          .array(z.string().max(120))
          .max(2 * MAX_PER_SIDE)
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<AcceptTradeAnswer> => {
    const me = await requireMember();
    if (!data.reviewed) throw new Error("Reload the app, then look at this trade again.");
    const sb = await adminDb();

    // Scoped to the token holder as its recipient, so an offer id on its own reads nothing.
    const { data: offer, error: offerError } = await sb
      .from("trade_offers")
      .select(OFFER_COLS)
      .eq("id", data.offerId)
      .eq("recipient_id", me)
      .maybeSingle<TradeOfferRow>();
    if (offerError) throw new Error("Could not read that trade");
    if (!offer) throw new Error("Not your offer");
    if (offer.status !== "pending") {
      return { ok: false, reason: offer.status === "voided" ? "voided" : "resolved" };
    }

    const items = await orUnread("the offer's cards", readItems([offer.id]));
    const [now] = items ? await toOfferViews([offer], items, me) : [];
    if (!now?.complete) return { ok: false, reason: "incomplete" };
    if (!sameDeal(offerKeys(now), [...data.reviewed].sort())) {
      return { ok: false, reason: "changed" };
    }

    // `_recipient_id` is the token holder. The RPC raises if it is not the offer's
    // recipient, which is what stops anyone accepting an offer aimed at somebody
    // else — the offer id alone proves nothing.
    const { data: result, error } = await sb.rpc("accept_trade_offer", {
      _offer_id: offer.id,
      _recipient_id: me,
    });
    if (error) throw new Error(error.message);

    const accepted = result as AcceptTradeAnswer;
    // Partly redundant and worth keeping anyway: accept also inserts into
    // `trades`, which IS published, so a proposer sitting on /players/trade
    // already hears about it through useTradeFeed. This is what reaches the
    // proposer who is somewhere else in the app.
    if (accepted.ok) await nudge(offer.proposer_id);
    return accepted;
  });

/**
 * Say no. Not an RPC: one UPDATE, guarded on both the actor and the status, is
 * atomic by itself — `WHERE recipient_id = me AND status = 'pending'` cannot
 * decline somebody else's offer or re-resolve a settled one however it races.
 *
 * `.select("id").maybeSingle()` is what tells a no-op apart from a success, since
 * an UPDATE that matches nothing is not an error.
 */
export const declineTradeOffer = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ offerId: zuuid() }).parse(d))
  .handler(async ({ data }) => {
    const me = await requireMember();
    const sb = await adminDb();

    const { data: row, error } = await sb
      .from("trade_offers")
      .update({ status: "declined", resolved_at: new Date().toISOString() })
      .eq("id", data.offerId)
      .eq("recipient_id", me)
      .eq("status", "pending")
      // `proposer_id` comes back so the nudge has somebody to poke. The same
      // UPDATE that decides whether this was a no-op also names the counterparty,
      // which is one round trip rather than two and cannot disagree with itself.
      .select("id, proposer_id")
      .maybeSingle<Pick<TradeOfferRow, "id" | "proposer_id">>();
    if (error) throw error;
    if (!row) return { ok: false as const, reason: "resolved" as const };
    await nudge(row.proposer_id);
    return { ok: true as const };
  });

/** Take your own offer back. Same shape as decline, from the other side. */
export const cancelTradeOffer = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ offerId: zuuid() }).parse(d))
  .handler(async ({ data }) => {
    const me = await requireMember();
    const sb = await adminDb();

    const { data: row, error } = await sb
      .from("trade_offers")
      .update({ status: "cancelled", resolved_at: new Date().toISOString() })
      .eq("id", data.offerId)
      .eq("proposer_id", me)
      .eq("status", "pending")
      .select("id, recipient_id")
      .maybeSingle<Pick<TradeOfferRow, "id" | "recipient_id">>();
    if (error) throw error;
    if (!row) return { ok: false as const, reason: "resolved" as const };
    await nudge(row.recipient_id);
    return { ok: true as const };
  });

/**
 * Put a declined or cancelled offer back, for the person who answered it.
 *
 * The Undo behind the toast the two resolutions above raise. Neither of them
 * moved a card, which is the whole reason this is offerable at all — see the
 * migration for the four conditions, all of them enforced under lock inside
 * `reopen_trade_offer` rather than here, because a handler cannot hold one.
 *
 * The actor is the token holder, as everywhere else in this file; the offer id
 * is the only thing the payload gets to name, and the RPC re-derives who was
 * entitled to undo it.
 */
export const reopenTradeOffer = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ offerId: zuuid() }).parse(d))
  .handler(async ({ data }) => {
    const me = await requireMember();
    const sb = await adminDb();

    const { data: result, error } = await sb.rpc("reopen_trade_offer", {
      _offer_id: data.offerId,
      _actor_id: me,
      _within_seconds: TRADE_UNDO_WINDOW_SECONDS,
    });
    if (error) throw new Error(error.message);

    const reopened = result as ReopenTradeOfferResult;
    // Only once it actually went back. The counterparty comes out of the RPC
    // rather than off a second read: their phone was told the offer had gone
    // away and is the one screen that now disagrees with the database.
    if (reopened.ok) await nudge(reopened.counterpartyId);
    return reopened;
  });

/** How many completed trades the feed carries. */
const FEED_LIMIT = 25;

/**
 * The public feed of completed trades.
 *
 * Unguarded, like getEventSocial and getCardPullCounts: `trades` is anon-readable
 * by design and its summaries are public-safe by construction — the redaction
 * happens inside accept_trade_offer, so there is nothing to filter out here and
 * no way for a future edit to this handler to forget to.
 */
export const getTradeFeed = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ eventId: zuuid() }).parse(d))
  .handler(async ({ data }): Promise<TradeFeedEntry[]> => {
    const sb = await adminDb();
    const { data: rows, error } = await sb
      .from("trades")
      .select("id, proposer_id, recipient_id, proposer_gave, recipient_gave, executed_at")
      .eq("event_id", data.eventId)
      .order("executed_at", { ascending: false })
      .limit(FEED_LIMIT)
      .returns<
        Pick<
          TradeRow,
          "id" | "proposer_id" | "recipient_id" | "proposer_gave" | "recipient_gave" | "executed_at"
        >[]
      >();
    if (error) throw error;

    return rows.map((r) => ({
      id: r.id,
      proposerId: r.proposer_id,
      recipientId: r.recipient_id,
      proposerGave: r.proposer_gave,
      recipientGave: r.recipient_gave,
      executedAt: r.executed_at,
    }));
  });
