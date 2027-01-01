import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isNamedAdminFor, requireAdmin, requireNamedAdmin } from "./require-auth.server";
import { uuid as zuuid } from "./zod-uuid";
import { SECRET_PLACEHOLDER_NAME } from "./secret-visibility.server";
import { adminDb } from "./admin-db.server";
import { readAllRows } from "./paged-read.server";

/**
 * The commissioner's answer to "why can't I see my card in trades?".
 *
 * Everything downstream of the trading post keys off a PARTICIPANT id, while a
 * pack opened before somebody claimed a player is filed against the DEVICE that
 * opened it. Those device-held cards still show in that person's own vault — the
 * vault reads by whichever identity the handset holds — so they look owned and
 * behave unowned, which is the exact shape of every "it's not in my available
 * cards" report. This file makes that split visible and repairable.
 */

export type OwnershipRow = {
  participantId: string;
  name: string;
  isCollector: boolean;
  /** Claimed a paper code or signed into an account — otherwise no offer can reach them. */
  reachable: boolean;
  secrets: number;
  /** Secrets they could stake right now: all of them, today's pull included. */
  tradeableSecrets: number;
  rosterCopies: number;
  /** Copies of cards they hold two or more of — the spares-only rule. */
  tradeableRoster: number;
};

export type StrandedDevice = {
  guestId: string;
  secrets: number;
  packOpens: number;
  /** Streak rungs claimed on this device, still filed against it. */
  milestoneClaims: number;
  firstSeen: string | null;
  lastSeen: string | null;
  /** A signed-in account is attached to this device but has no player of its own. */
  signedIn: boolean;
  /** A few card names, so the commissioner can match it to whoever is complaining. */
  sample: string[];
};

/** A card a phone said it held that no recorded pack backs, waiting for a yes or no. */
export type CardRestore = {
  participantId: string;
  eventParticipantId: string;
  playerName: string;
  cardName: string;
};

export type OwnershipAudit = {
  players: OwnershipRow[];
  stranded: StrandedDevice[];
  restores: CardRestore[];
  /** Whether this admin may move or restore cards, or only look. */
  canRepair: boolean;
};

type PullRow = {
  participant_id: string | null;
  guest_id: string | null;
  secret_card_id: string;
  pulled_on: string;
};

/** Secrets, by owner. A row belongs to a player or to a device, never both. */
function tallySecrets(pulls: PullRow[]) {
  const secretsBy = new Map<string, { total: number; tradeable: number }>();
  for (const row of pulls) {
    const key = row.participant_id ?? `guest:${row.guest_id}`;
    if (!row.participant_id && !row.guest_id) continue;
    const cur = secretsBy.get(key) ?? { total: 0, tradeable: 0 };
    cur.total += 1;
    // Every secret is stakeable, today's pull included: the daily deal is
    // gated on pack_opens, which a trade never touches (20260930120000).
    cur.tradeable += 1;
    secretsBy.set(key, cur);
  }
  return secretsBy;
}

/** Roster copies per player, per card. */
function tallyCopies(copies: { participant_id: string; event_participant_id: string }[]) {
  const copiesBy = new Map<string, Map<string, number>>();
  for (const row of copies) {
    const perCard = copiesBy.get(row.participant_id) ?? new Map<string, number>();
    perCard.set(row.event_participant_id, (perCard.get(row.event_participant_id) ?? 0) + 1);
    copiesBy.set(row.participant_id, perCard);
  }
  return copiesBy;
}

/** How many roster copies a player holds, and how many of them clear the "keep one" rule. */
function rosterTotals(perCard: Map<string, number>) {
  let rosterCopies = 0;
  let tradeableRoster = 0;
  for (const count of perCard.values()) {
    rosterCopies += count;
    // The spare of a card held N times is N-1: one copy has to stay home,
    // which is the rule trade_leaves_a_copy enforces on the offer itself.
    if (count >= 2) tradeableRoster += count - 1;
  }
  return { rosterCopies, tradeableRoster };
}

function buildPlayers(
  participants: { id: string; name: string; is_collector: boolean | null }[],
  secretsBy: Map<string, { total: number; tradeable: number }>,
  copiesBy: Map<string, Map<string, number>>,
  claimed: Map<string, string | null>,
  linked: Set<string>,
): OwnershipRow[] {
  return participants.map((p) => {
    const { rosterCopies, tradeableRoster } = rosterTotals(
      copiesBy.get(p.id) ?? new Map<string, number>(),
    );
    const secrets = secretsBy.get(p.id) ?? { total: 0, tradeable: 0 };
    return {
      participantId: p.id,
      name: p.name,
      isCollector: Boolean(p.is_collector),
      reachable: Boolean(claimed.get(p.id)) || linked.has(p.id),
      secrets: secrets.total,
      tradeableSecrets: secrets.tradeable,
      rosterCopies,
      tradeableRoster,
    };
  });
}

