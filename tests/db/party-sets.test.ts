// A set that belongs to a party: only the people on its list are dealt it, by whatever way a card is
// drawn. And whoever is on the list gets what the day's pack promised them, in whichever order they
// open it, check in and sign in, and once.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  claim,
  closeDb,
  count,
  createOffer,
  IDS,
  isDenied,
  newClient,
  one,
  rpc,
  secret,
  seedEvent,
  sql,
  together,
} from "./helpers";

afterAll(closeDb);

const GUEST = "00000000-0000-4000-8000-0000000000e1";
const OTHER_GUEST = "00000000-0000-4000-8000-0000000000e2";
const CODE = "TESTC0DE99";
/** Today by the league's clock, which is not always this session's. */
const TODAY = "(now() AT TIME ZONE 'America/New_York')::date";

type Who = { member?: string; guest?: string };
type Pack = { fresh: boolean; cards: { kind: string; id: string }[] } | null;
type CheckIn = { ok: boolean; reason?: string; lateCardId?: string | null };
type Status = { dealable: boolean; held: boolean; packSize: number; title: string; line: string };

const alice = { member: IDS.alice };
const bob = { member: IDS.bob };
const guest = { guest: GUEST };
const pair = ({ member, guest: g }: Who) => [member ?? null, g ?? null];

const open = (who: Who) =>
  one<Pack>("SELECT public.open_pack($1, $2, $3) AS r", [...pair(who), IDS.event]);
const status = (who: Who) => rpc<Status>("pack_status", pair(who));
const checkIn = (who: Who, code = CODE) => rpc<CheckIn>("check_in_to_party", [...pair(who), code]);
const bonus = (who: Who) =>
  rpc<{ cardId: string } | null>("pull_bonus_secret_card", [...pair(who), IDS.event, null]);

const partyCards = (who: Who) =>
  count(
    `FROM public.secret_card_pulls p JOIN public.secret_cards c ON c.id = p.secret_card_id
      WHERE c.collection = 'party' AND (p.participant_id = $1 OR p.guest_id = $2)`,
    pair(who),
  );
const setOf = (cardId: string) =>
  one<string | null>("SELECT collection AS r FROM public.secret_cards WHERE id = $1", [cardId]);
/** The sets a pack's cards are from. A player's card is from none. */
async function setsIn(pack: Pack) {
  const rows = await sql<{ collection: string }>(
    "SELECT collection FROM public.secret_cards WHERE id = ANY ($1::uuid[])",
    [pack?.cards.map((c) => c.id) ?? []],
  );
  return rows.map((r) => r.collection);
}
/** The day over again, for everybody. */
async function newDay() {
  await sql("DELETE FROM public.secret_card_pulls");
  await sql("DELETE FROM public.pack_opens");
}

async function addCards(set: string, n: number) {
  await sql(
    `INSERT INTO public.secret_cards (name, art_path, collection)
     SELECT $1 || g, 'secrets/' || $1 || g || '/art-1.webp', $1 FROM generate_series(1, $2::int) g`,
    [set, n],
  );
}
const special = () =>
  sql(`INSERT INTO public.special_packs
         (day, card_count, promised_set, sets, title, line, line_for_others)
       VALUES (${TODAY}, 5, 'party', '{party,art}', 'A day', 'One of yours.', 'Five of ours.')`);
const party = (closes = "now() + interval '1 day'") =>
  sql(
    `INSERT INTO public.party_sets (collection, code, closes_at) VALUES ('party', $1, ${closes})`,
    [CODE],
  );

beforeEach(async () => {
  await seedEvent();
  await sql("DELETE FROM public.secret_collections WHERE id IN ('party', 'art')");
  await sql(`INSERT INTO public.secret_collections (id, label, sort_order)
             VALUES ('party', 'Party', 200), ('art', 'Art', 201)`);
  await addCards("party", 12);
  await addCards("art", 12);
  await party();
});

