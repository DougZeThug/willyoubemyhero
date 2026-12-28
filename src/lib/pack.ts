// The pack, as the client sees it.
//
// Composition used to live here too — `packSeed` and `dealPack`, a seeded
// shuffle with the last slot swapped for a card the phone did not hold. The
// deal is Postgres's now (open_pack, via pack.functions.ts): three cards from
// one pool of roster and secrets, owned or not, or whatever a special day asks
// for. What stays here is the shape the server answers with and the small pure
// rules the screen and the vault both need, lifted out of players.pack.tsx so
// they can be tested without a browser and so the e2e suite can build the pack
// it expects.
import type { Edition } from "./card-edition";
import type { CompletedCollection } from "./collection-trophies";
import { leagueTime } from "./league-day";
import type { SecretCardView } from "./secret-cards";

/** An ordinary day's pack. A special day says otherwise in its status. */
export const PACK_SIZE = 3;

/**
 * A roster card in the pack.
 *
 * `edition` is the finish Postgres minted for a member's copy; null when the
 * mint was rationed (the daily cap) or for a guest, who mints nothing until they
 * claim. The reveal treats null as "unknown" — it renders standard and stays
 * quiet — rather than as a standard it can celebrate.
 *
 * `heldBefore` and `editionBefore` are the collection as it stood the moment
 * the pack was dealt, from the server's own ledger. Null for a guest, whose
 * collection the server never sees; the route fills those in from the local
 * store at the tear and persists them on the row, so the ribbon reads the same
 * on every load.
 */
export type PackRosterSlot = {
  kind: "roster";
  /** `event_participants.id`. */
  id: string;
  edition: Edition | null;
  heldBefore: number | null;
  editionBefore: Edition | null;
};

/** A secret in the pack. The view is signed and sized for the stand already. */
export type PackSecretSlot = {
  kind: "secret";
  id: string;
  /**
   * The `secret_card_pulls` row this slot minted — what the pack screen sells
   * when "Sell for N" is tapped. Optional because a slot stored on the phone by
   * an older build never carried it; such a slot simply offers no sale.
   */
  pullId?: string;
  card: SecretCardView;
  /** Already owned. The row is a duplicate; the owned copy may have been upgraded. */
  duplicate: boolean;
  /** The level of the copy already owned, when `duplicate`. */
  tierBefore: string | null;
  /**
   * The set this slot just finished, or null — which is every slot but one in
   * a season. The one place a set SIZE ever reaches a phone, and it only ever
   * describes a set that is already complete.
   */
  completedCollection: CompletedCollection | null;
};

export type PackSlot = PackRosterSlot | PackSecretSlot;

/** What `openPack` answers. */
export type OpenPackResponse =
  | {
      ok: true;
      /** The league day the pack belongs to, `YYYY-MM-DD`. */
      day: string;
      /** False when this call resumed a pack already dealt today. */
      fresh: boolean;
      packsOpened: number;
      cards: PackSlot[];
    }
  | { ok: false; reason: "unavailable" };

/** What `getPackStatus` answers. Note the absence of a set size. */
export type PackStatus = {
  /** Has an identity a pack can be dealt to. False for a stranger. */
  claimed: boolean;
  /** Null when nobody is claimed — the server tells a stranger nothing. */
  day: string | null;
  openedToday: boolean;
  /**
   * Is there anything to deal today?
   *
   * Only ever "there is something", never how much and never what. False for a
   * stranger, and false against a server too old to answer — a missing cue is
   * the safe way to be wrong here, a false one is not.
   */
  dealable: boolean;
  /** How many secrets this identity owns. Never how many exist. */
  secretsOwned: number;
  resetsAt: string | null;
  /**
   * What makes today's pack a special one: how many cards, and its own words for itself.
   *
   * Only ever about today, because a word about tomorrow's would be the surprise gone. All
   * absent on an ordinary day and against a database that has no special days yet.
   */
  packSize?: number;
  title?: string | null;
  line?: string | null;
  /** When it can be opened, while the cards it is made of are not out yet. */
  opensAt?: string | null;
  /** Shut until then, or until somebody adds the card it promises: then there is no `opensAt`. */
  held?: boolean;
};

