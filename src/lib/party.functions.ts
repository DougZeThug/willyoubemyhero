import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { launchDb } from "./card-launch.server";
import { requireLeagueAdmin } from "./league-admin.server";
import { leagueDay } from "./league-day";
import { noStore } from "./no-store.server";
import type { Party, PartyCheckIn, PartyPromise } from "./party";
import { actorRpcArgs, requireActor } from "./require-auth.server";
import { uuid as zuuid } from "./zod-uuid";

const DAY_MS = 24 * 60 * 60_000;

/**
 * How many cards of a set a pack is sure to find when it opens on `day`, counted as open_pack does.
 *
 * It opens with the first of them (pack_held_for), so one that comes out later that day is not sure.
 * When it cannot be read it is none: a number nobody checked is not one to promise.
 */
async function sureOf(db: SupabaseClient, set: string, day: string): Promise<number> {
  const { data } = await db
    .from("secret_cards")
    .select("goes_live_at")
    .eq("collection", set)
    .eq("active", true)
    .not("art_path", "is", null)
    .gt("weight", 0)
    .returns<{ goes_live_at: string | null }[]>();
  const out = (data ?? [])
    .map((card) => (card.goes_live_at ? Date.parse(card.goes_live_at) : 0))
    .filter((at) => leagueDay(new Date(at)) <= day);
  const opens = Math.max(Date.now(), Math.min(...out));
  return out.filter((at) => at <= opens).length;
}

/**
 * What the next pack that promises cards of this party's set has in it, as it is set up.
 *
 * Asked only for somebody the database has just said is on the list. They are on it whatever comes
 * of this, so nothing that fails here may take that answer from them: they are told less.
 */
async function promiseTo(db: SupabaseClient, code: string): Promise<PartyPromise | null> {
  const party = await db
    .from("party_sets")
    .select("collection")
    // As check_in_to_party reads it.
    .eq("code", code.trim().toUpperCase())
    .maybeSingle<{ collection: string }>();
  if (!party.data) return null;
  const { data: packs } = await db
    .from("special_packs")
    .select("day, card_count, promised_count")
    .eq("promised_set", party.data.collection)
    .gte("day", leagueDay())
    .order("day", { ascending: true })
    .limit(1)
    .returns<{ day: string; card_count: number; promised_count: number }[]>();
  const [next] = packs ?? [];
  if (!next) return null;
  // The day can ask for more than there are. Then the pack holds those there are.
  const promised = Math.min(next.promised_count, await sureOf(db, party.data.collection, next.day));
  return promised > 0 ? { day: next.day, cards: next.card_count, promised } : null;
}

/**
 * The printed code, read by whoever is holding the phone.
 *
 * Asked again it answers the same, so a page that was reloaded or an answer that got lost costs
 * nothing. Who is asking comes from the token alone: a code puts nobody else on the list.
 */
export const checkInToParty = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ pass: z.string().max(64) }).parse(d))
  .handler(async ({ data }): Promise<PartyCheckIn> => {
    const actor = await requireActor("This phone is nobody yet. Reload the page.");
    noStore();
    const db = await launchDb();
    const { data: answer, error } = await db.rpc("check_in_to_party", {
      ...actorRpcArgs(actor),
      _code: data.pass,
    });
    if (error) throw new Error(error.message);
    const res = answer as
      { ok: true; lateCardIds: string[] } | { ok: false; reason: "unknown" | "over" | "claimed" };
    if (res.ok) return { ...res, promise: await promiseTo(db, data.pass).catch(() => null) };
    // This guest became a player a moment ago, and the phone is about to know. Nothing to say to
    // anybody: the page asks again as that player.
    if (res.reason === "claimed") throw new Error("Still signing you in");
    return { ok: false, reason: res.reason };
  });

type PartyRow = {
  collection: string;
  code: string;
  closes_at: string;
  secret_collections: { label: string } | null;
  party_guests: {
    id: string;
    participant_id: string | null;
    by_hand: boolean;
    arrived_at: string;
  }[];
};

/** The parties there are, for the admin screens alone: a code read here can be used. */
export const getParties = createServerFn({ method: "GET" }).handler(async (): Promise<Party[]> => {
  await requireLeagueAdmin();
  noStore();
  const db = await launchDb();
  const parties = await db
    .from("party_sets")
    .select(
      "collection, code, closes_at, secret_collections(label), party_guests(id, participant_id, by_hand, arrived_at)",
    )
    .order("closes_at", { ascending: false })
    .returns<PartyRow[]>();
  // A database that has never heard of a party has none. Any other failure says nothing about that.
  if (parties.error?.code === "PGRST205") return [];
  if (parties.error) throw new Error(parties.error.message);
  if (parties.data.length === 0) return [];

  const people = await db
    .from("participants")
    .select("id, name")
    .eq("active", true)
    .order("name", { ascending: true })
    .returns<{ id: string; name: string }[]>();
  if (people.error) throw new Error(people.error.message);
  const names = new Map(people.data.map((p) => [p.id, p.name]));

  return parties.data.map((row) => {
    const rows = [...row.party_guests].sort((a, b) => a.arrived_at.localeCompare(b.arrived_at));
    const there = new Set(rows.map((g) => g.participant_id));
    return {
      set: row.collection,
      label: row.secret_collections?.label ?? row.collection,
      code: row.code,
      closesAt: row.closes_at,
      guests: rows.flatMap((g) =>
        g.participant_id
          ? [{ id: g.id, name: names.get(g.participant_id) ?? "Somebody", byHand: g.by_hand }]
          : [],
      ),
      nameless: rows.filter((g) => !g.participant_id).length,
      others: people.data.filter((p) => !there.has(p.id)),
    };
  });
});

const partyOf = (db: SupabaseClient, set: string) =>
  db
    .from("party_sets")
    .select("closes_at")
    .eq("collection", set)
    .maybeSingle<{ closes_at: string }>();

/** For somebody who was there and never scanned. Works long after the code has stopped. */
export const addPartyGuest = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ set: z.string().max(80), participantId: zuuid() }).parse(d))
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    const db = await launchDb();
    const { error } = await db.rpc("add_party_guest", {
      _collection: data.set,
      _participant_id: data.participantId,
      _guest_id: null,
      _by_hand: true,
    });
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/** Off the list. The cards they have already stay theirs. */
export const removePartyGuest = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ id: zuuid() }).parse(d))
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    const db = await launchDb();
    const { error } = await db.from("party_guests").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/** The printed code works for another day: from now if it had stopped, and otherwise on top. */
export const keepPartyOpen = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ set: z.string().max(80) }).parse(d))
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    const db = await launchDb();
    const party = await partyOf(db, data.set);
    if (party.error) throw new Error(party.error.message);
    if (!party.data) throw new Error("That party is gone. Reload the page.");
    const from = Math.max(Date.now(), Date.parse(party.data.closes_at));
    const closesAt = new Date(from + DAY_MS).toISOString();
    const kept = await db
      .from("party_sets")
      .update({ closes_at: closesAt })
      .eq("collection", data.set)
      // Two at once would both add their day to the same time, and one of the days would be lost.
      .eq("closes_at", party.data.closes_at)
      .select("collection");
    if (kept.error) throw new Error(kept.error.message);
    if (kept.data.length === 0) throw new Error("Somebody else just changed it. Reload the page.");
    return { ok: true as const, closesAt };
  });