describe("somebody who was not there", () => {
  it.each([
    ["on an ordinary day", false],
    ["on the party's own day", true],
  ])("is never dealt the party's cards, %s", async (_, isSpecial) => {
    if (isSpecial) await special();
    for (const who of [alice, guest]) {
      for (let i = 0; i < 40; i += 1) {
        await newDay();
        const pack = await open(who);
        expect(pack?.cards).toHaveLength(isSpecial ? 5 : 3);
        expect(await setsIn(pack)).not.toContain("party");
      }
    }
  });

  it("never pulls one with dust or for a streak, not even as the last card left", async () => {
    // More draws than there are other cards, so the draw of a duplicate is reached as well.
    for (let i = 0; i < 20; i += 1) {
      const pulled = await bonus(alice);
      expect(await setOf(pulled?.cardId ?? "")).toBe("art");
    }
    await sql("UPDATE public.secret_cards SET active = false WHERE collection = 'art'");
    expect(await bonus(alice)).toBeNull();
  });

  it("has the day's pack on time when the party's cards are not", async () => {
    await special();
    await sql("UPDATE public.secret_cards SET active = false WHERE collection = 'party'");
    expect(await status(alice)).toMatchObject({ dealable: true, held: false });
    expect((await open(alice))?.cards).toHaveLength(5);
    // The people it was promised to still wait for it.
    await checkIn(bob);
    expect(await status(bob)).toMatchObject({ dealable: false, held: true });
    expect(await open(bob)).toBeNull();
  });

  it("still waits with everybody else for the minute the day's other cards come out", async () => {
    await special();
    await sql(`UPDATE public.secret_cards
                  SET goes_live_at = (${TODAY} + 1)::timestamp AT TIME ZONE 'America/New_York' - interval '1 ms'`);
    expect(await status(alice)).toMatchObject({ dealable: false, held: true });
    expect(await open(alice)).toBeNull();
  });

  it("is told about the pack they get", async () => {
    await special();
    expect(await status(alice)).toMatchObject({
      packSize: 5,
      title: "A day",
      line: "Five of ours.",
    });
    await checkIn(alice);
    expect(await status(alice)).toMatchObject({
      packSize: 5,
      title: "A day",
      line: "One of yours.",
    });
  });

  it("can still trade for one", async () => {
    await claim(IDS.alice);
    await claim(IDS.bob);
    await checkIn(bob);
    await special();
    await open(bob);
    await open(alice);
    const held = (who: Who, set: string) =>
      one<string>(
        `SELECT p.id AS r FROM public.secret_card_pulls p
           JOIN public.secret_cards c ON c.id = p.secret_card_id
          WHERE c.collection = $1 AND p.participant_id = $2 LIMIT 1`,
        [set, who.member],
      );
    const offer = await createOffer(
      IDS.alice,
      IDS.bob,
      [secret(await held(alice, "art"))],
      [secret(await held(bob, "party"))],
    );
    expect(await rpc("accept_trade_offer", [offer.offerId, IDS.bob])).toMatchObject({ ok: true });
    expect(await partyCards(alice)).toBe(1);
  });
});

describe("somebody who was", () => {
  it.each([
    ["a player", alice],
    ["a guest", guest],
  ])("finds one in the day's pack and the others in every pack after it: %s", async (_, who) => {
    await special();
    expect(await checkIn(who)).toEqual({ ok: true, lateCardId: null });
    const pack = await open(who);
    expect(await setsIn(pack)).toContain("party");
    // Nothing more for asking again: the pack held what it promised.
    expect(await checkIn(who)).toEqual({ ok: true, lateCardId: null });
    expect(await partyCards(who)).toBe((await setsIn(pack)).filter((s) => s === "party").length);

    await sql("DELETE FROM public.special_packs");
    let found = 0;
    for (let i = 0; i < 40; i += 1) {
      await newDay();
      found += (await setsIn(await open(who))).filter((s) => s === "party").length;
    }
    expect(found).toBeGreaterThan(0);
  });

  it("may be put on the list by hand, long after the code has closed", async () => {
    await sql("UPDATE public.party_sets SET closes_at = now() - interval '1 month'");
    await rpc("add_party_guest", ["party", IDS.alice, null, true]);
    await special();
    expect(await setsIn(await open(alice))).toContain("party");
  });
});

describe("the printed code", () => {
  it("is read however it was typed", async () => {
    expect(await checkIn(alice, ` ${CODE.toLowerCase()} `)).toMatchObject({ ok: true });
  });

  it("lets nobody in who does not have it", async () => {
    expect(await checkIn(alice, "SOMETHINGELSE")).toEqual({ ok: false, reason: "unknown" });
    expect(await count("FROM public.party_guests")).toBe(0);
  });

  it("stops working, and whoever is on the list stays on it", async () => {
    await checkIn(alice);
    await sql("UPDATE public.party_sets SET closes_at = now()");
    expect(await checkIn(bob)).toEqual({ ok: false, reason: "over" });
    expect(await checkIn(guest)).toEqual({ ok: false, reason: "over" });
    expect(await checkIn(alice)).toMatchObject({ ok: true });
    expect(await count("FROM public.party_guests")).toBe(1);
  });

  it.each([
    ["is quickly guessed", "PARTY"],
    ["an address would read as a number", "123E456789"],
  ])("cannot be one that %s", async (_, code) => {
    await expect(sql("UPDATE public.party_sets SET code = $1", [code])).rejects.toThrow(
      /party_sets_code/,
    );
  });

  it("sends a guest who has just become a player round again", async () => {
    const [claiming, checking] = await Promise.all([newClient(), newClient()]);
    try {
      await claiming.query("BEGIN");
      await claiming.query("SELECT public.attach_device_to_player($1, $2)", [IDS.alice, GUEST]);
      const late = checking.query("SELECT public.check_in_to_party(null, $1, $2) AS r", [
        GUEST,
        CODE,
      ]);
      // Not before it is queueing behind the claim, which is the moment this is about.
      while (!(await count("FROM pg_locks WHERE locktype = 'advisory' AND NOT granted")));
      await claiming.query("COMMIT");
      expect((await late).rows[0].r).toEqual({ ok: false, reason: "claimed" });
      expect(await count("FROM public.party_guests")).toBe(0);
    } finally {
      await Promise.all([claiming.end(), checking.end()]);
    }
  });
});

