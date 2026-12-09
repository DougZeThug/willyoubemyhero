// The trading RPCs, against real Postgres.
//
// Four properties live here and nowhere else, and each one is invisible to a
// mocked test because each one is a fact about Postgres rather than about our
// code:
//
//  1. A traded roster copy carries its FINISH. That is the whole reason
//     card_copies exists — before it there was only a person-level "best finish
//     ever pulled", so every traded card arrived standard.
//  2. Re-parenting a secret pull marks it granted, so it never reads as the receiver's own pull,
//     and re-parenting a card copy does not trip `card_copies_one_pull_per_day`.
//     Both indexes are partial on a "did this come from a pack" flag, and the
//     accept only survives because it clears that flag on the row it moves.
//  3. The giver's card_pulls row survives every roster transfer, so the row count
//     per card — the public "Packed by N" number — cannot move because of a trade.
//  4. Two accepts racing over one spare produce one winner and one voided offer,
//     rather than a deadlock or two winners.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, IDS, newClient, seedEvent, sql, withSecretRoll, one } from "./helpers";
import { migrationFiles, readMigration } from "./cluster";
import { leagueDay, LEAGUE_TIME_ZONE } from "@/lib/league-day";

afterAll(closeDb);
beforeEach(seedEvent);

/** A past league day, for rows whose day should not matter. */
const PAST_DAY = "2026-01-01";
const OTHER_DAY = "2026-01-02";

type OfferResult = { ok: boolean; offerId: string };
type AcceptResult = { ok: boolean; reason?: string; tradeId?: string };
type ReopenResult = { ok: boolean; reason?: string; counterpartyId?: string };
type Item = { kind: "roster"; cardCopyId: string } | { kind: "secret"; secretPullId: string };

/** A roster item names a COPY now, exactly as a secret item names a ledger row. */
const copy = (cardCopyId: string): Item => ({ kind: "roster", cardCopyId });
const secret = (secretPullId: string): Item => ({ kind: "secret", secretPullId });

async function cardIds(): Promise<string[]> {
  const rows = await sql<{ id: string }>(
    "SELECT id FROM public.event_participants ORDER BY running_order",
  );
  return rows.map((r) => r.id);
}

async function addCard(name: string): Promise<string> {
  const [row] = await sql<{ id: string }>(
    "INSERT INTO public.secret_cards (name, art_path) VALUES ($1, $2) RETURNING id",
    [name, `secrets/${name}/art-1.webp`],
  );
  return row!.id;
}

/** A claimed member. create_trade_offer refuses to send an offer to anyone else. */
async function claim(participantId: string) {
  await sql(
    `INSERT INTO public.member_codes (participant_id, code_salt, code_hash, claimed_at)
     VALUES ($1, 'salt', 'hash', now())
     ON CONFLICT (participant_id) DO UPDATE SET claimed_at = now()`,
    [participantId],
  );
}

/**
 * One copy per entry, in order, then derive the card_pulls row from them.
 *
 * `source = 'backfill'` so `acquired_on` stays null and these never meet
 * card_copies_one_pull_per_day — seeding several copies of one card for one person
 * is the normal case here and would otherwise collide.
 */
async function giveCopies(
  participantId: string,
  ep: string,
  editions: string[],
): Promise<string[]> {
  const ids: string[] = [];
  for (const edition of editions) {
    const [row] = await sql<{ id: string }>(
      `INSERT INTO public.card_copies (participant_id, event_participant_id, edition, source)
       VALUES ($1, $2, $3, 'backfill') RETURNING id`,
      [participantId, ep, edition],
    );
    ids.push(row!.id);
  }
  await sql("SELECT public.resync_card_pull($1, $2)", [participantId, ep]);
  return ids;
}

/** Two copies, the smallest holding that makes one of them a spare. */
const giveRoster = (pid: string, ep: string, count = 2, edition = "standard") =>
  giveCopies(pid, ep, [edition, ...Array(Math.max(0, count - 1)).fill("standard")]);

/**
 * One secret ledger row.
 *
 * `granted` defaults to true so seeding several rows for one person does not
 * collide on the one-per-day index — the same reason the real grant path sets it.
 * Tests that care about the day rule pass it explicitly.
 */
async function giveSecret(
  participantId: string,
  cardId: string,
  over: { duplicate?: boolean; granted?: boolean; day?: string; tier?: string } = {},
): Promise<string> {
  const [row] = await sql<{ id: string }>(
    `INSERT INTO public.secret_card_pulls
       (participant_id, secret_card_id, pulled_on, event_id, is_duplicate, granted, tier)
     VALUES ($1, $2, $3::date, $4, $5, $6, $7) RETURNING id`,
    [
      participantId,
      cardId,
      over.day ?? PAST_DAY,
      IDS.event,
      over.duplicate ?? false,
      over.granted ?? true,
      over.tier ?? "common",
    ],
  );
  return row!.id;
}

async function createOffer(
  proposer: string,
  recipient: string,
  give: Item[],
  want: Item[],
  eventId: string | null = IDS.event,
): Promise<OfferResult> {
  const [row] = await sql<{ create_trade_offer: OfferResult }>(
    "SELECT public.create_trade_offer($1, $2, $3, $4::jsonb, $5::jsonb)",
    [proposer, recipient, eventId, JSON.stringify(give), JSON.stringify(want)],
  );
  return row!.create_trade_offer;
}

async function accept(offerId: string, recipientId: string): Promise<AcceptResult> {
  const [row] = await sql<{ accept_trade_offer: AcceptResult }>(
    "SELECT public.accept_trade_offer($1, $2)",
    [offerId, recipientId],
  );
  return row!.accept_trade_offer;
}

/**
 * Resolve an offer the way the handlers do — one guarded UPDATE, no RPC.
 *
 * Written out here rather than reached for through the server function, because
 * what these tests are about is the state those two writes leave behind for
 * `reopen_trade_offer` to find.
 */
async function settle(offerId: string, status: "declined" | "cancelled", agoSeconds = 0) {
  await sql(
    `UPDATE public.trade_offers
        SET status = $2, resolved_at = now() - make_interval(secs => $3::int)
      WHERE id = $1`,
    [offerId, status, agoSeconds],
  );
}

async function reopen(offerId: string, actorId: string, withinSeconds = 60): Promise<ReopenResult> {
  const [row] = await sql<{ reopen_trade_offer: ReopenResult }>(
    "SELECT public.reopen_trade_offer($1, $2, $3)",
    [offerId, actorId, withinSeconds],
  );
  return row!.reopen_trade_offer;
}

async function pullCount(participantId: string, ep: string): Promise<number | null> {
  const rows = await sql<{ pull_count: number }>(
    "SELECT pull_count FROM public.card_pulls WHERE participant_id = $1 AND event_participant_id = $2",
    [participantId, ep],
  );
  return rows[0]?.pull_count ?? null;
}

/** The derived "best finish you hold" — what the vault renders. */
async function bestFinish(participantId: string, ep: string): Promise<string | null> {
  const rows = await sql<{ edition: string }>(
    "SELECT edition FROM public.card_pulls WHERE participant_id = $1 AND event_participant_id = $2",
    [participantId, ep],
  );
  return rows[0]?.edition ?? null;
}

async function copyRow(id: string) {
  const [row] = await sql<{
    participant_id: string;
    event_participant_id: string;
    edition: string;
    acquired_on: string | null;
    source: string;
  }>("SELECT * FROM public.card_copies WHERE id = $1", [id]);
  return row;
}

async function secretRow(id: string) {
  const [row] = await sql<{
    participant_id: string | null;
    guest_id: string | null;
    secret_card_id: string;
    is_duplicate: boolean;
    granted: boolean;
    pulled_on: string;
    tier: string;
  }>("SELECT * FROM public.secret_card_pulls WHERE id = $1", [id]);
  return row;
}

async function offerStatus(offerId: string): Promise<string> {
  const [row] = await sql<{ status: string }>(
    "SELECT status FROM public.trade_offers WHERE id = $1",
    [offerId],
  );
  return row!.status;
}

/** Alice and Bob, both claimed, each holding two copies of a different roster card. */
async function twoSpares() {
  const [aliceCard, bobCard] = await cardIds();
  await claim(IDS.alice);
  await claim(IDS.bob);
  const aliceCopies = await giveRoster(IDS.alice, aliceCard!, 2);
  const bobCopies = await giveRoster(IDS.bob, bobCard!, 2);
  return { aliceCard, bobCard, aliceCopies, bobCopies };
}

describe("the league day, in two languages", () => {
  it("pins leagueDay() to the zone trade_item_is_spare decides today with", async () => {
    // `America/New_York` is written into the function body in SQL and into
    // LEAGUE_TIME_ZONE in TS. The spare rule no longer reads the date, but the
    // function keeps the zone every daily RPC carries, and client code that asks
    // "which day is it" through leagueDay() has to agree with all of them. Same
    // shape as the tests pinning card-edition.ts and secret-rarity.ts to their
    // SQL ladders.
    const [row] = await sql<{ zone: string; today: string }>(`
      SELECT (SELECT cfg FROM unnest(p.proconfig) AS cfg
               WHERE cfg LIKE 'TimeZone=%' OR cfg LIKE 'timezone=%') AS zone,
             (now() AT TIME ZONE 'America/New_York')::date::text AS today
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'trade_item_is_spare'
    `);
    expect(row!.zone).toBe(`TimeZone=${LEAGUE_TIME_ZONE}`);
    expect(leagueDay()).toBe(row!.today);
  });
});

