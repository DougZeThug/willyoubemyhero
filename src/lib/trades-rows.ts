// Row and result shapes for the trading tables and RPCs. `Returns: Json` can never
// give a discriminated union, so the RPC results are written by hand; the rows
// are narrowed here where a literal union is wanted.
import type { CompletedCollectionFor } from "./collection-trophies";
import type { TradeOfferStatus, TradeSummaryItem } from "./trades";

export type TradeOfferRow = {
  id: string;
  event_id: string | null;
  proposer_id: string;
  recipient_id: string;
  /** Unconstrained here; the CHECK lives in the migration and TradeOfferStatus mirrors it. */
  status: TradeOfferStatus;
  created_at: string;
  resolved_at: string | null;
  /** How many cards went into it. Null on an offer made before the column existed. */
  staked_count: number | null;
};

export type TradeOfferItemRow = {
  id: string;
  offer_id: string;
  /** Who is GIVING this one up, resolved against the offer's two participants. */
  giver_side: "proposer" | "recipient";
  kind: "roster" | "secret";
  /** Both sides name a specific COPY, which is what makes a finish tradeable. */
  card_copy_id: string | null;
  secret_pull_id: string | null;
};

/**
 * One copy of a roster card. `card_pulls.pull_count` and `.edition` are derived
 * from these rows by `resync_card_pull`, so this is the grain that actually moves
 * in a trade.
 */
export type CardCopyRow = {
  id: string;
  participant_id: string;
  event_participant_id: string;
  /** Unconstrained text, exactly like card_pulls.edition — ids live in card-edition.ts. */
  edition: string;
  /**
   * Who decided this copy's finish. `'server'` means roll_card_edition() did;
   * `'client'` means a phone or a commissioner named it. Only server rows pay by
   * edition when milled — see 20260826120000.
   */
  edition_asserted_by: "client" | "server";
  /** The league day this copy was pulled on. Null once it has been traded. */
  acquired_on: string | null;
  /**
   * How this copy arrived. Append-only vocabulary, mirroring
   * `card_copies_source_ck` — which 20260818192450 widened with 'adopt' and
   * 'grant', and 20260830120000 with 'market' for a copy somebody bought.
   */
  source: "pull" | "trade" | "backfill" | "adopt" | "grant" | "market";
  /** When this copy was minted. Survives a hand-over — see acquired_at. */
  created_at: string;
  /**
   * When this copy entered its CURRENT holder's collection. Restarted on every
   * change of owner by the trigger in 20260905120000, which is what makes it
   * different from created_at on a traded or bought copy.
   */
  acquired_at: string;
};

export type TradeRow = {
  id: string;
  event_id: string | null;
  offer_id: string | null;
  proposer_id: string;
  recipient_id: string;
  /**
   * Public-safe summaries, built only inside accept_trade_offer. Secret items
   * carry their card's id and name and nothing more — this table is anon-readable
   * and published to realtime. See the column comments in the migration.
   */

  proposer_gave: TradeSummaryItem[];
  recipient_gave: TradeSummaryItem[];
  executed_at: string;
};

/** What public.create_trade_offer returns. Every failure path raises instead. */
export type CreateTradeOfferResult = { ok: true; offerId: string };

/**
 * What public.accept_trade_offer returns.
 *
 * The two soft failures are the ones a person can be told about: `resolved` is a
 * double-tap on an offer somebody already answered, `voided` is a staked card
 * that had moved on by the time accept ran. Anything else raises.
 */
export type AcceptTradeOfferResult =
  | {
      ok: true;
      tradeId: string;
      /**
       * Sets this trade finished, for either party — a two-way swap genuinely
       * can complete both at once, which is why this is a list where the pull
       * and grant paths carry a single value. Each entry names its owner,
       * because the person who pressed accept is only one of the two people it
       * can belong to.
       */
      completedCollections: CompletedCollectionFor[];
    }
  | { ok: false; reason: "resolved" | "voided" };

/**
 * What `acceptTradeOffer` answers: the RPC's own answer, or one of two refusals given before it
 * is asked. Neither touches the offer. `incomplete` is a card in it that could not be read,
 * `changed` is an offer that is not the one this person looked at.
 */
export type AcceptTradeAnswer =
  AcceptTradeOfferResult | { ok: false; reason: "incomplete" | "changed" };

/**
 * What public.reopen_trade_offer returns.
 *
 * Three soft failures, and each one is a different sentence worth saying:
 * `resolved` is an offer that is no longer declined or cancelled — a second tap,
 * or the other side having moved on; `expired` is an undo that arrived after the
 * window; `stale` is a staked card that has since been burnt, sold or traded, so
 * putting the offer back would only queue up a void. Anything else raises.
 */
export type ReopenTradeOfferResult =
  { ok: true; counterpartyId: string } | { ok: false; reason: "resolved" | "expired" | "stale" };