/** A pack as an issue of something daily: the league's day, and the name it had, if it had one. */
export type PackIssue = { day: string; title: string | null };

/**
 * How many copies of a secret the member holds right now, or null when the
 * secrets query cannot say yet.
 *
 * Null while it is loading or refetching, and after a failed refetch: a duplicate
 * was dealt on top of a copy the member already held, and the answer in the cache
 * may predate the deal or the sale that follows it — a failed refetch leaves exactly
 * that answer in place with nothing in flight. Settled, it is the truth, and a card
 * the list no longer names is a card the member no longer holds.
 */
export function secretHeldNow(args: {
  cards: readonly { id: string; count: number }[] | undefined;
  slotId: string;
  fetching: boolean;
  errored?: boolean;
}): number | null {
  if (!args.cards || args.fetching || args.errored) return null;
  return args.cards.find((c) => c.id === args.slotId)?.count ?? 0;
}

/**
 * How many copies of a roster card the member holds right now, or null when the
 * spares list cannot say yet.
 *
 * `secretHeldNow`'s rule over `ownedRoster`, for the same reason: the pack was dealt
 * as "your Nth copy", and a trade since (the other phone accepting an offer needs
 * nothing from this one) has moved the count under it. Counted off the list rather
 * than `useMyCollection`, whose reveal-time floor pins the count to the deal's.
 */
export function rosterHeldNow(args: {
  spares: { ownedRoster: readonly { eventParticipantId: string }[] } | undefined;
  slotId: string;
  fetching: boolean;
  errored?: boolean;
}): number | null {
  const { spares, slotId, ...settled } = args;
  const count = spares?.ownedRoster.filter((c) => c.eventParticipantId === slotId).length ?? 0;
  return secretHeldNow({ ...settled, slotId, cards: spares && [{ id: slotId, count }] });
}

/**
 * What the vault holds of a slot's card once that slot is sold, or null when
 * nobody can say.
 *
 * From the live holding where the slot has one, and the count recorded at the deal
 * where it has no such thing (`held` absent: a slot built without a live source).
 * A `held` of null is "the vault cannot say yet" and stays unknown rather than
 * borrowing the ribbon's floored count, which is about the pull: quoting it made
 * "You'll still have 1" of a card held once.
 */
export function copiesAfterSale(slot: {
  copies: number | null;
  held?: number | null;
}): number | null {
  const had = slot.held === undefined ? slot.copies : slot.held;
  return had == null ? null : Math.max(0, had - 1);
}

/**
 * Is today's pack still sealed?
 *
 * Extracted so the nav's Pack tab and the vault's button cannot drift: two
 * places drawing the same cue off two copies of the same expression is how one
 * of them quietly starts glowing on a spent day. Leaks nothing — every field is
 * already scoped to whoever is asking, and a stranger with no status is false.
 *
 * `dealable` is the third term, and it is here because the pack is NOT always
 * available: open_pack returns nothing on a day with no roster and no secrets
 * with art, and writes no row, so `openedToday` stays false and the two terms
 * above read that day as a pack waiting to be opened. It was the cue's whole job
 * not to say that.
 */
export function packWaiting(status: PackStatus | null | undefined): boolean {
  return !!status?.claimed && !status.openedToday && Boolean(status.dealable);
}

/**
 * What today's pack is good for, as every button that points at it should put it.
 *
 * Two answers go into it and neither is enough. The phone's own row knows about a pack torn
 * here and half turned; the server knows about one opened on another phone, and about a day
 * with nothing to deal. A locked card used to ask neither, and offered "a pack" to somebody
 * who had just finished theirs.
 */
export type PackStep =
  /** Still coming in. Nothing to press, and nothing claimed. */
  | { kind: "checking" }
  /** Sealed, and there is something in it. `title` is a special pack's own. */
  | { kind: "open"; title?: string | null }
  /** Torn on this phone, with cards still face down. */
  | { kind: "finish"; left: number }
  /** Spent. `elsewhere` when it was opened on another phone: this one can still show it. */
  | { kind: "spent"; elsewhere: boolean }
  /** The server has said there is nothing to deal. */
  | { kind: "none" }
  /** Today's pack is on its way and nothing is spent. `opensAt` when anybody can say when. */
  | { kind: "early"; opensAt: string | null };