describe("create_trade_offer", () => {
  it("writes the offer and both sides of the table in one call", async () => {
    const { aliceCopies, bobCopies } = await twoSpares();
    const res = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!)],
      [copy(bobCopies[0]!)],
    );

    expect(res.ok).toBe(true);
    expect(await offerStatus(res.offerId)).toBe("pending");

    const items = await sql<{ giver_side: string; kind: string; card_copy_id: string }>(
      "SELECT giver_side, kind, card_copy_id FROM public.trade_offer_items WHERE offer_id = $1 ORDER BY giver_side",
      [res.offerId],
    );
    expect(items).toEqual([
      { giver_side: "proposer", kind: "roster", card_copy_id: aliceCopies[0] },
      { giver_side: "recipient", kind: "roster", card_copy_id: bobCopies[0] },
    ]);
  });

  it("refuses a trade with yourself", async () => {
    const { aliceCopies } = await twoSpares();
    await expect(
      createOffer(IDS.alice, IDS.alice, [copy(aliceCopies[0]!)], [copy(aliceCopies[1]!)]),
    ).rejects.toThrow(/yourself/i);
  });

  it("refuses an offer to somebody who has not claimed their player", async () => {
    // Carol is on the roster but has no member_codes row, so no device holds a
    // token for her: an offer would sit pending forever with nobody able to
    // decline it.
    const [aliceCard, , carolCard] = await cardIds();
    await claim(IDS.alice);
    const aliceCopies = await giveRoster(IDS.alice, aliceCard!, 2);
    const carolCopies = await giveRoster(IDS.carol, carolCard!, 2);
    await expect(
      createOffer(IDS.alice, IDS.carol, [copy(aliceCopies[0]!)], [copy(carolCopies[0]!)]),
    ).rejects.toThrow(/claimed/i);
  });

  it("allows an offer to somebody who signed in but never redeemed a code", async () => {
    // An account follows a person between phones, so it is at least as good a
    // proof of reachability as a paper code — and this was the real-world bug:
    // a league member with an account and no claim could not be traded with.
    const [aliceCard, , carolCard] = await cardIds();
    await claim(IDS.alice);
    await sql(
      `INSERT INTO public.account_identities (user_id, participant_id)
       VALUES (gen_random_uuid(), $1)`,
      [IDS.carol],
    );
    const aliceCopies = await giveRoster(IDS.alice, aliceCard!, 2);
    const carolCopies = await giveRoster(IDS.carol, carolCard!, 2);
    const res = await createOffer(
      IDS.alice,
      IDS.carol,
      [copy(aliceCopies[0]!)],
      [copy(carolCopies[0]!)],
    );
    expect(res.ok).toBe(true);
  });

  it("refuses an empty side", async () => {
    const { aliceCopies } = await twoSpares();
    await expect(createOffer(IDS.alice, IDS.bob, [copy(aliceCopies[0]!)], [])).rejects.toThrow(
      /one to four/i,
    );
  });

  it("refuses more than four cards on a side", async () => {
    const ids = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    const mine: string[] = [];
    for (const id of ids) mine.push(...(await giveRoster(IDS.alice, id, 2)));
    const theirs = await giveRoster(IDS.bob, ids[0]!, 2);
    // Five items — the length check runs before anything looks at what they name.
    const five = [...mine.slice(0, 5)].map(copy);
    await expect(createOffer(IDS.alice, IDS.bob, five, [copy(theirs[0]!)])).rejects.toThrow(
      /one to four/i,
    );
  });

  it("refuses a copy of a card the giver holds only one of", async () => {
    const { bobCopies } = await twoSpares();
    const [aliceCard] = await cardIds();
    // The whole spares rule: one copy is the copy you keep. Wipe Alice back down
    // to a single copy and it stops being tradeable.
    await sql("DELETE FROM public.card_copies WHERE participant_id = $1", [IDS.alice]);
    const only = await giveCopies(IDS.alice, aliceCard!, ["platinum"]);
    await expect(
      createOffer(IDS.alice, IDS.bob, [copy(only[0]!)], [copy(bobCopies[0]!)]),
    ).rejects.toThrow(/spare/i);
  });

  it("refuses to stake a copy out of somebody else's collection", async () => {
    const { aliceCopies, bobCopies } = await twoSpares();
    // Alice naming one of Bob's copies on HER side of the table. The giver of each
    // item is resolved from the side it sits on, so this is Alice claiming to hold
    // a copy that is in Bob's collection.
    await expect(
      createOffer(IDS.alice, IDS.bob, [copy(bobCopies[0]!)], [copy(aliceCopies[0]!)]),
    ).rejects.toThrow(/spare/i);
  });

  it("accepts a secret copy you only own one of", async () => {
    // THIS USED TO BE REFUSED. A secret you hold one of is yours to give: unlike a
    // roster card there is no public count riding on you keeping one.
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    const only = await giveSecret(IDS.alice, card, { duplicate: false });
    const res = await createOffer(IDS.alice, IDS.bob, [secret(only)], [copy(bobCopies[0]!)]);
    expect(res.ok).toBe(true);
  });

  it("refuses a secret copy belonging to somebody else", async () => {
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    await giveSecret(IDS.bob, card, { duplicate: false });
    const bobsDupe = await giveSecret(IDS.bob, card, { duplicate: true });
    await expect(
      createOffer(IDS.alice, IDS.bob, [secret(bobsDupe)], [copy(bobCopies[0]!)]),
    ).rejects.toThrow(/spare/i);
  });

  it("offers today's own pull the day it lands", async () => {
    // This used to be refused as a daily-limit bypass: the old pull_secret_card
    // read today's un-granted row as the spent slot, and the accept sets
    // granted = true on the row it moves. open_pack keys the day on pack_opens
    // instead — see "cannot deal a second pack" below.
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    await giveSecret(IDS.alice, card, { duplicate: false });
    const { today } = await one<{ today: string }>(
      "SELECT (now() AT TIME ZONE 'America/New_York')::date::text AS today",
    );
    const todays = await giveSecret(IDS.alice, card, {
      duplicate: true,
      granted: false,
      day: today,
    });
    const res = await createOffer(IDS.alice, IDS.bob, [secret(todays)], [copy(bobCopies[0]!)]);
    expect(res.ok).toBe(true);
  });

  it("cannot deal a second pack by trading today's pull away", async () => {
    // THE BYPASS the old rule closed, as a test against the thing that closes it
    // now: open, trade the dealt secret away, open again. The second open must
    // replay the first pack rather than deal a new one.
    const { bobCopies } = await twoSpares();
    await sql(
      `INSERT INTO public.secret_cards (name, art_path, active)
       VALUES ('Pack Secret', 'secrets/pack/art-1.webp', true)`,
    );
    const open = async () => {
      const [row] = await sql<{ open_pack: { cards: { kind: string; pullId: string }[] } }>(
        "SELECT public.open_pack($1, null, null)",
        [IDS.alice],
      );
      return row!.open_pack.cards.find((c) => c.kind === "secret")!;
    };
    const first = await open();
    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [secret(first.pullId)],
      [copy(bobCopies[0]!)],
    );
    expect((await accept(offerId, IDS.bob)).ok).toBe(true);

    const again = await open();
    expect(again.pullId).toBe(first.pullId);
    const [held] = await sql<{ n: number }>(
      "SELECT count(*)::int AS n FROM public.secret_card_pulls WHERE participant_id = $1",
      [IDS.alice],
    );
    expect(held!.n).toBe(0);
  });

  it("lets a secret copy from an earlier day trade too", async () => {
    // No day rule either way: yesterday's duplicate is an ordinary spare.
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    await giveSecret(IDS.alice, card, { duplicate: false });
    const yesterdays = await giveSecret(IDS.alice, card, {
      duplicate: true,
      granted: false,
      day: OTHER_DAY,
    });
    const res = await createOffer(IDS.alice, IDS.bob, [secret(yesterdays)], [copy(bobCopies[0]!)]);
    expect(res.ok).toBe(true);
  });

  it("refuses to stake the same copy twice in one offer", async () => {
    const { aliceCopies, bobCopies } = await twoSpares();
    await expect(
      createOffer(
        IDS.alice,
        IDS.bob,
        [copy(aliceCopies[0]!), copy(aliceCopies[0]!)],
        [copy(bobCopies[0]!)],
      ),
    ).rejects.toThrow();
  });

  it("allows two different copies of the same card in one offer", async () => {
    // The reciprocal, and the reason the index is on the copy rather than the
    // card: trading two of your three Alices is a real thing to want.
    const [aliceCard, bobCard] = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    const mine = await giveCopies(IDS.alice, aliceCard!, ["gold", "bronze", "standard"]);
    const theirs = await giveRoster(IDS.bob, bobCard!, 2);
    const res = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(mine[0]!), copy(mine[1]!)],
      [copy(theirs[0]!)],
    );
    expect(res.ok).toBe(true);
  });

  it("refuses an offer that would empty a card out", async () => {
    // The per-item spare check cannot catch this: each copy passes on its own,
    // because both see the count as it stands before anything has moved. Staking
    // both copies of a two-copy holding would take the giver to zero, delete their
    // card_pulls row, and drop the public "Packed by N" count for that card.
    const { aliceCopies, bobCopies } = await twoSpares();
    await expect(
      createOffer(
        IDS.alice,
        IDS.bob,
        [copy(aliceCopies[0]!), copy(aliceCopies[1]!)],
        [copy(bobCopies[0]!)],
      ),
    ).rejects.toThrow(/keep a copy/i);
  });

  it("allows two of three, which is the same rule one card up", async () => {
    const [aliceCard, bobCard] = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    const mine = await giveCopies(IDS.alice, aliceCard!, ["gold", "bronze", "standard"]);
    const theirs = await giveRoster(IDS.bob, bobCard!, 2);
    const res = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(mine[0]!), copy(mine[1]!)],
      [copy(theirs[0]!)],
    );
    expect(res.ok).toBe(true);
    expect((await accept(res.offerId, IDS.bob)).ok).toBe(true);
    expect(await pullCount(IDS.alice, aliceCard!)).toBe(1);
    expect(await pullCount(IDS.bob, aliceCard!)).toBe(2);
  });

  it("voids at accept time when the giver's spare copies have gone", async () => {
    // Same rule, re-checked under the lock: the offer was legal when composed and
    // is not any more.
    const [aliceCard, bobCard] = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    const mine = await giveCopies(IDS.alice, aliceCard!, ["gold", "bronze", "standard"]);
    const theirs = await giveRoster(IDS.bob, bobCard!, 2);
    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(mine[0]!), copy(mine[1]!)],
      [copy(theirs[0]!)],
    );
    await sql("DELETE FROM public.card_copies WHERE id = $1", [mine[2]]);
    await sql("SELECT public.resync_card_pull($1, $2)", [IDS.alice, aliceCard]);

    expect(await accept(offerId, IDS.bob)).toEqual({ ok: false, reason: "voided" });
    expect(await pullCount(IDS.alice, aliceCard!)).toBe(2);
  });

  it("refuses an item that names neither kind of card", async () => {
    const { bobCopies } = await twoSpares();
    const junk = [{ kind: "roster" }] as unknown as Item[];
    await expect(createOffer(IDS.alice, IDS.bob, junk, [copy(bobCopies[0]!)])).rejects.toThrow(
      /must name/i,
    );
  });

  it("leaves nothing behind when it refuses", async () => {
    const { bobCopies } = await twoSpares();
    const [aliceCard] = await cardIds();
    await sql("DELETE FROM public.card_copies WHERE participant_id = $1", [IDS.alice]);
    const only = await giveCopies(IDS.alice, aliceCard!, ["standard"]);
    await expect(
      createOffer(IDS.alice, IDS.bob, [copy(only[0]!)], [copy(bobCopies[0]!)]),
    ).rejects.toThrow();
    // The offer row is inserted before the spare check raises, so this is really
    // asserting that the raise rolls the whole function back.
    expect(await sql("SELECT count(*)::int AS n FROM public.trade_offers")).toEqual([{ n: 0 }]);
    expect(await sql("SELECT count(*)::int AS n FROM public.trade_offer_items")).toEqual([
      { n: 0 },
    ]);
  });
});