describe("a phone whose player has signed out", () => {
  it("checks in as the guest it is", async () => {
    await rpc("attach_device_to_player", [IDS.alice, GUEST]);
    await sql("UPDATE public.claimed_guests SET claimed_at = now() - interval '1 day'");
    expect(await checkIn(guest)).toEqual({ ok: true, lateCardId: null });
  });
});

describe("a pack opened before checking in", () => {
  beforeEach(special);

  it.each([
    ["a player", alice],
    ["a guest", guest],
  ])("is made good with one card, once: %s", async (_, who) => {
    const pack = await open(who);
    expect(await partyCards(who)).toBe(0);
    const { lateCardId } = await checkIn(who);
    expect(await setOf(lateCardId ?? "")).toBe("party");
    // The same answer for an answer that got lost, and no second card.
    expect(await checkIn(who)).toEqual({ ok: true, lateCardId });
    expect(await partyCards(who)).toBe(1);
    // The pack itself is the one they opened.
    expect(await open(who)).toMatchObject({ fresh: false, cards: pack?.cards });
  });

  it("is not made good again once the card is sold", async () => {
    await open(alice);
    await checkIn(alice);
    await sql("DELETE FROM public.secret_card_pulls");
    expect(await checkIn(alice)).toEqual({ ok: true, lateCardId: null });
    expect(await partyCards(alice)).toBe(0);
  });

  it("is not made good again for somebody taken off the list and put back on", async () => {
    await open(alice);
    const { lateCardId } = await checkIn(alice);
    await sql("DELETE FROM public.party_guests");
    expect(await checkIn(alice)).toEqual({ ok: true, lateCardId });
    expect(await partyCards(alice)).toBe(1);
  });

  it("owes nothing to somebody who has sold the one it held", async () => {
    await checkIn(alice);
    await open(alice);
    await sql("DELETE FROM public.secret_card_pulls");
    expect(await checkIn(alice)).toEqual({ ok: true, lateCardId: null });
  });

  it("owes one even to somebody a friend has already handed one", async () => {
    await open(alice);
    await sql(`INSERT INTO public.secret_card_pulls
                 (participant_id, secret_card_id, pulled_on, is_duplicate, granted, tier)
               SELECT '${IDS.alice}', id, ${TODAY}, false, true, 'common'
                 FROM public.secret_cards WHERE collection = 'party'`);
    // Every card of the set is theirs by now, so this one has to land beside the one they own.
    expect((await checkIn(alice)).lateCardId).not.toBeNull();
    expect(await partyCards(alice)).toBe(13);
    expect(
      await count(`FROM public.secret_card_pulls p JOIN public.secret_cards c ON c.id = p.secret_card_id
                    WHERE c.collection = 'party' AND NOT p.is_duplicate`),
    ).toBe(12);
  });

  it("waits for the set's first card and pays then", async () => {
    await sql("UPDATE public.secret_cards SET active = false WHERE collection = 'party'");
    await open(alice);
    expect(await checkIn(alice)).toEqual({ ok: true, lateCardId: null });
    await sql("UPDATE public.secret_cards SET active = true WHERE collection = 'party'");
    expect((await checkIn(alice)).lateCardId).not.toBeNull();
  });

  it("owes nothing for an ordinary day", async () => {
    await sql("DELETE FROM public.special_packs");
    await open(alice);
    expect(await checkIn(alice)).toEqual({ ok: true, lateCardId: null });
  });

  it("holds exactly one when the tap and the scan land together", async () => {
    for (let i = 0; i < 10; i += 1) {
      await newDay();
      await sql("DELETE FROM public.party_guests");
      // One of the art set only, so the pack has no more than the one it owes.
      await sql(
        "UPDATE public.secret_cards SET active = (name IN ('party1') OR collection = 'art')",
      );
      await together<unknown>(
        ["SELECT public.open_pack($1, null, $2) AS r", [IDS.alice, IDS.event]],
        ["SELECT public.check_in_to_party($1, null, $2) AS r", [IDS.alice, CODE]],
        ["SELECT public.check_in_to_party($1, null, $2) AS r", [IDS.alice, CODE]],
      );
      expect(await partyCards(alice)).toBe(1);
    }
  });
});