/** Is today's pack one that opens later, by itself? A database from before `held` says only when. */
export function packHeld(status: PackStatus | null | undefined): boolean {
  return !!status && !status.openedToday && (!!status.held || !!status.opensAt);
}

/**
 * What stands over a pack that is not open yet, in the words every screen has for it.
 *
 * "Almost" and "early" are only for one with a time. Shut until somebody adds the card it
 * promises, it can be minutes or the whole day, and nobody may be told that it is close.
 */
export function heldHead(opensAt: string | null): { title: string; line: string } {
  return opensAt
    ? { title: "Almost time", line: `Today's pack opens at ${leagueTime(opensAt)}.` }
    : {
        title: "Today's pack is delayed",
        line: "Your draw is safe. We'll keep checking here.",
      };
}

/**
 * What the server said, if it still holds for `today`.
 *
 * Not an answer from before midnight, which is about yesterday's pack. One that is ahead does
 * hold: the server's day turns first on a phone whose clock is behind, and in the moment before
 * this phone has noticed midnight at all.
 */
export function todaysStatus(
  status: PackStatus | null | undefined,
  today: string,
): PackStatus | null {
  return status && (status.day === null || status.day >= today) ? status : null;
}

export function packStep(args: {
  progress: { state: TodayPack["state"] | "loading"; left: number };
  status: PackStatus | null | undefined;
  /** The server has been asked and has not answered. False with nobody to ask about. */
  asking: boolean;
  /** Today, by the league's clock. */
  today: string;
}): PackStep {
  const { progress, status, asking, today } = args;
  if (progress.state === "loading") return { kind: "checking" };
  if (progress.state === "torn") return { kind: "finish", left: progress.left };
  if (progress.state === "done") return { kind: "spent", elsewhere: false };
  const now = todaysStatus(status, today);
  // Sealed here and nobody can say more: a phone that has never opened a pack, or one with no
  // signal. The pack screen asks again as it opens, and has words for both.
  if (!now) return { kind: asking ? "checking" : "open" };
  if (now.openedToday) return { kind: "spent", elsewhere: true };
  if (packHeld(now)) return { kind: "early", opensAt: now.opensAt ?? null };
  if (now.claimed && !now.dealable) return { kind: "none" };
  return now.title ? { kind: "open", title: now.title } : { kind: "open" };
}

/** What stands over the wrapper on the pack screen. `status` is today's, or nothing. */
export function sealedHead(
  step: PackStep,
  status: PackStatus | null,
): { title: string; line: string } {
  if (step.kind === "spent") {
    return {
      title: "Already opened",
      line: "The same cards come out again. Nothing new is drawn.",
    };
  }
  if (step.kind === "early") return heldHead(step.opensAt);
  if (step.kind === "none") {
    return {
      title: "Nothing to rip yet",
      line: "One pack a day, once there are cards to put in it.",
    };
  }
  return {
    title: status?.title ?? "Ready to rip?",
    line: status?.line ?? "One pack a day. This one's yours.",
  };
}

/**
 * Where the ceremony is up to.
 *
 * "opening" is the rip finishing and the cards leaving the pack; "revealing" is
 * the one-card-at-a-time stand; "complete" is the columns. The grid is the
 * destination, never the stage — showing the final layout while cards are still
 * face-down spends the payoff before it is earned.
 */
export type PackStage = "sealed" | "opening" | "revealing" | "complete";

/**
 * Where the ceremony is.
 *
 * The cursor advances only when the user says so — revealing a card does not
 * move it, because a card you have not looked at yet is not a card you are done
 * with. Walking off the end of the stand is what hands over to the columns.
 */
export function packStage(args: {
  torn: boolean;
  /** The opening ceremony is still playing. Its timeline is in pack-ceremony.ts. */
  opening: boolean;
  packSize: number;
  cursor: number;
}): PackStage {
  const { torn, opening, packSize, cursor } = args;
  if (!torn) return "sealed";
  // Behind `torn`, because a tab left open across midnight has its pack
  // re-sealed under it by the day-tick effect, and a ceremony that outlived the
  // pack it was opening must not go on holding the screen.
  if (opening) return "opening";
  return cursor >= packSize ? "complete" : "revealing";
}