/** Rows held by a device (no player), counted per device. */
function countByGuest(rows: { participant_id: string | null; guest_id: string | null }[]) {
  const byGuest = new Map<string, number>();
  for (const row of rows) {
    if (row.participant_id || !row.guest_id) continue;
    byGuest.set(row.guest_id, (byGuest.get(row.guest_id) ?? 0) + 1);
  }
  return byGuest;
}

function buildStranded(
  strandedIds: string[],
  pulls: PullRow[],
  packsByGuest: Map<string, number>,
  rungsByGuest: Map<string, number>,
  accountGuests: Set<string>,
  nameOfCard: Map<string, string>,
): StrandedDevice[] {
  return (
    strandedIds
      .map((guestId) => {
        const rows = pulls.filter((r) => !r.participant_id && r.guest_id === guestId);
        const days = rows.map((r) => r.pulled_on).sort();
        return {
          guestId,
          secrets: rows.length,
          packOpens: packsByGuest.get(guestId) ?? 0,
          milestoneClaims: rungsByGuest.get(guestId) ?? 0,
          firstSeen: days[0] ?? null,
          lastSeen: days[days.length - 1] ?? null,
          signedIn: accountGuests.has(guestId),
          sample: [
            ...new Set(
              rows.map((r) => nameOfCard.get(r.secret_card_id) ?? SECRET_PLACEHOLDER_NAME),
            ),
          ].slice(0, 4),
        };
      })
      // By everything it is holding, not by secrets alone — a device with only
      // packs or only rungs would otherwise sort to the bottom at zero, under
      // every device that has nothing to do with it.
      .sort(
        (a, b) =>
          b.secrets +
          b.packOpens +
          b.milestoneClaims -
          (a.secrets + a.packOpens + a.milestoneClaims),
      )
  );
}

/** This event's restore list, with names the commissioner can read. */
async function cardRestores(eventId: string): Promise<CardRestore[]> {
  const sb = await adminDb();
  const { data: roster, error } = await sb
    .from("event_participants")
    .select("id, participant_id")
    .eq("event_id", eventId);
  if (error) throw error;
  const ids = (roster ?? []).map((r) => r.id);
  if (ids.length === 0) return [];
  const waiting = await readAllRows((from, to) =>
    sb
      .from("card_restore_requests")
      .select("participant_id, event_participant_id")
      .in("event_participant_id", ids)
      .order("participant_id")
      .order("event_participant_id")
      .range(from, to),
  );
  if (waiting.length === 0) return [];
  const playerOfCard = new Map((roster ?? []).map((r) => [r.id, r.participant_id]));
  const people = await sb
    .from("participants")
    .select("id, name")
    .in("id", [
      ...new Set([
        ...waiting.map((w) => w.participant_id),
        ...waiting.map((w) => playerOfCard.get(w.event_participant_id) ?? w.participant_id),
      ]),
    ]);
  if (people.error) throw people.error;
  const nameOf = new Map((people.data ?? []).map((p) => [p.id, p.name]));
  return waiting.map((w) => ({
    participantId: w.participant_id,
    eventParticipantId: w.event_participant_id,
    playerName: nameOf.get(w.participant_id) ?? "Player",
    cardName: nameOf.get(playerOfCard.get(w.event_participant_id) ?? "") ?? "Card",
  }));
}