describe("accept_trade_offer — roster cards", () => {
  it("moves a copy without ever deleting the giver's row", async () => {
    const { aliceCard, bobCard, aliceCopies, bobCopies } = await twoSpares();
    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!)],
      [copy(bobCopies[0]!)],
    );

    const res = await accept(offerId, IDS.bob);
    expect(res.ok).toBe(true);

    // Both givers drop to one and KEEP their row. This is the whole reason the
    // spares rule exists: card_pulls_count_positive would refuse to take a row
    // to zero, and a deleted row would move the public "Packed by N" count.
    expect(await pullCount(IDS.alice, aliceCard!)).toBe(1);
    expect(await pullCount(IDS.bob, bobCard!)).toBe(1);
    expect(await pullCount(IDS.bob, aliceCard!)).toBe(1);
    expect(await pullCount(IDS.alice, bobCard!)).toBe(1);
  });

  it("leaves the public packed-by count exactly where it was", async () => {
    const { aliceCard, bobCard, aliceCopies, bobCopies } = await twoSpares();
    const packedBy = async (ep: string) => {
      const [row] = await sql<{ n: number }>(
        "SELECT count(*)::int AS n FROM public.card_pulls WHERE event_participant_id = $1",
        [ep],
      );
      return row!.n;
    };
    // One person holds each card before the trade; two hold each after — which is
    // an honest change, because a second person really does now hold one.
    expect(await packedBy(aliceCard!)).toBe(1);

    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!)],
      [copy(bobCopies[0]!)],
    );
    await accept(offerId, IDS.bob);

    expect(await packedBy(aliceCard!)).toBe(2);
    expect(await packedBy(bobCard!)).toBe(2);
  });

  it("hands over the finish that was on the copy", async () => {
    // THE POINT OF THE WHOLE card_copies TABLE. Before it there was no per-copy
    // finish to move, so a traded platinum arrived standard.
    const [aliceCard, bobCard] = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    const mine = await giveCopies(IDS.alice, aliceCard!, ["platinum", "standard"]);
    const theirs = await giveRoster(IDS.bob, bobCard!, 2);

    const { offerId } = await createOffer(IDS.alice, IDS.bob, [copy(mine[0]!)], [copy(theirs[0]!)]);
    expect((await accept(offerId, IDS.bob)).ok).toBe(true);

    expect((await copyRow(mine[0]!))!.edition).toBe("platinum");
    expect((await copyRow(mine[0]!))!.participant_id).toBe(IDS.bob);
    expect(await bestFinish(IDS.bob, aliceCard!)).toBe("platinum");
  });

  it("demotes the giver to the best finish they still hold", async () => {
    // The one place in the app where card_pulls.edition moves DOWNWARDS. You gave
    // the platinum away; standard is the honest answer.
    const [aliceCard, bobCard] = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    const mine = await giveCopies(IDS.alice, aliceCard!, ["platinum", "standard"]);
    const theirs = await giveRoster(IDS.bob, bobCard!, 2);
    expect(await bestFinish(IDS.alice, aliceCard!)).toBe("platinum");

    const { offerId } = await createOffer(IDS.alice, IDS.bob, [copy(mine[0]!)], [copy(theirs[0]!)]);
    await accept(offerId, IDS.bob);

    expect(await bestFinish(IDS.alice, aliceCard!)).toBe("standard");
  });

  it("lets you trade your best copy and keep a worse one", async () => {
    // Choosing WHICH copy to keep is the point of per-copy. The spare rule only
    // asks that you keep one, not that you keep the good one.
    const [aliceCard, bobCard] = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    const mine = await giveCopies(IDS.alice, aliceCard!, ["gold", "bronze"]);
    const theirs = await giveRoster(IDS.bob, bobCard!, 2);

    const { offerId } = await createOffer(IDS.alice, IDS.bob, [copy(mine[0]!)], [copy(theirs[0]!)]);
    expect((await accept(offerId, IDS.bob)).ok).toBe(true);
    expect(await bestFinish(IDS.alice, aliceCard!)).toBe("bronze");
    expect(await bestFinish(IDS.bob, aliceCard!)).toBe("gold");
  });

  it("does not lower a receiver who already holds something better", async () => {
    const [aliceCard, bobCard] = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    const mine = await giveCopies(IDS.alice, aliceCard!, ["standard", "standard"]);
    await giveCopies(IDS.bob, aliceCard!, ["gold"]);
    const theirs = await giveRoster(IDS.bob, bobCard!, 2);

    const { offerId } = await createOffer(IDS.alice, IDS.bob, [copy(mine[0]!)], [copy(theirs[0]!)]);
    await accept(offerId, IDS.bob);

    // Best across the copies they now hold: gold beats the standard that arrived.
    expect(await bestFinish(IDS.bob, aliceCard!)).toBe("gold");
    expect(await pullCount(IDS.bob, aliceCard!)).toBe(2);
  });

  it("clears the copy's pull day, so it cannot collide with the receiver's own", async () => {
    // The roster twin of `granted = true` on a secret. Both people pulled this
    // card today; without clearing acquired_on the re-parent trips
    // card_copies_one_pull_per_day and the whole accept aborts.
    const [aliceCard, bobCard] = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    const theirs = await giveRoster(IDS.bob, bobCard!, 2);

    // Two real pulls of the same card, on the same league day, one each.
    await sql("SELECT public.record_card_pulls($1, $2::uuid[], $3::text[])", [IDS.alice, [aliceCard], ["gold"]]); // prettier-ignore
    await sql("SELECT public.record_card_pulls($1, $2::uuid[], $3::text[])", [IDS.bob, [aliceCard], ["standard"]]); // prettier-ignore
    // A second copy for Alice so she has a spare at all.
    const spare = await giveCopies(IDS.alice, aliceCard!, ["silver"]);

    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(spare[0]!)],
      [copy(theirs[0]!)],
    );
    expect((await accept(offerId, IDS.bob)).ok).toBe(true);

    const moved = await copyRow(spare[0]!);
    expect(moved!.participant_id).toBe(IDS.bob);
    expect(moved!.acquired_on).toBeNull();
    expect(moved!.source).toBe("trade");
    expect(await pullCount(IDS.bob, aliceCard!)).toBe(2);
  });

  it("moves several cards a side in one swap", async () => {
    const ids = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    const mine: string[] = [];
    for (const id of ids) mine.push((await giveRoster(IDS.alice, id, 2))[0]!);
    const theirs = await giveRoster(IDS.bob, ids[0]!, 2);

    const { offerId } = await createOffer(IDS.alice, IDS.bob, mine.map(copy), [copy(theirs[0]!)]);
    expect((await accept(offerId, IDS.bob)).ok).toBe(true);

    for (const id of ids) expect(await pullCount(IDS.alice, id)).toBe(id === ids[0] ? 2 : 1);
    expect(await pullCount(IDS.bob, ids[0]!)).toBe(2);
    expect(await pullCount(IDS.bob, ids[1]!)).toBe(1);
  });
});