/**
 * Tearing the wrapper.
 *
 * Measured as horizontal *travel* from where the finger landed, not as its
 * absolute position: the previous version compared the pointer against the pack's
 * own top edge, which meant a single tap below the threshold opened the pack with
 * no drag at all.
 */
export const TEAR = {
  /**
   * Height of the tear strip, as a fraction of the pack's height. The print puts its gold
   * crimp on the top tenth, so the rip runs along the seam the art has drawn.
   */
  stripH: 0.102,
  /** Travel that counts as a full rip, as a fraction of the pack's width. */
  span: 0.8,
  /** Fraction of that travel which commits the tear. */
  threshold: 0.6,
} as const;

/** A touch that went nowhere and was soon over. It opens the pack, as Enter does. */
export const TAP = { px: 8, ms: 350 } as const;

/** 0..1 across the rip, from the pointer's travel since it landed. */
export function tearProgress(startX: number, x: number, width: number): number {
  if (width <= 0) return 0;
  const p = (x - startX) / (width * TEAR.span);
  return p < 0 ? 0 : p > 1 ? 1 : p;
}

/** How much of today's pack is still face-down, for the vault's Today card. */
export function cardsLeft(args: { slots: number; revealed: number }): number {
  return Math.max(0, args.slots - args.revealed);
}

/** What the vault says about today's pack: sealed, torn open, or spent. */
export type TodayPack = { state: "sealed" } | { state: "torn"; left: number } | { state: "done" };

/**
 * Read a stored pack row as one of three states, from a screen that is not the
 * pack.
 *
 * The match rule is the resume effect's, not a looser one: a row for another
 * day or another identity is not this pack, and a row carrying no identity at
 * all predates per-person packs and counts as a match — so nobody mid-reveal
 * sees the vault call their pack sealed. A row with no `cards` was written
 * before the server dealt packs; it is not today's pack either, and the pack
 * screen will deal (or resume) over it.
 */
export function todayPackState(args: {
  row: {
    dayKey: string;
    cards?: readonly unknown[];
    revealed: readonly number[];
    cursor?: number;
    identity?: string;
  } | null;
  dayKey: string;
  identity: string;
}): TodayPack {
  const { row, dayKey, identity } = args;
  const mine = row?.identity == null || row.identity === identity;
  if (!row || row.dayKey !== dayKey || !mine || !row.cards) return { state: "sealed" };
  if (row.cards.length === 0) return { state: "done" };
  const left = cardsLeft({ slots: row.cards.length, revealed: row.revealed.length });
  return left > 0 ? { state: "torn", left } : { state: "done" };
}

/** An hour in milliseconds, for the countdown below. */
const HOUR_MS = 3_600_000;

/**
 * "Next pack in 6h" — what `PackStatus.resetsAt` is fetched for.
 *
 * Hours are rounded UP, because a countdown that says 5 when 5h 50m remain reads
 * as a promise the clock then breaks. Under the hour it drops to minutes, which
 * is the only range where the difference is worth a phone screen.
 */
export function nextPackLabel(nextPackAt: string | null, now: number): string {
  if (!nextPackAt) return "Next pack tomorrow";
  const at = Date.parse(nextPackAt);
  if (Number.isNaN(at)) return "Next pack tomorrow";
  const ms = at - now;
  if (ms <= 0) return "Next pack any moment now";
  if (ms < HOUR_MS) return `Next pack in ${Math.max(1, Math.ceil(ms / 60_000))}m`;
  return `Next pack in ${Math.ceil(ms / HOUR_MS)}h`;
}

/**
 * Midnight tonight, where this phone is standing, as an ISO instant.
 *
 * The fallback for `resetsAt` being null — which is every device with no actor
 * yet, because the server tells a stranger nothing. The pack genuinely re-seals
 * on the league's midnight, so this is the less accurate of the two answers and
 * only the more available one.
 */
export function nextLocalMidnight(now: number): string {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).toISOString();
}

/** The league's reset when the server has said it, else this device's own midnight. */
export function packResetAt(resetsAt: string | null | undefined, now: number): string {
  return resetsAt ?? nextLocalMidnight(now);
}