describe("a guest who signs in", () => {
  const signIn = (g = GUEST) => rpc<unknown>("attach_device_to_player", [IDS.alice, g]);

  it("stays on the list, under their own name", async () => {
    await checkIn(guest);
    await signIn();
    expect(await sql("SELECT participant_id, guest_id FROM public.party_guests")).toEqual([
      { participant_id: IDS.alice, guest_id: null },
    ]);
    expect(await checkIn(alice)).toEqual({ ok: true, lateCardId: null });
  });

  it("keeps the late card they have been shown, and gets no other", async () => {
    await special();
    await open(guest);
    const { lateCardId } = await checkIn(guest);
    await signIn();
    expect(await partyCards(alice)).toBe(1);
    expect(await checkIn(alice)).toEqual({ ok: true, lateCardId });
    expect(await partyCards(alice)).toBe(1);
  });

  it("is owed one for the pack they had opened under their name", async () => {
    await special();
    await open(alice);
    await checkIn(guest);
    await signIn();
    expect(await partyCards(alice)).toBe(1);
  });

  it("is owed one for a pack a phone nobody had checked in brings along", async () => {
    await special();
    await checkIn(alice);
    await open(guest);
    await signIn();
    expect(await partyCards(alice)).toBe(1);
  });

  it("does not collect one per guest session", async () => {
    await special();
    await open(alice);
    await checkIn(alice);
    for (let i = 1; i <= 3; i += 1) {
      const fresh = `00000000-0000-4000-8000-0000000000f${i}`;
      await open({ guest: fresh });
      expect((await checkIn({ guest: fresh })).lateCardId).not.toBeNull();
      await signIn(fresh);
    }
    expect(await partyCards(alice)).toBe(1);
    expect(await count("FROM public.party_guests")).toBe(1);
  });

  it("signs in even when the card cannot be settled, which the next scan does", async () => {
    await special();
    await open(alice);
    await checkIn(guest);
    await sql("BEGIN");
    try {
      await sql(`CREATE OR REPLACE FUNCTION public.add_party_guest(_collection text, _participant_id uuid, _guest_id uuid, _by_hand boolean)
                 RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'no luck'; END $$`);
      await signIn();
      expect(await partyCards(alice)).toBe(0);
      expect(await count("FROM public.party_guests WHERE participant_id = $1", [IDS.alice])).toBe(
        1,
      );
    } finally {
      await sql("ROLLBACK");
    }
  });

  it("folds two guests into one the same way", async () => {
    await special();
    await open(guest);
    await checkIn({ guest: OTHER_GUEST });
    await sql("SELECT public.merge_guest_into_guest($1, $2)", [GUEST, OTHER_GUEST]);
    expect(await partyCards(guest)).toBe(1);
    expect(await count("FROM public.party_guests WHERE guest_id = $1", [GUEST])).toBe(1);
    expect(await count("FROM public.party_guests")).toBe(1);
  });
});

describe("the list itself", () => {
  it("opens the set to everybody again when the party is taken off it", async () => {
    await checkIn(alice);
    await sql("DELETE FROM public.party_sets");
    expect(await count("FROM public.party_guests")).toBe(0);
    await special();
    expect(await setsIn(await open(bob))).toContain("party");
  });

  it("does not let the set change its name, which would open it", async () => {
    await expect(
      sql("UPDATE public.secret_collections SET id = 'fete' WHERE id = 'party'"),
    ).rejects.toThrow(/party_sets/);
  });

  it("is nothing a visitor can write to or call", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      expect(await isDenied(role, "INSERT INTO public.party_guests (collection, guest_id) VALUES ('party', $1)", [GUEST])).toBe(true); // prettier-ignore
      for (const call of [
        "public.check_in_to_party(null, gen_random_uuid(), 'X')",
        "public.add_party_guest('party', null, gen_random_uuid(), true)",
        "public.move_party_guest(gen_random_uuid(), null, gen_random_uuid())",
        "public.closed_sets(null, null)",
        "public.special_pack_for(current_date, '{}')",
        "public.pack_held_for(current_date, '{}')",
      ]) {
        expect(await isDenied(role, `SELECT ${call}`), `${role} ${call}`).toBe(true);
      }
    }
  });
});