describe("accept_trade_offer — secret cards", () => {
  it("re-parents the copy and marks it granted", async () => {
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    await giveSecret(IDS.alice, card, { duplicate: false });
    const spare = await giveSecret(IDS.alice, card, { duplicate: true, tier: "epic" });

    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [secret(spare)],
      [copy(bobCopies[0]!)],
    );
    expect((await accept(offerId, IDS.bob)).ok).toBe(true);

    const row = await secretRow(spare);
    expect(row!.participant_id).toBe(IDS.bob);
    expect(row!.granted).toBe(true);
    // Bob owned none of this card, so the copy he received IS his ownership row.
    expect(row!.is_duplicate).toBe(false);
    // The tier travels: unlike an edition it is server-rolled, so it is a fact
    // about this copy rather than a claim.
    expect(row!.tier).toBe("epic");

    // And Alice still owns hers — she gave away the duplicate, not the card.
    const [mine] = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.secret_card_pulls
        WHERE participant_id = $1 AND secret_card_id = $2 AND NOT is_duplicate`,
      [IDS.alice, card],
    );
    expect(mine!.n).toBe(1);
  });

  it("arrives as a duplicate when the receiver already owns that card", async () => {
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    await giveSecret(IDS.alice, card, { duplicate: false });
    const spare = await giveSecret(IDS.alice, card, { duplicate: true });
    await giveSecret(IDS.bob, card, { duplicate: false });

    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [secret(spare)],
      [copy(bobCopies[0]!)],
    );
    await accept(offerId, IDS.bob);

    expect((await secretRow(spare))!.is_duplicate).toBe(true);
    // secret_card_pulls_owned_once would have refused a second ownership row, so
    // getting this wrong is an aborted accept rather than a quiet miscount.
    const [row] = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.secret_card_pulls
        WHERE participant_id = $1 AND secret_card_id = $2 AND NOT is_duplicate`,
      [IDS.bob, card],
    );
    expect(row!.n).toBe(1);
  });

  it("hands the receiver ownership when the copy arriving is better than theirs", async () => {
    // The rule every way of adding a copy follows: the better copy owns the card
    // and no level is rewritten. Before 20261007120000 this mythic sat as a
    // duplicate under Bob's common.
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    await giveSecret(IDS.alice, card, { duplicate: false, tier: "common" });
    const mythic = await giveSecret(IDS.alice, card, { duplicate: true, tier: "mythic" });
    const bobs = await giveSecret(IDS.bob, card, { duplicate: false, tier: "common" });

    const { offerId } = await createOffer(IDS.alice, IDS.bob, [secret(mythic)], [copy(bobCopies[0]!)]); // prettier-ignore
    expect((await accept(offerId, IDS.bob)).ok).toBe(true);

    expect(await secretRow(mythic)).toMatchObject({ participant_id: IDS.bob, is_duplicate: false, tier: "mythic" }); // prettier-ignore
    expect(await secretRow(bobs)).toMatchObject({ participant_id: IDS.bob, is_duplicate: true, tier: "common" }); // prettier-ignore
    // The giver kept the copy that owned it, so their side is untouched.
    const alice = await sql<{ tier: string; is_duplicate: boolean }>(
      "SELECT tier, is_duplicate FROM public.secret_card_pulls WHERE participant_id = $1",
      [IDS.alice],
    );
    expect(alice).toEqual([{ tier: "common", is_duplicate: false }]);
  });

  it("leaves a worse copy arriving as the receiver's duplicate", async () => {
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    await giveSecret(IDS.alice, card, { duplicate: false, tier: "common" });
    const spare = await giveSecret(IDS.alice, card, { duplicate: true, tier: "rare" });
    const bobs = await giveSecret(IDS.bob, card, { duplicate: false, tier: "epic" });

    const { offerId } = await createOffer(IDS.alice, IDS.bob, [secret(spare)], [copy(bobCopies[0]!)]); // prettier-ignore
    expect((await accept(offerId, IDS.bob)).ok).toBe(true);

    expect(await secretRow(spare)).toMatchObject({ is_duplicate: true, tier: "rare" });
    expect(await secretRow(bobs)).toMatchObject({ is_duplicate: false, tier: "epic" });
  });

  it("moves ownership off a worse legacy owner without touching the offers that stake either row", async () => {
    // Before 20261007120000 a better copy that arrived by trade stayed a
    // duplicate under a worse owner. The next copy added re-points ownership to
    // the best row. That is a flag flip on an existing holding, so it must not
    // change any level, and an offer is staked on a ROW rather than on the
    // ownership flag — both offers stay standing and still settle.
    const [, bobCard] = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    const bobCopies = await giveRoster(IDS.bob, bobCard!, 3);
    const card = await addCard("Gary the Grill");
    const owner = await giveSecret(IDS.alice, card, { duplicate: false, tier: "common" });
    const better = await giveSecret(IDS.alice, card, { duplicate: true, tier: "mythic" });

    const onOwner = await createOffer(IDS.alice, IDS.bob, [secret(owner)], [copy(bobCopies[0]!)]);
    const onBetter = await createOffer(IDS.alice, IDS.bob, [secret(better)], [copy(bobCopies[1]!)]); // prettier-ignore
    expect(onOwner.ok && onBetter.ok).toBe(true);

    // A worse copy added through the commissioner's grant.
    const { g } = await withSecretRoll("rare", () =>
      one<{ g: { pullId: string; duplicate: boolean } }>(
        "SELECT public.grant_secret_card($1, $2, $3) AS g",
        [IDS.alice, card, IDS.event],
      ),
    );
    expect(g.duplicate).toBe(true);

    expect(await secretRow(owner)).toMatchObject({ tier: "common", is_duplicate: true });
    expect(await secretRow(better)).toMatchObject({ tier: "mythic", is_duplicate: false });
    expect(await secretRow(g.pullId)).toMatchObject({ tier: "rare", is_duplicate: true });
    expect(await offerStatus(onOwner.offerId)).toBe("pending");
    expect(await offerStatus(onBetter.offerId)).toBe("pending");

    // And the offer on the row that now owns the card still accepts.
    expect((await accept(onBetter.offerId, IDS.bob)).ok).toBe(true);
    expect(await secretRow(better)).toMatchObject({ participant_id: IDS.bob, tier: "mythic" });
    // Alice's best remaining copy takes over, and the other offer is untouched.
    expect(await secretRow(g.pullId)).toMatchObject({ participant_id: IDS.alice, is_duplicate: false }); // prettier-ignore
    expect(await offerStatus(onOwner.offerId)).toBe("pending");
  });

  it("turns two copies of one secret into one ownership row and one duplicate", async () => {
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    await giveSecret(IDS.alice, card, { duplicate: false });
    const a = await giveSecret(IDS.alice, card, { duplicate: true });
    const b = await giveSecret(IDS.alice, card, { duplicate: true });

    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [secret(a), secret(b)],
      [copy(bobCopies[0]!)],
    );
    expect((await accept(offerId, IDS.bob)).ok).toBe(true);

    // The loop resolves items in a fixed order, so the first becomes Bob's
    // ownership row and the second sees it and files itself as a duplicate.
    const [row] = await sql<{ owned: number; dupes: number }>(
      `SELECT count(*) FILTER (WHERE NOT is_duplicate)::int AS owned,
              count(*) FILTER (WHERE is_duplicate)::int     AS dupes
         FROM public.secret_card_pulls
        WHERE participant_id = $1 AND secret_card_id = $2`,
      [IDS.bob, card],
    );
    expect(row).toEqual({ owned: 1, dupes: 1 });
  });

  it("still works when both people already pulled on the day the copy was pulled", async () => {
    // THE REGRESSION. secret_card_pulls used to be UNIQUE (participant_id,
    // pulled_on) WHERE NOT granted. Alice's spare and Bob's own pull share a day,
    // so re-parenting without setting granted = true violated it and the whole
    // accept aborted — on every day both of them pulled. The index is gone now
    // that a pack can hold several secrets, but a traded card is still not the
    // receiver's own pull and the accept still says so.
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    const other = await addCard("The Dog");

    await giveSecret(IDS.alice, card, { duplicate: false });
    const spare = await giveSecret(IDS.alice, card, {
      duplicate: true,
      granted: false,
      day: OTHER_DAY,
    });
    // Bob's own daily pull, same league day, also un-granted.
    await giveSecret(IDS.bob, other, { duplicate: false, granted: false, day: OTHER_DAY });

    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [secret(spare)],
      [copy(bobCopies[0]!)],
    );
    expect((await accept(offerId, IDS.bob)).ok).toBe(true);

    const moved = await secretRow(spare);
    expect(moved!.participant_id).toBe(IDS.bob);
    expect(moved!.granted).toBe(true);

    // Bob now holds two rows on the same day, which only granted = true permits.
    const [row] = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.secret_card_pulls
        WHERE participant_id = $1 AND pulled_on = $2::date`,
      [IDS.bob, OTHER_DAY],
    );
    expect(row!.n).toBe(2);
  });

  it("leaves the giver holding none of a card they only had one of", async () => {
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    const only = await giveSecret(IDS.alice, card, { duplicate: false, tier: "mythic" });

    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [secret(only)],
      [copy(bobCopies[0]!)],
    );
    expect((await accept(offerId, IDS.bob)).ok).toBe(true);

    const [mine] = await sql<{ n: number }>(
      "SELECT count(*)::int AS n FROM public.secret_card_pulls WHERE participant_id = $1 AND secret_card_id = $2", // prettier-ignore
      [IDS.alice, card],
    );
    expect(mine!.n).toBe(0);

    // And it is the receiver's outright, at the tier it was rolled at.
    const moved = await secretRow(only);
    expect(moved!.participant_id).toBe(IDS.bob);
    expect(moved!.is_duplicate).toBe(false);
    expect(moved!.tier).toBe("mythic");
  });

  it("promotes a remaining duplicate when the owning row is the one traded", async () => {
    // The reason this needed more than a relaxed condition. `is_duplicate = false`
    // is the "you own this" marker that four different counts read; hand it over
    // while keeping duplicates and the giver becomes an owner of nothing who still
    // has rows — visible in the vault, absent from every count, and eligible to be
    // dealt the same card again as new.
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    const owning = await giveSecret(IDS.alice, card, { duplicate: false, tier: "common" });
    await giveSecret(IDS.alice, card, { duplicate: true, tier: "rare" });
    await giveSecret(IDS.alice, card, { duplicate: true, tier: "legendary" });

    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [secret(owning)],
      [copy(bobCopies[0]!)],
    );
    expect((await accept(offerId, IDS.bob)).ok).toBe(true);

    const rows = await sql<{ tier: string; is_duplicate: boolean }>(
      `SELECT tier, is_duplicate FROM public.secret_card_pulls
        WHERE participant_id = $1 AND secret_card_id = $2 ORDER BY is_duplicate`,
      [IDS.alice, card],
    );
    // Exactly one owning row, and it is the best of what she kept — best-wins, the
    // same rule every other copy question in this app answers with.
    expect(rows.filter((r) => !r.is_duplicate)).toEqual([
      { tier: "legendary", is_duplicate: false },
    ]);
    expect(rows).toHaveLength(2);
  });

  it("does not promote anything when the giver kept their owning row", async () => {
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    await giveSecret(IDS.alice, card, { duplicate: false, tier: "common" });
    const dupe = await giveSecret(IDS.alice, card, { duplicate: true, tier: "mythic" });

    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [secret(dupe)],
      [copy(bobCopies[0]!)],
    );
    await accept(offerId, IDS.bob);

    // Still exactly one owning row, and still the one she had — a promotion here
    // would breach secret_card_pulls_owned_once.
    const rows = await sql<{ tier: string; is_duplicate: boolean }>(
      "SELECT tier, is_duplicate FROM public.secret_card_pulls WHERE participant_id = $1 AND secret_card_id = $2", // prettier-ignore
      [IDS.alice, card],
    );
    expect(rows).toEqual([{ tier: "common", is_duplicate: false }]);
  });

  it("offers today's own pull even as somebody's only copy", async () => {
    // Any copy of a secret trades, and today's is no exception: the daily deal is
    // gated on pack_opens, which a trade does not touch.
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    const { today } = await one<{ today: string }>(
      "SELECT (now() AT TIME ZONE 'America/New_York')::date::text AS today",
    );
    const todays = await giveSecret(IDS.alice, card, {
      duplicate: false,
      granted: false,
      day: today,
    });
    const res = await createOffer(IDS.alice, IDS.bob, [secret(todays)], [copy(bobCopies[0]!)]);
    expect(res.ok).toBe(true);
  });

  it("does not give the giver their daily pull back", async () => {
    // The other side of the granted = true decision: the moved row leaves no
    // un-granted row of Alice's behind. Nothing reads that as a free slot any
    // more — open_pack asks pack_opens — but the row is still Bob's, granted.
    const { bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    await giveSecret(IDS.alice, card, { duplicate: false });
    const spare = await giveSecret(IDS.alice, card, {
      duplicate: true,
      granted: false,
      day: OTHER_DAY,
    });

    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [secret(spare)],
      [copy(bobCopies[0]!)],
    );
    await accept(offerId, IDS.bob);

    const [row] = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.secret_card_pulls
        WHERE participant_id = $1 AND pulled_on = (now() AT TIME ZONE 'America/New_York')::date
          AND NOT granted`,
      [IDS.alice],
    );
    expect(row!.n).toBe(0);
  });
});