/** Per-player ownership plus every device holding cards nobody can trade. */
export const getOwnershipAudit = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ eventId: zuuid() }).parse(d))
  .handler(async ({ data }): Promise<OwnershipAudit> => {
    await requireAdmin(data.eventId);
    const sb = await adminDb();

    // Whole-table reads on purpose — a device-held row has no event to scope by
    // — so each is paged past PostgREST's 1000-row cap and throws on error. The
    // audit exists to find what is missing; a silently short read under-reports
    // the very devices it is there to list. Orders are total (a primary key or a
    // unique pair) so offset paging cannot repeat or skip a row.
    const [participants, codes, accounts, pulls, copies, packs, rungs] = await Promise.all([
      readAllRows((from, to) =>
        sb
          .from("participants")
          .select("id, name, is_collector")
          .eq("active", true)
          .order("name")
          .order("id")
          .range(from, to),
      ),
      readAllRows((from, to) =>
        sb
          .from("member_codes")
          .select("participant_id, claimed_at")
          .order("participant_id")
          .range(from, to),
      ),
      readAllRows((from, to) =>
        sb
          .from("account_identities")
          .select("participant_id, guest_id")
          .order("user_id")
          .range(from, to),
      ),
      readAllRows<PullRow>((from, to) =>
        sb
          .from("secret_card_pulls")
          .select("participant_id, guest_id, secret_card_id, pulled_on")
          .order("id")
          .range(from, to)
          .returns<PullRow[]>(),
      ),
      readAllRows<{ participant_id: string; event_participant_id: string }>((from, to) =>
        sb
          .from("card_copies")
          .select("participant_id, event_participant_id")
          .order("id")
          .range(from, to)
          .returns<{ participant_id: string; event_participant_id: string }[]>(),
      ),
      // The third thing a device can be left holding is a streak rung: a
      // guest-held one is a payout this person cannot reach, and the panel is the
      // only place anybody can see one to move it. Packs are read for the same reason.
      readAllRows<{ participant_id: string | null; guest_id: string | null }>((from, to) =>
        sb
          .from("pack_opens")
          .select("participant_id, guest_id")
          .order("opened_on")
          .order("participant_id")
          .order("guest_id")
          .range(from, to)
          .returns<{ participant_id: string | null; guest_id: string | null }[]>(),
      ),
      readAllRows<{ participant_id: string | null; guest_id: string | null }>((from, to) =>
        sb
          .from("streak_milestone_claims")
          .select("participant_id, guest_id")
          .order("id")
          .range(from, to)
          .returns<{ participant_id: string | null; guest_id: string | null }[]>(),
      ),
    ]);

    const claimed = new Map(codes.map((c) => [c.participant_id, c.claimed_at]));
    const linked = new Set(
      accounts.map((a) => a.participant_id).filter((id): id is string => Boolean(id)),
    );
    const accountGuests = new Set(
      accounts.filter((a) => !a.participant_id && a.guest_id).map((a) => a.guest_id as string),
    );

    const players = buildPlayers(
      participants,
      tallySecrets(pulls),
      tallyCopies(copies),
      claimed,
      linked,
    );

    const packsByGuest = countByGuest(packs);
    const rungsByGuest = countByGuest(rungs);

    // Device-held rows: the whole point of the panel.
    //
    // All three tables, not just the secrets. A guest collection moves in three
    // steps and a failure between any two leaves only some of it behind, so
    // "secrets moved, packs did not" is a real state — and while this list was
    // built from secret_card_pulls alone, it was a state with no secrets left to
    // notice it by. The device that most needs finding here was the one the
    // panel could not see.
    const strandedIds = [
      ...new Set([
        ...pulls.filter((r) => !r.participant_id && r.guest_id).map((r) => r.guest_id as string),
        ...packsByGuest.keys(),
        ...rungsByGuest.keys(),
      ]),
    ];

    const cardNames = await readAllRows((from, to) =>
      sb.from("secret_cards").select("id, name").order("id").range(from, to),
    );
    const nameOfCard = new Map(cardNames.map((c) => [c.id, c.name]));

    const stranded = buildStranded(
      strandedIds,
      pulls,
      packsByGuest,
      rungsByGuest,
      accountGuests,
      nameOfCard,
    );

    return {
      players,
      stranded,
      restores: await cardRestores(data.eventId),
      canRepair: await isNamedAdminFor(data.eventId),
    };
  });

/**
 * Move a device's cards onto a player.
 *
 * Reuses the same RPCs the sign-in and claim paths call, rather than hand-written
 * SQL: they already know how to fold duplicates in and how not to hand somebody a
 * second daily pull. Also repairs the account link when the device belongs to a
 * signed-in account that never picked a name, so the person stops being invisible
 * as a trade partner.
 */
export const attachDeviceToPlayer = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ eventId: zuuid(), guestId: zuuid(), participantId: zuuid() }).parse(d),
  )
  .handler(async ({ data }) => {
    await requireNamedAdmin(data.eventId);

    // One statement, because the confirm on the button says "This can't be
    // undone" and meant it: three sequential RPCs plus the account repair could
    // half-apply, and the half where packs moved but their milestone claims did
    // not is the one that pays a milestone a second time.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: res, error } = await supabaseAdmin.rpc("attach_device_to_player", {
      _participant_id: data.participantId,
      _guest_id: data.guestId,
    });
    if (error) throw new Error(error.message);
    const row = (res ?? {}) as { name?: string; secrets?: number };
    return { name: row.name ?? "", secrets: row.secrets ?? 0 };
  });

/** Give back a listed card, or take it off the list for good. */
export const resolveCardRestore = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        eventId: zuuid(),
        participantId: zuuid(),
        eventParticipantId: zuuid(),
        restore: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireNamedAdmin(data.eventId);
    const sb = await adminDb();
    const { data: done, error } = await sb.rpc("resolve_card_restore", {
      _event_id: data.eventId,
      _participant_id: data.participantId,
      _event_participant_id: data.eventParticipantId,
      _restore: data.restore,
    });
    if (error) throw new Error(error.message);
    return { ok: true as const, found: done === true };
  });