describe("accept_trade_offer — lifecycle", () => {
  it("voids rather than raising when a staked card has already moved", async () => {
    const { aliceCard, bobCard, aliceCopies, bobCopies } = await twoSpares();
    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!)],
      [copy(bobCopies[0]!)],
    );
    // Alice's spare evaporates between composing and accepting: her second copy
    // goes, so the one on the table is now the only copy she holds.
    await sql("DELETE FROM public.card_copies WHERE id = $1", [aliceCopies[1]]);
    await sql("SELECT public.resync_card_pull($1, $2)", [IDS.alice, aliceCard]);

    const res = await accept(offerId, IDS.bob);
    expect(res).toEqual({ ok: false, reason: "voided" });

    // Returned rather than raised precisely so this survives: a raise would roll
    // the void back and leave the offer pending, failing again on every retry.
    expect(await offerStatus(offerId)).toBe("voided");

    // And nothing moved.
    expect(await pullCount(IDS.alice, aliceCard!)).toBe(1);
    expect(await pullCount(IDS.bob, aliceCard!)).toBeNull();
    expect(await pullCount(IDS.bob, bobCard!)).toBe(2);
    expect(await sql("SELECT count(*)::int AS n FROM public.trades")).toEqual([{ n: 0 }]);
  });

  it("voids rather than turning a swap into a gift when one side is deleted out", async () => {
    // An item can vanish from under a pending offer with nobody touching the
    // offer: trade_offer_items cascades from card_copies, which cascades from
    // event_participants — so removeParticipantFromEvent on a rostered player
    // empties that side. The per-item re-validation iterates what REMAINS and an
    // empty set passes it vacuously, so without trade_has_both_sides the
    // recipient could accept, hand over their card, and receive nothing.
    const { bobCard, aliceCopies, bobCopies } = await twoSpares();
    const [aliceCard] = await cardIds();
    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!)],
      [copy(bobCopies[0]!)],
    );

    // The real chain, not a hand-deleted item: drop the roster entry.
    await sql("DELETE FROM public.event_participants WHERE id = $1", [aliceCard]);
    const { n } = await one<{ n: number }>(
      "SELECT count(*)::int AS n FROM public.trade_offer_items WHERE offer_id = $1 AND giver_side = 'proposer'", // prettier-ignore
      [offerId],
    );
    expect(n).toBe(0);

    expect(await accept(offerId, IDS.bob)).toEqual({ ok: false, reason: "voided" });
    expect(await offerStatus(offerId)).toBe("voided");
    // Bob kept both of his: nothing moved, and no trade was announced.
    expect(await pullCount(IDS.bob, bobCard!)).toBe(2);
    expect(await sql("SELECT count(*)::int AS n FROM public.trades")).toEqual([{ n: 0 }]);
  });

  it("keeps a settled receipt's item when the card is traded on, and loses it when it is milled", async () => {
    // Which half of "you no longer hold it" a settled receipt can still draw.
    //
    // accept_trade_offer RE-PARENTS (UPDATE card_copies SET participant_id), so a
    // card traded on again leaves its trade_offer_items row standing and the
    // receipt can still name and draw it — which is what the `received` flag in
    // toOfferViews exists to un-conceal.
    //
    // mill_card_copy DELETES the copy, and trade_offer_items.card_copy_id is
    // ON DELETE CASCADE, so the item goes with it and the receipt has nothing
    // left to render on that side at all. No flag can reach a row that is gone.
    // Pinned here because the difference is invisible from the TS side and easy
    // to describe wrongly.
    const { aliceCard, bobCard, aliceCopies, bobCopies } = await twoSpares();
    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!)],
      [copy(bobCopies[0]!)],
    );
    expect(await accept(offerId, IDS.bob)).toMatchObject({ ok: true });

    const itemsLeft = async () => {
      const { n } = await one<{ n: number }>(
        "SELECT count(*)::int AS n FROM public.trade_offer_items WHERE offer_id = $1",
        [offerId],
      );
      return n;
    };
    expect(await itemsLeft()).toBe(2);

    // Bob hands Alice's card straight on to a third party. The row moves; the
    // receipt keeps both its items.
    await claim(IDS.carol);
    await sql("UPDATE public.card_copies SET participant_id = $1 WHERE id = $2", [
      IDS.carol,
      aliceCopies[0],
    ]);
    await sql("SELECT public.resync_card_pull($1, $2)", [IDS.bob, aliceCard]);
    expect(await itemsLeft()).toBe(2);

    // Alice mills what she got instead, and that item is gone from the receipt
    // for good — the strip renders "Nothing left on this side." for that half.
    //
    // Two things the mill needs first, both of which say something: dust ships
    // switched OFF and the RPC answers `disabled` rather than deleting anything,
    // and it refuses `last_copy`, so Alice has to hold a spare of Bob's card
    // before she can destroy the one that arrived. Which sharpens the point —
    // she still holds a copy of that card, `viewerOwns` is still true, and the
    // receipt has lost the item anyway. No flag reaches a row that is gone.
    await sql("UPDATE public.events SET dust_enabled = true");
    await giveRoster(IDS.alice, bobCard!, 1);
    await sql("SELECT public.resync_card_pull($1, $2)", [IDS.alice, bobCard]);
    const [milled] = await sql<{ r: { ok: boolean } }>(
      "SELECT public.mill_card_copy($1, $2) AS r",
      [IDS.alice, bobCopies[0]],
    );
    expect(milled!.r.ok).toBe(true);
    expect(await itemsLeft()).toBe(1);
  });

  it("refuses somebody accepting an offer that is not theirs", async () => {
    const { aliceCopies, bobCopies } = await twoSpares();
    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!)],
      [copy(bobCopies[0]!)],
    );
    // Including the proposer: composing an offer is not accepting it.
    await expect(accept(offerId, IDS.alice)).rejects.toThrow(/not your offer/i);
    await expect(accept(offerId, IDS.carol)).rejects.toThrow(/not your offer/i);
    expect(await offerStatus(offerId)).toBe("pending");
  });

  it("answers a second accept softly rather than trading twice", async () => {
    const { aliceCard, aliceCopies, bobCopies } = await twoSpares();
    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!)],
      [copy(bobCopies[0]!)],
    );
    expect((await accept(offerId, IDS.bob)).ok).toBe(true);

    const again = await accept(offerId, IDS.bob);
    expect(again).toEqual({ ok: false, reason: "resolved" });
    // A double-tap gets a toast, and the cards move once.
    expect(await pullCount(IDS.alice, aliceCard!)).toBe(1);
    expect(await sql("SELECT count(*)::int AS n FROM public.trades")).toEqual([{ n: 1 }]);
  });

  it("names the secret that moved, and still publishes no finish", async () => {
    // THE ASSERTION WHOSE ABSENCE LET THE FEED REGRESS. 20260825000127 widened
    // this deliberately — the league asked to read which secret changed hands —
    // and 20260825120000 re-created accept_trade_offer from a copy that predated
    // it, silently putting "a secret" back. This test asserted the pre-widening
    // shape, so it went green against the revert and nobody noticed.
    //
    // What must still never appear: an edition. `trades` is anon-readable AND
    // realtime-published, and what finish somebody handed over is between the two
    // people in the trade. A name is the whole of the widening — no art path, no
    // tier, and nothing at all about a card nobody has traded.
    const { bobCard, bobCopies } = await twoSpares();
    const card = await addCard("Gary the Grill");
    await giveSecret(IDS.alice, card, { duplicate: false });
    const spare = await giveSecret(IDS.alice, card, { duplicate: true });
    // Make the recipient's staked copy a conspicuous finish, so a leak would show.
    await sql("UPDATE public.card_copies SET edition = 'platinum' WHERE id = $1", [bobCopies[0]]);

    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [secret(spare)],
      [copy(bobCopies[0]!)],
    );
    const res = await accept(offerId, IDS.bob);

    const [row] = await sql<{
      id: string;
      event_id: string;
      proposer_id: string;
      recipient_id: string;
      proposer_gave: unknown[];
      recipient_gave: unknown[];
    }>("SELECT * FROM public.trades WHERE id = $1", [res.tradeId!]);

    expect(row!.proposer_id).toBe(IDS.alice);
    expect(row!.recipient_id).toBe(IDS.bob);
    expect(row!.event_id).toBe(IDS.event);
    expect(row!.proposer_gave).toEqual([
      { kind: "secret", secretCardId: card, name: "Gary the Grill" },
    ]);
    // The CARD, resolved from the copy — and nothing about the copy itself.
    expect(row!.recipient_gave).toEqual([{ kind: "roster", eventParticipantId: bobCard }]);

    const blob = JSON.stringify(row!.proposer_gave) + JSON.stringify(row!.recipient_gave);
    // The pull row's id is not the card's, and it is nobody else's business.
    expect(blob).not.toContain(spare);
    expect(blob).not.toContain("platinum");
    expect(blob).not.toContain("edition");
    expect(blob).not.toContain(bobCopies[0]);
  });

  it("marks the offer accepted and stamps when", async () => {
    const { aliceCopies, bobCopies } = await twoSpares();
    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!)],
      [copy(bobCopies[0]!)],
    );
    await accept(offerId, IDS.bob);
    const [row] = await sql<{ status: string; resolved_at: string | null }>(
      "SELECT status, resolved_at FROM public.trade_offers WHERE id = $1",
      [offerId],
    );
    expect(row!.status).toBe("accepted");
    expect(row!.resolved_at).not.toBeNull();
  });

  it("raises on an offer that does not exist", async () => {
    await expect(accept("00000000-0000-4000-8000-00000000dead", IDS.bob)).rejects.toThrow(
      /not found/i,
    );
  });
});

describe("two accepts racing over one spare", () => {
  it("produces one winner and one voided offer, and no deadlock", async () => {
    // The mirror-image case the least()/greatest() lock order exists for: Alice
    // accepting Bob's offer at the same instant Bob accepts Alice's. Locking
    // "proposer then recipient" would take the same two participant rows in
    // opposite orders in the two transactions, which is a deadlock.
    //
    // Both offers stake the same two copies, so only one can win on the merits
    // too — the loser re-validates under the lock and voids itself.
    const { aliceCard, bobCard, aliceCopies, bobCopies } = await twoSpares();

    const first = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!)],
      [copy(bobCopies[0]!)],
    );
    const second = await createOffer(
      IDS.bob,
      IDS.alice,
      [copy(bobCopies[0]!)],
      [copy(aliceCopies[0]!)],
    );

    const c1 = await newClient();
    const c2 = await newClient();
    try {
      const [r1, r2] = await Promise.all([
        c1.query<{ r: AcceptResult }>("SELECT public.accept_trade_offer($1, $2) AS r", [
          first.offerId,
          IDS.bob,
        ]),
        c2.query<{ r: AcceptResult }>("SELECT public.accept_trade_offer($1, $2) AS r", [
          second.offerId,
          IDS.alice,
        ]),
      ]);

      const outcomes = [r1.rows[0]!.r, r2.rows[0]!.r];
      expect(outcomes.filter((o) => o.ok)).toHaveLength(1);
      // Deterministic either way the race falls: the loser either voids itself
      // on re-validation or finds the winner already voided it, and accept
      // answers 'voided' for both since 20261006130000.
      expect(outcomes.filter((o) => !o.ok && o.reason === "voided")).toHaveLength(1);
    } finally {
      await c1.end();
      await c2.end();
    }

    // Exactly one trade happened, and the copies were spent once.
    expect(await sql("SELECT count(*)::int AS n FROM public.trades")).toEqual([{ n: 1 }]);
    expect(await pullCount(IDS.alice, aliceCard!)).toBe(1);
    expect(await pullCount(IDS.bob, bobCard!)).toBe(1);

    const statuses = await sql<{ status: string }>(
      "SELECT status FROM public.trade_offers ORDER BY status",
    );
    expect(statuses.map((s) => s.status)).toEqual(["accepted", "voided"]);
  });
});

describe("reopen_trade_offer", () => {
  /** Alice offers Bob a spare, Bob says no. The state every case below starts from. */
  async function declined() {
    const { aliceCard, bobCard, aliceCopies, bobCopies } = await twoSpares();
    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!)],
      [copy(bobCopies[0]!)],
    );
    await settle(offerId, "declined");
    return { offerId, aliceCard, bobCard, aliceCopies, bobCopies };
  }

  it("puts a declined offer back for the person who declined it", async () => {
    const { offerId } = await declined();

    expect(await reopen(offerId, IDS.bob)).toEqual({ ok: true, counterpartyId: IDS.alice });
    expect(await offerStatus(offerId)).toBe("pending");
    // A pending offer carries no resolution date, so the reopened one must not
    // either — getMyTradeOffers sorts the recent shelf on it, and a pending offer
    // with a resolved_at would file itself under settled.
    expect(
      await sql("SELECT resolved_at FROM public.trade_offers WHERE id = $1", [offerId]),
    ).toEqual([{ resolved_at: null }]);

    // And it is a real offer again, not just a row that says pending.
    expect(await accept(offerId, IDS.bob)).toMatchObject({ ok: true });
  });

  it("puts a cancelled offer back for the person who pulled it", async () => {
    const { aliceCopies, bobCopies } = await twoSpares();
    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!)],
      [copy(bobCopies[0]!)],
    );
    await settle(offerId, "cancelled");

    expect(await reopen(offerId, IDS.alice)).toEqual({ ok: true, counterpartyId: IDS.bob });
    expect(await offerStatus(offerId)).toBe("pending");
  });

  it("refuses the other side of the same offer", async () => {
    // The direction is the point. Alice must not be able to un-decline an offer
    // Bob declined — that would put her own offer back in his inbox after he had
    // answered it, which is nagging with extra steps.
    const { offerId } = await declined();
    await expect(reopen(offerId, IDS.alice)).rejects.toThrow(/not your offer/i);
    expect(await offerStatus(offerId)).toBe("declined");
  });

  it("refuses somebody who is not in the trade at all", async () => {
    const { offerId } = await declined();
    await expect(reopen(offerId, IDS.carol)).rejects.toThrow(/not your offer/i);
    expect(await offerStatus(offerId)).toBe("declined");
  });

  it("says so rather than raising when the offer has moved on", async () => {
    // Pending, accepted and voided are all somebody else's answer, and none of
    // them is ours to overwrite. A person gets a sentence, not a stack trace.
    const { aliceCopies, bobCopies } = await twoSpares();
    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!)],
      [copy(bobCopies[0]!)],
    );
    expect(await reopen(offerId, IDS.bob)).toEqual({ ok: false, reason: "resolved" });

    await accept(offerId, IDS.bob);
    expect(await reopen(offerId, IDS.bob)).toEqual({ ok: false, reason: "resolved" });
    expect(await offerStatus(offerId)).toBe("accepted");
  });

  it("closes the window", async () => {
    const { offerId } = await declined();
    await settle(offerId, "declined", 61);

    expect(await reopen(offerId, IDS.bob)).toEqual({ ok: false, reason: "expired" });
    expect(await offerStatus(offerId)).toBe("declined");
  });

  it("refuses once a staked card has been spent", async () => {
    // A minute is long enough to go and burn a spare. Putting the offer back
    // with a card that has gone would only queue up a void on the next tap, and
    // spend the other person's attention on a swap that cannot happen.
    const { offerId, aliceCard, aliceCopies } = await declined();
    await sql("DELETE FROM public.card_copies WHERE id = $1", [aliceCopies[1]]);
    await sql("SELECT public.resync_card_pull($1, $2)", [IDS.alice, aliceCard]);

    expect(await reopen(offerId, IDS.bob)).toEqual({ ok: false, reason: "stale" });
    // Left settled rather than voided, which is where this parts company with
    // accept: accept has to void because it is the last chance to stop a
    // half-finished swap. Nothing here is half-finished.
    expect(await offerStatus(offerId)).toBe("declined");
  });

  it("refuses once ONE of several staked cards has gone, with both sides intact", async () => {
    // The case the other three checks all miss, because all three ask about the
    // items that remain. A two-for-two that loses one of Alice's cards still has
    // an item on each side, and every surviving item is still a spare — so
    // without the count it would reopen as a one-for-two, and the next tap would
    // execute a trade neither of them agreed to.
    const [aliceCard, bobCard] = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    // Three of each, so staking two still leaves a copy behind on both sides.
    const aliceCopies = await giveRoster(IDS.alice, aliceCard!, 3);
    const bobCopies = await giveRoster(IDS.bob, bobCard!, 3);
    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!), copy(aliceCopies[1]!)],
      [copy(bobCopies[0]!), copy(bobCopies[1]!)],
    );
    await settle(offerId, "declined");

    // One stake cascades away — what removing a rostered player does — leaving
    // three items and a still-valid-looking offer.
    await sql("DELETE FROM public.card_copies WHERE id = $1", [aliceCopies[0]]);
    await sql("SELECT public.resync_card_pull($1, $2)", [IDS.alice, aliceCard]);
    expect(
      await sql("SELECT count(*)::int AS n FROM public.trade_offer_items WHERE offer_id = $1", [
        offerId,
      ]),
    ).toEqual([{ n: 3 }]);
    // Both sides survive and every remaining card is still a spare, so the three
    // older checks would wave this through on their own.
    expect(await sql("SELECT public.trade_has_both_sides($1) AS ok", [offerId])).toEqual([
      { ok: true },
    ]);

    expect(await reopen(offerId, IDS.bob)).toEqual({ ok: false, reason: "stale" });
    expect(await offerStatus(offerId)).toBe("declined");
  });

  it("counts the stake at creation and never lets it drift downwards", async () => {
    // The baseline the check above rests on, asserted directly: the column is
    // written by a trigger on the items rather than by create_trade_offer, and a
    // cascade must not quietly take it down with the row it deletes.
    const { aliceCopies, bobCopies } = await twoSpares();
    const { offerId } = await createOffer(
      IDS.alice,
      IDS.bob,
      [copy(aliceCopies[0]!)],
      [copy(bobCopies[0]!)],
    );
    expect(
      await sql("SELECT staked_count FROM public.trade_offers WHERE id = $1", [offerId]),
    ).toEqual([{ staked_count: 2 }]);

    await sql("DELETE FROM public.card_copies WHERE id = $1", [aliceCopies[0]]);
    expect(
      await sql("SELECT staked_count FROM public.trade_offers WHERE id = $1", [offerId]),
    ).toEqual([{ staked_count: 2 }]);
  });

  it("refuses once one side has been emptied out from under it", async () => {
    // The trade_has_both_sides case, which cascades rather than being anybody's
    // decision: trade_offer_items follows card_copies, which follows
    // event_participants. An offer put back with one side gone is a gift.
    const { offerId, bobCopies } = await declined();
    await sql("DELETE FROM public.card_copies WHERE id = ANY($1::uuid[])", [bobCopies]);

    expect(await reopen(offerId, IDS.bob)).toEqual({ ok: false, reason: "stale" });
    expect(await offerStatus(offerId)).toBe("declined");
  });

  it("refuses an offer old enough to have no baseline", async () => {
    // What a row that predates the column looks like. Nothing can be recovered
    // about what it was created with, so the undo declines rather than trusting
    // whatever survived — which is the very thing the count exists to doubt.
    const { offerId } = await declined();
    await sql("UPDATE public.trade_offers SET staked_count = NULL WHERE id = $1", [offerId]);

    expect(await reopen(offerId, IDS.bob)).toEqual({ ok: false, reason: "stale" });
    expect(await offerStatus(offerId)).toBe("declined");
  });

  it("raises on an offer that does not exist", async () => {
    await expect(reopen(IDS.outsider, IDS.bob)).rejects.toThrow(/offer not found/i);
  });
});

describe("a card that changes hands takes its stale stakes with it", () => {
  // Stakes name a copy, not a card. accept_trade_offer used to leave every other
  // pending offer naming a moved copy standing, and the destructive RPCs refuse a
  // copy staked on ANY pending offer or active listing — so whoever received the
  // card could not mill, sell, re-roll or list it until somebody else acted.
  // 20261006130000 voids those stakes as the copy moves.
  const REQ = "bbbbbbbb-0000-4000-8000-000000000001";

  async function dustOn() {
    await sql("UPDATE public.events SET dust_enabled = true");
  }

  async function fund(participantId: string, amount: number) {
    await sql(
      "INSERT INTO public.dust_ledger (participant_id, delta, reason) VALUES ($1, $2, 'admin_adjust')",
      [participantId, amount],
    );
  }

  async function listingStatus(id: string): Promise<string> {
    const [row] = await sql<{ status: string }>(
      "SELECT status FROM public.market_listings WHERE id = $1",
      [id],
    );
    return row!.status;
  }

  async function rpc<T = { ok: boolean; reason?: string; listingId?: string }>(
    name: string,
    args: unknown[],
  ): Promise<T> {
    const marks = args.map((_, i) => `$${i + 1}`).join(", ");
    const [row] = await sql<{ r: T }>(`SELECT public.${name}(${marks}) AS r`, args);
    return row!.r;
  }

  /**
   * Alice holds three copies of card A; Bob and Carol, claimed, each hold two of
   * their own card so they have a spare to give back. Carol also holds one more
   * copy of A, so the copy she receives is a spare she is allowed to mill.
   */
  async function seedThree() {
    const [cardA, cardB, cardC] = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    await claim(IDS.carol);
    const alice = await giveRoster(IDS.alice, cardA!, 3);
    const bob = await giveRoster(IDS.bob, cardB!, 2);
    const carol = await giveRoster(IDS.carol, cardC!, 2);
    await giveCopies(IDS.carol, cardA!, ["standard"]);
    return { cardA, alice, bob, carol };
  }

  it("voids the other offer on a traded copy, and the receiver can list, re-roll and mill it", async () => {
    const { alice, bob, carol } = await seedThree();
    const c1 = alice[0];
    const toBob = await createOffer(IDS.alice, IDS.bob, [copy(c1!)], [copy(bob[0]!)]);
    const toCarol = await createOffer(IDS.alice, IDS.carol, [copy(c1!)], [copy(carol[0]!)]);

    expect(await accept(toCarol.offerId, IDS.carol)).toMatchObject({ ok: true });
    expect(await offerStatus(toBob.offerId)).toBe("voided");
    expect(await copyRow(c1!)).toMatchObject({ participant_id: IDS.carol });
    // Bob, tapping Accept on the inbox he rendered before that, is told a card
    // moved on — not that somebody answered the offer.
    expect(await accept(toBob.offerId, IDS.bob)).toEqual({ ok: false, reason: "voided" });

    await dustOn();
    // No 'already_listed', and no 'last_copy' from Alice's dead offer being
    // counted against Carol's commitments.
    const listed = await rpc("list_card_for_dust", [IDS.carol, "roster", c1, null, 10]);
    expect(listed).toMatchObject({ ok: true });
    expect(await rpc("cancel_market_listing", [IDS.carol, listed.listingId])).toMatchObject({
      ok: true,
    });
    await fund(IDS.carol, 50);
    expect(await rpc("reroll_copy_edition", [IDS.carol, c1, REQ])).toMatchObject({ ok: true });
    expect(await rpc("mill_card_copy", [IDS.carol, c1])).toMatchObject({ ok: true });
  });

  it("does the same for a traded secret, which the receiver can then sell", async () => {
    const { bob, carol } = await seedThree();
    const s1 = await giveSecret(IDS.alice, await addCard("Gary the Grill"));
    const toBob = await createOffer(IDS.alice, IDS.bob, [secret(s1)], [copy(bob[0]!)]);
    const toCarol = await createOffer(IDS.alice, IDS.carol, [secret(s1)], [copy(carol[0]!)]);

    expect(await accept(toCarol.offerId, IDS.carol)).toMatchObject({ ok: true });
    expect(await offerStatus(toBob.offerId)).toBe("voided");

    await dustOn();
    const listed = await rpc("list_card_for_dust", [IDS.carol, "secret", null, s1, 10]);
    expect(listed).toMatchObject({ ok: true });
    await rpc("cancel_market_listing", [IDS.carol, listed.listingId]);
    expect(await rpc("sell_secret_card", [IDS.carol, s1])).toMatchObject({ ok: true });
  });

  it("voids the giver's own offers on the copy they gave away, from either side", async () => {
    // Carol gave carol[0] in the accepted trade; an offer Bob made asking Carol
    // for that very copy can never settle now either.
    const { alice, bob, carol } = await seedThree();
    const askCarol = await createOffer(IDS.bob, IDS.carol, [copy(bob[0]!)], [copy(carol[0]!)]);
    const toCarol = await createOffer(IDS.alice, IDS.carol, [copy(alice[0]!)], [copy(carol[0]!)]);

    expect(await accept(toCarol.offerId, IDS.carol)).toMatchObject({ ok: true });
    expect(await offerStatus(askCarol.offerId)).toBe("voided");
  });

  it("takes the giver's active listing of the copy off the shelf, and the receiver can list it", async () => {
    const { alice, carol } = await seedThree();
    const c1 = alice[0];
    await dustOn();
    const mine = await rpc("list_card_for_dust", [IDS.alice, "roster", c1, null, 25]);
    expect(mine).toMatchObject({ ok: true });
    const toCarol = await createOffer(IDS.alice, IDS.carol, [copy(c1!)], [copy(carol[0]!)]);

    expect(await accept(toCarol.offerId, IDS.carol)).toMatchObject({ ok: true });

    expect(await listingStatus(mine.listingId!)).toBe("voided");
    expect(await rpc("list_card_for_dust", [IDS.carol, "roster", c1, null, 30])).toMatchObject({
      ok: true,
    });
  });

  it("leaves an offer or a listing on a DIFFERENT copy of the same card standing", async () => {
    const { alice, bob, carol } = await seedThree();
    const [c1, c2, c3] = alice;
    await dustOn();
    const otherListing = await rpc("list_card_for_dust", [IDS.alice, "roster", c3, null, 25]);
    expect(otherListing).toMatchObject({ ok: true });
    const otherCopy = await createOffer(IDS.alice, IDS.bob, [copy(c2!)], [copy(bob[0]!)]);
    const toCarol = await createOffer(IDS.alice, IDS.carol, [copy(c1!)], [copy(carol[0]!)]);

    expect(await accept(toCarol.offerId, IDS.carol)).toMatchObject({ ok: true });

    expect(await offerStatus(otherCopy.offerId)).toBe("pending");
    expect(await listingStatus(otherListing.listingId!)).toBe("active");
  });

  it("leaves the offer's settled history alone", async () => {
    // Only PENDING offers are touched; a declined one stays declined (reopen
    // still refuses it on its own, because the copy is no longer the giver's).
    const { alice, bob, carol } = await seedThree();
    const c1 = alice[0];
    const declined = await createOffer(IDS.alice, IDS.bob, [copy(c1!)], [copy(bob[0]!)]);
    await settle(declined.offerId, "declined");
    const toCarol = await createOffer(IDS.alice, IDS.carol, [copy(c1!)], [copy(carol[0]!)]);

    expect(await accept(toCarol.offerId, IDS.carol)).toMatchObject({ ok: true });
    expect(await offerStatus(declined.offerId)).toBe("declined");
    expect(await reopen(declined.offerId, IDS.bob)).toEqual({ ok: false, reason: "stale" });
  });

  describe("a copy that stopped being a spare", () => {
    // Giving one copy away can make another copy of the same card the giver's
    // last. A stake on it can never settle, so it goes with the settle too.
    async function aliceWith(copies: number) {
      const [cardA, cardB, cardC] = await cardIds();
      await claim(IDS.alice);
      await claim(IDS.bob);
      await claim(IDS.carol);
      return {
        cardA,
        alice: await giveRoster(IDS.alice, cardA!, copies),
        bob: await giveRoster(IDS.bob, cardB!, 2),
        carol: await giveRoster(IDS.carol, cardC!, 2),
      };
    }

    it("voids the other offer staking the giver's now-last copy, and frees it for a re-roll", async () => {
      const { alice, bob, carol } = await aliceWith(2);
      const [c1, c2] = alice;
      const o1 = await createOffer(IDS.alice, IDS.bob, [copy(c1!)], [copy(bob[0]!)]);
      const o2 = await createOffer(IDS.alice, IDS.carol, [copy(c2!)], [copy(carol[0]!)]);

      expect(await accept(o1.offerId, IDS.bob)).toMatchObject({ ok: true });

      expect(await offerStatus(o2.offerId)).toBe("voided");
      await dustOn();
      await fund(IDS.alice, 50);
      expect(await rpc("reroll_copy_edition", [IDS.alice, c2, REQ])).toMatchObject({ ok: true });
    });

    it("voids an offer asking the giver for their now-last copy too", async () => {
      // Carol wants Alice's c2: the item's giver is Alice either way.
      const { alice, bob, carol } = await aliceWith(2);
      const [c1, c2] = alice;
      const o1 = await createOffer(IDS.alice, IDS.bob, [copy(c1!)], [copy(bob[0]!)]);
      const ask = await createOffer(IDS.carol, IDS.alice, [copy(carol[0]!)], [copy(c2!)]);

      expect(await accept(o1.offerId, IDS.bob)).toMatchObject({ ok: true });
      expect(await offerStatus(ask.offerId)).toBe("voided");
    });

    it("leaves an offer staking a copy that is still a spare", async () => {
      const { alice, bob, carol } = await aliceWith(3);
      const [c1, c2] = alice;
      const o1 = await createOffer(IDS.alice, IDS.bob, [copy(c1!)], [copy(bob[0]!)]);
      const o2 = await createOffer(IDS.alice, IDS.carol, [copy(c2!)], [copy(carol[0]!)]);

      expect(await accept(o1.offerId, IDS.bob)).toMatchObject({ ok: true });
      expect(await offerStatus(o2.offerId)).toBe("pending");
    });

    it("leaves the giver's offers on a different card alone", async () => {
      const { alice, bob, carol } = await aliceWith(2);
      const [, , cardC] = await cardIds();
      const aliceC = await giveCopies(IDS.alice, cardC!, ["standard", "standard"]);
      const otherCard = await createOffer(
        IDS.alice,
        IDS.carol,
        [copy(aliceC[0]!)],
        [copy(carol[0]!)],
      );
      const o1 = await createOffer(IDS.alice, IDS.bob, [copy(alice[0]!)], [copy(bob[0]!)]);

      expect(await accept(o1.offerId, IDS.bob)).toMatchObject({ ok: true });
      expect(await offerStatus(otherCard.offerId)).toBe("pending");
    });

    it("applies to the recipient's side of the accepted offer as well", async () => {
      // Bob gave bob[0] of his card in the accept, leaving bob[1] his last.
      const { alice, bob, carol } = await aliceWith(3);
      const bobsOther = await createOffer(IDS.bob, IDS.carol, [copy(bob[1]!)], [copy(carol[0]!)]);
      const o1 = await createOffer(IDS.alice, IDS.bob, [copy(alice[0]!)], [copy(bob[0]!)]);

      expect(await accept(o1.offerId, IDS.bob)).toMatchObject({ ok: true });
      expect(await offerStatus(bobsOther.offerId)).toBe("voided");
    });

    it("voids an offer staking several still-spare copies that together would now take the last", async () => {
      // Alice holds four; o1 gives one, leaving three. Each of c2, c3 and c4 is
      // still a spare on its own. An offer giving two of them leaves her one and
      // stays; one giving all three leaves none: trade_leaves_a_copy says no.
      const { alice, bob, carol } = await aliceWith(4);
      const [c1, c2, c3, c4] = alice;
      const three = await createOffer(
        IDS.alice,
        IDS.carol,
        [copy(c2!), copy(c3!), copy(c4!)],
        [copy(carol[0]!)],
      );
      const two = await createOffer(
        IDS.alice,
        IDS.carol,
        [copy(c2!), copy(c3!)],
        [copy(carol[0]!)],
      );
      const o1 = await createOffer(IDS.alice, IDS.bob, [copy(c1!)], [copy(bob[0]!)]);

      expect(await accept(o1.offerId, IDS.bob)).toMatchObject({ ok: true });
      expect(await offerStatus(three.offerId)).toBe("voided");
      expect(await offerStatus(two.offerId)).toBe("pending");
    });

    it("takes the giver's listing of their now-last copy off the shelf", async () => {
      const { alice, bob } = await aliceWith(2);
      const [c1, c2] = alice;
      await dustOn();
      const listing = await rpc("list_card_for_dust", [IDS.alice, "roster", c2, null, 25]);
      expect(listing).toMatchObject({ ok: true });
      const o1 = await createOffer(IDS.alice, IDS.bob, [copy(c1!)], [copy(bob[0]!)]);

      expect(await accept(o1.offerId, IDS.bob)).toMatchObject({ ok: true });
      expect(await listingStatus(listing.listingId!)).toBe("voided");
    });

    it("leaves a listing of a copy that is still a spare", async () => {
      const { alice, bob } = await aliceWith(3);
      const [c1, c2] = alice;
      await dustOn();
      const listing = await rpc("list_card_for_dust", [IDS.alice, "roster", c2, null, 25]);
      const o1 = await createOffer(IDS.alice, IDS.bob, [copy(c1!)], [copy(bob[0]!)]);

      expect(await accept(o1.offerId, IDS.bob)).toMatchObject({ ok: true });
      expect(await listingStatus(listing.listingId!)).toBe("active");
    });
  });

  it("cleans up stakes the old behaviour left behind, without touching a copy", async () => {
    const { alice, bob } = await seedThree();
    const [c1, c2] = alice;
    const s1 = await giveSecret(IDS.alice, await addCard("Gary the Grill"));
    await dustOn();
    // Bob's listing first: the offers below stake his other copy, and a listing
    // after them would be refused as his last uncommitted one.
    const fineListing = await rpc("list_card_for_dust", [IDS.bob, "roster", bob[1], null, 25]);
    expect(fineListing).toMatchObject({ ok: true });
    const staleListing = await rpc("list_card_for_dust", [IDS.alice, "roster", c1, null, 25]);
    const staleSecretListing = await rpc("list_card_for_dust", [IDS.alice, "secret", null, s1, 25]); // prettier-ignore
    expect(staleListing).toMatchObject({ ok: true });
    expect(staleSecretListing).toMatchObject({ ok: true });
    const stale = await createOffer(IDS.alice, IDS.bob, [copy(c1!)], [copy(bob[0]!)]);
    const staleSecret = await createOffer(IDS.alice, IDS.bob, [secret(s1)], [copy(bob[0]!)]);
    const fine = await createOffer(IDS.alice, IDS.bob, [copy(c2!)], [copy(bob[0]!)]);

    // The state an accept under the old rules left: the copies moved, and
    // nothing naming them was touched.
    await sql("UPDATE public.card_copies SET participant_id = $1 WHERE id = $2", [IDS.carol, c1]);
    await sql("UPDATE public.secret_card_pulls SET participant_id = $1 WHERE id = $2", [
      IDS.carol,
      s1,
    ]);

    const snapshot = async () => ({
      copies: await sql("SELECT * FROM public.card_copies ORDER BY id"),
      pulls: await sql("SELECT * FROM public.secret_card_pulls ORDER BY id"),
    });
    const before = await snapshot();

    const file = (await migrationFiles()).find((f) =>
      f.endsWith("20261006130000_moved_cards_take_their_stakes.sql"),
    );
    // The whole file, not just its last statements: replaying it is also the
    // proof that it is idempotent. It also re-creates every function it defines
    // as that file had them, and a later migration may have replaced those — so
    // the live definitions are snapshotted first and put back in `finally`, or
    // every test after this one, here and in later suites on this cluster, would
    // run the old bodies. Restored from the catalogue rather than by re-running
    // later files, which need not be re-runnable.
    const text = await readMigration(file!);
    const names = [...new Set([...text.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)/g)].map((m) => m[1]))]; // prettier-ignore
    expect(names.length).toBeGreaterThan(0);
    const live = await sql<{ def: string }>(
      `SELECT pg_get_functiondef(p.oid) AS def FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = ANY($1::text[])`,
      [names],
    );
    try {
      await sql(text);

      expect(await offerStatus(stale.offerId)).toBe("voided");
      expect(await offerStatus(staleSecret.offerId)).toBe("voided");
      expect(await offerStatus(fine.offerId)).toBe("pending");
      expect(await listingStatus(staleListing.listingId!)).toBe("voided");
      expect(await listingStatus(staleSecretListing.listingId!)).toBe("voided");
      expect(await listingStatus(fineListing.listingId!)).toBe("active");
      expect(await snapshot()).toEqual(before);

      // And a second run finds nothing left to do.
      const resolved = await sql(
        "SELECT id, status, resolved_at FROM public.trade_offers ORDER BY id",
      );
      await sql(text);
      expect(
        await sql("SELECT id, status, resolved_at FROM public.trade_offers ORDER BY id"),
      ).toEqual(resolved);
    } finally {
      // CREATE OR REPLACE keeps each function's grants, so the bodies are all
      // that has to come back.
      for (const { def } of live) await sql(def);
    }
  });
});
