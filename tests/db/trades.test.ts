// Trading RPCs against real Postgres, for facts no mock sees: a traded copy keeps its finish, a
// moved pull clears its pack flag, the giver's row survives, racing accepts get one winner.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  cardIds,
  claim,
  closeDb,
  copy,
  count,
  createOffer,
  IDS,
  type Item,
  type OfferArgs,
  offerStatus,
  one,
  rpc,
  secret,
  seedEvent,
  sql,
  together,
  withSecretRoll,
} from "./helpers";
import { leagueDay, LEAGUE_TIME_ZONE } from "@/lib/league-day";

afterAll(closeDb);
beforeEach(seedEvent);

/** A past league day, for rows whose day should not matter. */
const PAST_DAY = "2026-01-01";
const OTHER_DAY = "2026-01-02";

type AcceptResult = { ok: boolean; reason?: string; tradeId?: string };
type ReopenResult = { ok: boolean; reason?: string; counterpartyId?: string };

const tradesMade = () => count("FROM public.trades");

const addCard = (name: string) =>
  one<string>("INSERT INTO public.secret_cards (name, art_path) VALUES ($1, $2) RETURNING id AS r", [name, `secrets/${name}/art-1.webp`]); // prettier-ignore

/** One copy per entry, then the card_pulls row. `backfill` keeps acquired_on null, so several
 * copies of one card never trip card_copies_one_pull_per_day. */
async function giveCopies(
  participantId: string,
  ep: string,
  editions: string[],
): Promise<string[]> {
  const ids: string[] = [];
  for (const edition of editions) {
    ids.push(
      await one<string>(
        `INSERT INTO public.card_copies (participant_id, event_participant_id, edition, source)
         VALUES ($1, $2, $3, 'backfill') RETURNING id AS r`,
        [participantId, ep, edition],
      ),
    );
  }
  await sql("SELECT public.resync_card_pull($1, $2)", [participantId, ep]);
  return ids;
}

/** Two copies, the smallest holding that makes one of them a spare. */
const giveRoster = (pid: string, ep: string, copies = 2) =>
  giveCopies(pid, ep, Array<string>(copies).fill("standard"));

/** Take one copy away, the way a mill or a cascade would, and re-derive the pull. */
async function dropCopy(id: string, owner: string, ep: string) {
  await sql("DELETE FROM public.card_copies WHERE id = $1", [id]);
  await sql("SELECT public.resync_card_pull($1, $2)", [owner, ep]);
}

/** One secret ledger row. `granted` defaults to true so several rows for one person dodge the
 * one-per-day index, as the real grant does; tests about the day rule pass it. */
const giveSecret = (
  participantId: string,
  cardId: string,
  over: { duplicate?: boolean; granted?: boolean; day?: string; tier?: string } = {},
) =>
  one<string>(
    `INSERT INTO public.secret_card_pulls
       (participant_id, secret_card_id, pulled_on, event_id, is_duplicate, granted, tier)
     VALUES ($1, $2, $3::date, $4, $5, $6, $7) RETURNING id AS r`,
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

const offer = (give: Item[], want: Item[]) => createOffer(IDS.alice, IDS.bob, give, want);

const accept = (offerId: string, recipientId: string) =>
  one<AcceptResult>("SELECT public.accept_trade_offer($1, $2) AS r", [offerId, recipientId]);

/** Alice offers Bob `give` for `want` and Bob takes it. */
async function swap(give: Item[], want: Item[]) {
  const { offerId } = await offer(give, want);
  return { offerId, ...(await accept(offerId, IDS.bob)) };
}

/** Resolve an offer as the handlers do, one guarded UPDATE: these tests are about the state it
 * leaves for `reopen_trade_offer`. */
async function settle(offerId: string, status: "declined" | "cancelled", agoSeconds = 0) {
  await sql(
    `UPDATE public.trade_offers
        SET status = $2, resolved_at = now() - make_interval(secs => $3::int)
      WHERE id = $1`,
    [offerId, status, agoSeconds],
  );
}

const reopen = (offerId: string, actorId: string, withinSeconds = 60) =>
  one<ReopenResult>("SELECT public.reopen_trade_offer($1, $2, $3) AS r", [offerId, actorId, withinSeconds]); // prettier-ignore

async function pulls(participantId: string, ep: string) {
  const [row] = await sql<{ pull_count: number; edition: string }>(
    "SELECT pull_count, edition FROM public.card_pulls WHERE participant_id = $1 AND event_participant_id = $2",
    [participantId, ep],
  );
  return row as typeof row | undefined;
}
const pullCount = async (pid: string, ep: string) => (await pulls(pid, ep))?.pull_count ?? null;
/** The derived "best finish you hold" — what the vault renders. */
const bestFinish = async (pid: string, ep: string) => (await pulls(pid, ep))?.edition ?? null;

const copyRow = (id: string) =>
  one<{ participant_id: string; edition: string; acquired_on: string | null; source: string }>(
    "SELECT to_jsonb(c) AS r FROM public.card_copies c WHERE id = $1",
    [id],
  );

const secretRow = (id: string) =>
  one<{ participant_id: string | null; is_duplicate: boolean; granted: boolean; tier: string }>(
    "SELECT to_jsonb(s) AS r FROM public.secret_card_pulls s WHERE id = $1",
    [id],
  );

/** A person's rows of one secret, owning row first. */
const secretsOf = (pid: string, card: string) =>
  sql<{ tier: string; is_duplicate: boolean }>(
    `SELECT tier, is_duplicate FROM public.secret_card_pulls
      WHERE participant_id = $1 AND secret_card_id = $2 ORDER BY is_duplicate, tier`,
    [pid, card],
  );

/** Alice holds one copy of her card per edition, Bob two of his: the smallest deal giving each a
 * spare. */
async function deal(editions = ["standard", "standard"]) {
  const [aliceCard, bobCard] = await cardIds();
  await claim(IDS.alice);
  await claim(IDS.bob);
  const mine = await giveCopies(IDS.alice, aliceCard, editions);
  const theirs = await giveRoster(IDS.bob, bobCard);
  return { aliceCard, bobCard, mine, theirs };
}

/** Alice owns Gary the Grill and holds one more copy of him; Bob has his spares. */
async function secretSpare(over: { tier?: string; ownerTier?: string; day?: string } = {}) {
  const dealt = await deal();
  const card = await addCard("Gary the Grill");
  await giveSecret(IDS.alice, card, { tier: over.ownerTier });
  const spare = await giveSecret(IDS.alice, card, {
    duplicate: true,
    tier: over.tier,
    ...(over.day && { granted: false, day: over.day }),
  });
  return { ...dealt, card, spare };
}

describe("the league day, in two languages", () => {
  it("pins leagueDay() to the zone trade_item_is_spare decides today with", async () => {
    // The zone is written in SQL and in LEAGUE_TIME_ZONE; leagueDay() must agree with every daily
    // RPC, as with the card-edition and secret-rarity ladders.
    const [row] = await sql<{ zone: string; today: string }>(`
      SELECT (SELECT cfg FROM unnest(p.proconfig) AS cfg
               WHERE cfg LIKE 'TimeZone=%' OR cfg LIKE 'timezone=%') AS zone,
             (now() AT TIME ZONE 'America/New_York')::date::text AS today
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'trade_item_is_spare'
    `);
    expect(row.zone).toBe(`TimeZone=${LEAGUE_TIME_ZONE}`);
    expect(leagueDay()).toBe(row.today);
  });
});

describe("create_trade_offer", () => {
  it("writes the offer and both sides of the table in one call", async () => {
    const { mine, theirs } = await deal();
    const res = await offer([copy(mine[0])], [copy(theirs[0])]);

    expect(res.ok).toBe(true);
    expect(await offerStatus(res.offerId)).toBe("pending");
    expect(
      await sql(
        "SELECT giver_side, kind, card_copy_id FROM public.trade_offer_items WHERE offer_id = $1 ORDER BY giver_side",
        [res.offerId],
      ),
    ).toEqual([
      { giver_side: "proposer", kind: "roster", card_copy_id: mine[0] },
      { giver_side: "recipient", kind: "roster", card_copy_id: theirs[0] },
    ]);
  });

  it.each([
    [
      "a trade with yourself",
      async () => {
        const { mine } = await deal();
        return [IDS.alice, IDS.alice, [copy(mine[0])], [copy(mine[1])]];
      },
      /yourself/i,
    ],
    [
      // Carol has no member_codes row, so no device could ever decline the offer.
      "an offer to somebody who has not claimed their player",
      async () => {
        const { mine } = await deal();
        const [, , carolCard] = await cardIds();
        const carols = await giveRoster(IDS.carol, carolCard);
        return [IDS.alice, IDS.carol, [copy(mine[0])], [copy(carols[0])]];
      },
      /claimed/i,
    ],
    [
      "an empty side",
      async () => {
        const { mine } = await deal();
        return [IDS.alice, IDS.bob, [copy(mine[0])], []];
      },
      /one to four/i,
    ],
    [
      // Five items — the length check runs before anything looks at what they name.
      "more than four cards on a side",
      async () => {
        const { mine, theirs } = await deal(Array<string>(5).fill("standard"));
        return [IDS.alice, IDS.bob, mine.map(copy), [copy(theirs[0])]];
      },
      /one to four/i,
    ],
    [
      // The whole spares rule: one copy is the copy you keep.
      "a copy of a card the giver holds only one of",
      async () => {
        const { mine, theirs } = await deal(["platinum"]);
        return [IDS.alice, IDS.bob, [copy(mine[0])], [copy(theirs[0])]];
      },
      /spare/i,
    ],
    [
      // The giver is read from the side an item sits on, so this is Alice claiming Bob's copy.
      "a copy staked out of somebody else's collection",
      async () => {
        const { mine, theirs } = await deal();
        return [IDS.alice, IDS.bob, [copy(theirs[0])], [copy(mine[0])]];
      },
      /spare/i,
    ],
    [
      "a secret copy belonging to somebody else",
      async () => {
        const { theirs } = await deal();
        const card = await addCard("Gary the Grill");
        await giveSecret(IDS.bob, card);
        const bobsDupe = await giveSecret(IDS.bob, card, { duplicate: true });
        return [IDS.alice, IDS.bob, [secret(bobsDupe)], [copy(theirs[0])]];
      },
      /spare/i,
    ],
    [
      "the same copy staked twice in one offer",
      async () => {
        const { mine, theirs } = await deal();
        return [IDS.alice, IDS.bob, [copy(mine[0]), copy(mine[0])], [copy(theirs[0])]];
      },
      /duplicate key/,
    ],
    [
      // Each copy passes the spare check alone; together they empty the holding and drop "Held by
      // N".
      "an offer that would empty a card out",
      async () => {
        const { mine, theirs } = await deal();
        return [IDS.alice, IDS.bob, mine.map(copy), [copy(theirs[0])]];
      },
      /keep a copy/i,
    ],
    [
      // The other side of the table is held to the same, and the builder says so for both.
      "an offer that asks for every copy of one of their cards",
      async () => {
        const { mine, theirs } = await deal();
        return [IDS.alice, IDS.bob, [copy(mine[0])], theirs.map(copy)];
      },
      /keep a copy/i,
    ],
    [
      // One staying behind is one of theirs that never left, and not one that comes back.
      "every copy of a card, even with the same card coming back",
      async () => {
        const { aliceCard, mine } = await deal();
        const bobs = await giveRoster(IDS.bob, aliceCard);
        return [IDS.alice, IDS.bob, mine.map(copy), [copy(bobs[0])]];
      },
      /keep a copy/i,
    ],
    [
      "an item that names neither kind of card",
      async () => {
        const { theirs } = await deal();
        return [IDS.alice, IDS.bob, [{ kind: "roster" }] as unknown as Item[], [copy(theirs[0])]];
      },
      /must name/i,
    ],
  ] satisfies [string, () => Promise<OfferArgs>, RegExp][])(
    "refuses %s, and leaves nothing behind",
    async (_, args, error) => {
      await expect(createOffer(...(await args()))).rejects.toThrow(error);
      // The offer row is inserted before most of these checks raise, so this is
      // really asserting that the raise rolls the whole function back.
      expect(await count("FROM public.trade_offers")).toBe(0);
      expect(await count("FROM public.trade_offer_items")).toBe(0);
    },
  );

  it.each([
    [
      // The real-world bug: an account proves reachability as well as a code, but could not be
      // traded with.
      "to somebody who signed in but never redeemed a code",
      async () => {
        const { mine } = await deal();
        await sql(
          "INSERT INTO public.account_identities (user_id, participant_id) VALUES (gen_random_uuid(), $1)",
          [IDS.carol],
        );
        const [, , carolCard] = await cardIds();
        const carols = await giveRoster(IDS.carol, carolCard);
        return [IDS.alice, IDS.carol, [copy(mine[0])], [copy(carols[0])]];
      },
    ],
    [
      // Once refused as a daily-limit bypass; open_pack now keys the day on pack_opens (see below).
      "today's own pull the day it lands",
      async () => {
        const { spare, theirs } = await secretSpare({ day: leagueDay() });
        return [IDS.alice, IDS.bob, [secret(spare)], [copy(theirs[0])]];
      },
    ],
    [
      // Any copy of a secret trades, and today's is no exception: the daily deal is
      // gated on pack_opens, which a trade does not touch.
      "today's own pull even as somebody's only copy",
      async () => {
        const { theirs } = await deal();
        const card = await addCard("Gary the Grill");
        const todays = await giveSecret(IDS.alice, card, { granted: false, day: leagueDay() });
        return [IDS.alice, IDS.bob, [secret(todays)], [copy(theirs[0])]];
      },
    ],
    [
      // Keeping one is a rule about player cards. Of a secret every copy may go at once.
      "every copy of a secret in one go",
      async () => {
        const { theirs } = await deal();
        const card = await addCard("Gary the Grill");
        const both = [
          await giveSecret(IDS.alice, card),
          await giveSecret(IDS.alice, card, { duplicate: true, tier: "rare" }),
        ];
        return [IDS.alice, IDS.bob, both.map(secret), [copy(theirs[0])]];
      },
    ],
    [
      // No day rule either way: yesterday's duplicate is an ordinary spare.
      "a secret copy from an earlier day",
      async () => {
        const { spare, theirs } = await secretSpare({ day: OTHER_DAY });
        return [IDS.alice, IDS.bob, [secret(spare)], [copy(theirs[0])]];
      },
    ],
  ] satisfies [string, () => Promise<OfferArgs>][])("offers %s", async (_, args) => {
    expect((await createOffer(...(await args()))).ok).toBe(true);
  });

  it("cannot deal a second pack by trading today's pull away", async () => {
    // The bypass the old rule closed: open, trade the secret away, open again. The second open
    // replays.
    const { theirs } = await deal();
    await sql(
      `INSERT INTO public.secret_cards (name, art_path, active)
       VALUES ('Pack Secret', 'secrets/pack/art-1.webp', true)`,
    );
    const open = async () => {
      const pack = await one<{ cards: { kind: string; pullId: string }[] }>(
        "SELECT public.open_pack($1, null, null) AS r",
        [IDS.alice],
      );
      return pack.cards.find((c) => c.kind === "secret")?.pullId;
    };
    const first = await open();
    expect(first).toBeDefined();
    expect((await swap([secret(first ?? "")], [copy(theirs[0])])).ok).toBe(true);

    expect(await open()).toBe(first);
    expect(await count("FROM public.secret_card_pulls WHERE participant_id = $1", [IDS.alice])).toBe(0); // prettier-ignore
  });

  it("allows two different copies of one card, which is two of three", async () => {
    // The index is on the copy, not the card, so trading two of three Alices is allowed.
    const { aliceCard, mine, theirs } = await deal(["gold", "bronze", "standard"]);
    expect((await swap([copy(mine[0]), copy(mine[1])], [copy(theirs[0])])).ok).toBe(true);
    expect(await pullCount(IDS.alice, aliceCard)).toBe(1);
    expect(await pullCount(IDS.bob, aliceCard)).toBe(2);
  });

  it("voids at accept time when the giver's spare copies have gone", async () => {
    // Same rule, re-checked under the lock: the offer was legal when composed and
    // is not any more.
    const { aliceCard, mine, theirs } = await deal(["gold", "bronze", "standard"]);
    const { offerId } = await offer([copy(mine[0]), copy(mine[1])], [copy(theirs[0])]);
    await dropCopy(mine[2], IDS.alice, aliceCard);

    expect(await accept(offerId, IDS.bob)).toEqual({ ok: false, reason: "voided" });
    expect(await pullCount(IDS.alice, aliceCard)).toBe(2);
  });
});

describe("accept_trade_offer — roster cards", () => {
  it("moves a copy without deleting the giver's row or moving the public count", async () => {
    const { aliceCard, bobCard, mine, theirs } = await deal();
    const packedBy = (ep: string) =>
      count("FROM public.card_pulls WHERE event_participant_id = $1", [ep]);
    expect(await packedBy(aliceCard)).toBe(1);

    expect((await swap([copy(mine[0])], [copy(theirs[0])])).ok).toBe(true);

    // Both givers keep their row: a deleted one would move the public "Held by N" count.
    expect(await pullCount(IDS.alice, aliceCard)).toBe(1);
    expect(await pullCount(IDS.bob, bobCard)).toBe(1);
    expect(await pullCount(IDS.bob, aliceCard)).toBe(1);
    expect(await pullCount(IDS.alice, bobCard)).toBe(1);
    // One person held each card before the trade; two hold each after — which is
    // an honest change, because a second person really does now hold one.
    expect(await packedBy(aliceCard)).toBe(2);
    expect(await packedBy(bobCard)).toBe(2);
  });

  it.each([
    // Why card_copies exists: a traded platinum used to arrive standard. The giver's edition moves
    // down, the one place it does.
    ["hands over the finish on the copy, and demotes the giver", ["platinum", "standard"], [], "standard", "platinum", 1], // prettier-ignore
    // Choosing WHICH copy to keep is the point of per-copy. The spare rule only
    // asks that you keep one, not that you keep the good one.
    ["lets you trade your best copy and keep a worse one", ["gold", "bronze"], [], "bronze", "gold", 1], // prettier-ignore
    // Best across the copies they now hold: gold beats the standard that arrived.
    ["does not lower a receiver who already holds something better", ["standard", "standard"], ["gold"], "standard", "gold", 2], // prettier-ignore
  ])("%s", async (_, editions, bobHeld, aliceBest, bobBest, bobCount) => {
    const { aliceCard, mine, theirs } = await deal(editions);
    if (bobHeld.length) await giveCopies(IDS.bob, aliceCard, bobHeld);
    expect(await bestFinish(IDS.alice, aliceCard)).toBe(editions[0]);

    expect((await swap([copy(mine[0])], [copy(theirs[0])])).ok).toBe(true);

    expect(await copyRow(mine[0])).toMatchObject({ participant_id: IDS.bob, edition: editions[0] }); // prettier-ignore
    expect(await bestFinish(IDS.alice, aliceCard)).toBe(aliceBest);
    expect(await bestFinish(IDS.bob, aliceCard)).toBe(bobBest);
    expect(await pullCount(IDS.bob, aliceCard)).toBe(bobCount);
  });

  it("clears the copy's pull day, so it cannot collide with the receiver's own", async () => {
    // The roster twin of a granted secret: without clearing acquired_on, both pulling today aborts
    // the accept.
    const { aliceCard, theirs } = await deal([]);
    // Two real pulls of the same card, on the same league day, one each.
    await sql("SELECT public.record_card_pulls($1, $2::uuid[], $3::text[])", [IDS.alice, [aliceCard], ["gold"]]); // prettier-ignore
    await sql("SELECT public.record_card_pulls($1, $2::uuid[], $3::text[])", [IDS.bob, [aliceCard], ["standard"]]); // prettier-ignore
    // A second copy for Alice so she has a spare at all.
    const [spare] = await giveCopies(IDS.alice, aliceCard, ["silver"]);

    expect((await swap([copy(spare)], [copy(theirs[0])])).ok).toBe(true);

    expect(await copyRow(spare)).toMatchObject({
      participant_id: IDS.bob,
      acquired_on: null,
      source: "trade",
    });
    expect(await pullCount(IDS.bob, aliceCard)).toBe(2);
  });

  it("still knows a copy that went and came back for the one its pack minted", async () => {
    // What a receipt goes by once the trade has cleared the day: the copy and its mint are made
    // in one transaction, and getTradeSpares matches the two on that moment.
    const { aliceCard, theirs } = await deal();
    await sql("SELECT public.record_card_pulls($1, $2::uuid[], $3::text[])", [IDS.alice, [aliceCard], ["gold"]]); // prettier-ignore
    const pulled = await one<string>(
      "SELECT id AS r FROM public.card_copies WHERE participant_id = $1 AND source = 'pull'",
      [IDS.alice],
    );
    await giveCopies(IDS.bob, aliceCard, ["silver"]);
    const [other] = await giveCopies(IDS.alice, aliceCard, ["standard"]);

    expect((await swap([copy(pulled)], [copy(theirs[0])])).ok).toBe(true);
    expect((await swap([copy(other)], [copy(pulled)])).ok).toBe(true);

    expect(await copyRow(pulled)).toMatchObject({
      participant_id: IDS.alice,
      acquired_on: null,
      source: "trade",
    });
    const minted = await sql<{ id: string }>(
      `SELECT c.id FROM public.card_mints m
         JOIN public.card_copies c
           ON c.event_participant_id = m.event_participant_id AND c.created_at = m.created_at
        WHERE m.participant_id = $1 AND m.event_participant_id = $2`,
      [IDS.alice, aliceCard],
    );
    expect(minted.map((row) => row.id)).toEqual([pulled]);
  });

  it("moves several cards a side in one swap", async () => {
    const { theirs } = await deal();
    const ids = await cardIds();
    const mine: string[] = [];
    for (const id of ids) mine.push((await giveRoster(IDS.alice, id))[0]);

    expect((await swap(mine.map(copy), [copy(theirs[0])])).ok).toBe(true);

    // Alice gave one of each card and got one of Bob's back.
    const counts = (pid: string) => Promise.all(ids.map((id) => pullCount(pid, id)));
    expect(await counts(IDS.alice)).toEqual([3, 2, 1]);
    expect(await counts(IDS.bob)).toEqual([1, 2, 1]);
  });

  it("leaves two inventories that add up, print by print, after a mixed deal", async () => {
    // Every copy of either kind with the finish or level it carries: what each of them could
    // write down before and check afterwards.
    const inventory = async (pid: string) =>
      new Map(
        (
          await sql<{ id: string; is: string }>(
            `SELECT id::text, edition AS is FROM public.card_copies WHERE participant_id = $1
             UNION ALL
             SELECT id::text, tier FROM public.secret_card_pulls WHERE participant_id = $1`,
            [pid],
          )
        ).map((r) => [r.id, r.is]),
      );
    const { mine, theirs, spare } = await secretSpare({ tier: "legendary" });
    const bobs = await giveSecret(IDS.bob, await addCard("Lady Ladle"), { tier: "epic" });
    const [alice, bob] = [await inventory(IDS.alice), await inventory(IDS.bob)];

    const gives = [mine[0], spare];
    const gets = [theirs[0], bobs];
    expect((await swap([copy(mine[0]), secret(spare)], [copy(theirs[0]), secret(bobs)])).ok).toBe(
      true,
    );

    const after = (own: Map<string, string>, lost: string[], other: Map<string, string>, won: string[]) =>
      new Map([...own].filter(([id]) => !lost.includes(id)).concat(won.map((id) => [id, other.get(id)!]))); // prettier-ignore
    expect(await inventory(IDS.alice)).toEqual(after(alice, gives, bob, gets));
    expect(await inventory(IDS.bob)).toEqual(after(bob, gets, alice, gives));
  });
});

describe("accept_trade_offer — secret cards", () => {
  it.each([
    // Bob owned none of this card, so the copy he received IS his ownership row.
    ["becomes the receiver's own when they had none", "epic", null, false],
    // secret_card_pulls_owned_once would refuse a second ownership row, so getting
    // this wrong is an aborted accept rather than a quiet miscount.
    ["arrives as a duplicate when the receiver already owns that card", "common", "common", true],
    // The better copy owns the card and no level is rewritten (a duplicate before 20261007120000).
    ["takes ownership when the copy arriving is better than theirs", "mythic", "common", false],
    ["arrives as the duplicate when it is worse than theirs", "rare", "epic", true],
  ] as const)("%s", async (_, tier, bobTier, arrivesDuplicate) => {
    const { card, spare, theirs } = await secretSpare({ tier });
    const bobs = bobTier && (await giveSecret(IDS.bob, card, { tier: bobTier }));

    expect((await swap([secret(spare)], [copy(theirs[0])])).ok).toBe(true);

    // The tier travels: unlike an edition it is server-rolled, so it is a fact
    // about this copy rather than a claim.
    expect(await secretRow(spare)).toMatchObject({
      participant_id: IDS.bob,
      granted: true,
      is_duplicate: arrivesDuplicate,
      tier,
    });
    if (bobs) expect(await secretRow(bobs)).toMatchObject({ is_duplicate: !arrivesDuplicate });
    // Alice gave a duplicate, not the card; promoting her would breach
    // secret_card_pulls_owned_once.
    expect(await secretsOf(IDS.alice, card)).toEqual([{ tier: "common", is_duplicate: false }]);
  });

  it("moves ownership off a worse legacy owner without touching the offers that stake either row", async () => {
    // The next copy re-points ownership to the best row without changing a level, and offers are
    // staked on rows, not the flag, so both still settle.
    const { theirs } = await deal();
    const [, bobCard] = await cardIds();
    const [third] = await giveCopies(IDS.bob, bobCard, ["standard"]);
    const card = await addCard("Gary the Grill");
    const owner = await giveSecret(IDS.alice, card, { tier: "common" });
    const better = await giveSecret(IDS.alice, card, { duplicate: true, tier: "mythic" });

    const onOwner = await offer([secret(owner)], [copy(theirs[0])]);
    const onBetter = await offer([secret(better)], [copy(third)]);
    expect(onOwner.ok && onBetter.ok).toBe(true);

    // A worse copy added through the commissioner's grant.
    const grant = await withSecretRoll(
      "rare",
      () =>
      one<{ pullId: string; duplicate: boolean }>("SELECT public.grant_secret_card($1, $2, $3) AS r", [IDS.alice, card, IDS.event]), // prettier-ignore
    );
    expect(grant.duplicate).toBe(true);

    expect(await secretRow(owner)).toMatchObject({ tier: "common", is_duplicate: true });
    expect(await secretRow(better)).toMatchObject({ tier: "mythic", is_duplicate: false });
    expect(await secretRow(grant.pullId)).toMatchObject({ tier: "rare", is_duplicate: true });
    expect(await offerStatus(onOwner.offerId)).toBe("pending");
    expect(await offerStatus(onBetter.offerId)).toBe("pending");

    // And the offer on the row that now owns the card still accepts.
    expect((await accept(onBetter.offerId, IDS.bob)).ok).toBe(true);
    expect(await secretRow(better)).toMatchObject({ participant_id: IDS.bob, tier: "mythic" });
    // Alice's best remaining copy takes over, and the other offer is untouched.
    expect(await secretRow(grant.pullId)).toMatchObject({ participant_id: IDS.alice, is_duplicate: false }); // prettier-ignore
    expect(await offerStatus(onOwner.offerId)).toBe("pending");
  });

  it("turns two copies of one secret into one ownership row and one duplicate", async () => {
    const { card, spare, theirs } = await secretSpare();
    const another = await giveSecret(IDS.alice, card, { duplicate: true });

    expect((await swap([secret(spare), secret(another)], [copy(theirs[0])])).ok).toBe(true);

    // The loop resolves items in a fixed order, so the first becomes Bob's
    // ownership row and the second sees it and files itself as a duplicate.
    expect(await secretsOf(IDS.bob, card)).toEqual([
      { tier: "common", is_duplicate: false },
      { tier: "common", is_duplicate: true },
    ]);
  });

  it("still works when both people already pulled on the day the copy was pulled", async () => {
    // The regression: a moved pull sharing a day with the receiver's own used to abort the accept.
    // The index is gone, but a traded card is still not the receiver's own pull.
    const { spare, theirs } = await secretSpare({ day: OTHER_DAY });
    // Bob's own daily pull, same league day, also un-granted.
    await giveSecret(IDS.bob, await addCard("The Dog"), { granted: false, day: OTHER_DAY });

    expect((await swap([secret(spare)], [copy(theirs[0])])).ok).toBe(true);

    expect(await secretRow(spare)).toMatchObject({ participant_id: IDS.bob, granted: true });
    // Bob now holds two rows on the same day, which only granted = true permits.
    expect(await count("FROM public.secret_card_pulls WHERE participant_id = $1 AND pulled_on = $2::date", [IDS.bob, OTHER_DAY])).toBe(2); // prettier-ignore
    // No un-granted row of Alice's is left behind; the moved row is Bob's, granted.
    expect(await count("FROM public.secret_card_pulls WHERE participant_id = $1 AND NOT granted", [IDS.alice])).toBe(0); // prettier-ignore
  });

  it("trades a secret you only own one of, leaving the giver holding none", async () => {
    // THIS USED TO BE REFUSED. A secret you hold one of is yours to give: unlike a
    // roster card there is no public count riding on you keeping one.
    const { theirs } = await deal();
    const card = await addCard("Gary the Grill");
    const only = await giveSecret(IDS.alice, card, { tier: "mythic" });

    expect((await swap([secret(only)], [copy(theirs[0])])).ok).toBe(true);

    expect(await secretsOf(IDS.alice, card)).toEqual([]);
    // And it is the receiver's outright, at the tier it was rolled at.
    expect(await secretRow(only)).toMatchObject({
      participant_id: IDS.bob,
      is_duplicate: false,
      tier: "mythic",
    });
  });

  it("promotes a remaining duplicate when the owning row is the one traded", async () => {
    // Handing over `is_duplicate = false` would leave the giver owning nothing yet holding rows,
    // missing from every count and dealt the card again as new.
    const { theirs } = await deal();
    const card = await addCard("Gary the Grill");
    const owning = await giveSecret(IDS.alice, card, { tier: "common" });
    await giveSecret(IDS.alice, card, { duplicate: true, tier: "rare" });
    await giveSecret(IDS.alice, card, { duplicate: true, tier: "legendary" });

    expect((await swap([secret(owning)], [copy(theirs[0])])).ok).toBe(true);

    // Exactly one owning row, and it is the best of what she kept — best-wins, the
    // same rule every other copy question in this app answers with.
    expect(await secretsOf(IDS.alice, card)).toEqual([
      { tier: "legendary", is_duplicate: false },
      { tier: "rare", is_duplicate: true },
    ]);
  });
});

describe("accept_trade_offer — lifecycle", () => {
  it("voids rather than raising when a staked card has already moved", async () => {
    const { aliceCard, bobCard, mine, theirs } = await deal();
    const { offerId } = await offer([copy(mine[0])], [copy(theirs[0])]);
    // Alice's spare evaporates between composing and accepting: her second copy
    // goes, so the one on the table is now the only copy she holds.
    await dropCopy(mine[1], IDS.alice, aliceCard);

    expect(await accept(offerId, IDS.bob)).toEqual({ ok: false, reason: "voided" });
    // Returned rather than raised precisely so this survives: a raise would roll
    // the void back and leave the offer pending, failing again on every retry.
    expect(await offerStatus(offerId)).toBe("voided");
    // And nothing moved.
    expect(await pullCount(IDS.alice, aliceCard)).toBe(1);
    expect(await pullCount(IDS.bob, aliceCard)).toBeNull();
    expect(await pullCount(IDS.bob, bobCard)).toBe(2);
    expect(await tradesMade()).toBe(0);
  });

  it("voids rather than turning a swap into a gift when one side is deleted out", async () => {
    // Removing a player cascades their items away, and an empty side passes per-item checks
    // vacuously: without trade_has_both_sides the recipient would give a card for nothing.
    const { aliceCard, bobCard, mine, theirs } = await deal();
    const { offerId } = await offer([copy(mine[0])], [copy(theirs[0])]);

    // The real chain, not a hand-deleted item: drop the roster entry.
    await sql("DELETE FROM public.event_participants WHERE id = $1", [aliceCard]);
    expect(await count("FROM public.trade_offer_items WHERE offer_id = $1 AND giver_side = 'proposer'", [offerId])).toBe(0); // prettier-ignore

    expect(await accept(offerId, IDS.bob)).toEqual({ ok: false, reason: "voided" });
    expect(await offerStatus(offerId)).toBe("voided");
    // Bob kept both of his: nothing moved, and no trade was announced.
    expect(await pullCount(IDS.bob, bobCard)).toBe(2);
    expect(await tradesMade()).toBe(0);
  });

  it("keeps a settled receipt's item when the card is traded on, and loses it when it is milled", async () => {
    // Accept re-parents, so a receipt can still draw a card traded on (the `received` flag); mill
    // deletes, and the item cascades away. Invisible from TS, so pinned here.
    const { aliceCard, bobCard, mine, theirs } = await deal();
    const { offerId, ok } = await swap([copy(mine[0])], [copy(theirs[0])]);
    expect(ok).toBe(true);
    const itemsLeft = () => count("FROM public.trade_offer_items WHERE offer_id = $1", [offerId]);
    expect(await itemsLeft()).toBe(2);

    // Bob hands Alice's card straight on to a third party. The row moves; the
    // receipt keeps both its items.
    await claim(IDS.carol);
    await sql("UPDATE public.card_copies SET participant_id = $1 WHERE id = $2", [IDS.carol, mine[0]]); // prettier-ignore
    await sql("SELECT public.resync_card_pull($1, $2)", [IDS.bob, aliceCard]);
    expect(await itemsLeft()).toBe(2);

    // Milling needs dust on and a spare first (it refuses `last_copy`), so Alice still owns the
    // card, yet the receipt has lost the item: no flag reaches a deleted row.
    await sql("UPDATE public.events SET dust_enabled = true");
    await giveCopies(IDS.alice, bobCard, ["standard"]);
    const told = "SELECT proposer_gave, recipient_gave FROM public.trades WHERE offer_id = $1";
    const before = await sql(told, [offerId]);
    expect(await rpc("mill_card_copy", [IDS.alice, theirs[0]])).toMatchObject({ ok: true });
    expect(await itemsLeft()).toBe(1);
    // What was written down when it happened still names it, and the receipt reads that.
    expect(before).toEqual([
      {
        proposer_gave: [expect.objectContaining({ kind: "roster", eventParticipantId: aliceCard })],
        recipient_gave: [expect.objectContaining({ kind: "roster", eventParticipantId: bobCard })],
      },
    ]);
    expect(await sql(told, [offerId])).toEqual(before);
  });

  it("refuses somebody accepting an offer that is not theirs", async () => {
    const { mine, theirs } = await deal();
    const { offerId } = await offer([copy(mine[0])], [copy(theirs[0])]);
    // Including the proposer: composing an offer is not accepting it.
    await expect(accept(offerId, IDS.alice)).rejects.toThrow(/not your offer/i);
    await expect(accept(offerId, IDS.carol)).rejects.toThrow(/not your offer/i);
    expect(await offerStatus(offerId)).toBe("pending");
  });

  it("marks the offer accepted, and answers a second accept softly rather than trading twice", async () => {
    const { aliceCard, mine, theirs } = await deal();
    const { offerId, ok } = await swap([copy(mine[0])], [copy(theirs[0])]);
    expect(ok).toBe(true);
    expect(
      await sql("SELECT status, resolved_at IS NOT NULL AS stamped FROM public.trade_offers"),
    ).toEqual([{ status: "accepted", stamped: true }]);

    expect(await accept(offerId, IDS.bob)).toEqual({ ok: false, reason: "resolved" });
    // A double-tap gets a toast, and the cards move once.
    expect(await pullCount(IDS.alice, aliceCard)).toBe(1);
    expect(await tradesMade()).toBe(1);
  });

  it("names the secret that moved, and still publishes no finish", async () => {
    // The feed once regressed to "a secret" because this test pinned the old shape. A name only:
    // `trades` is public and realtime, so never an edition, art path or tier.
    const { bobCard, card, spare, theirs } = await secretSpare();
    // Make the recipient's staked copy a conspicuous finish, so a leak would show.
    await sql("UPDATE public.card_copies SET edition = 'platinum' WHERE id = $1", [theirs[0]]);

    const { tradeId } = await swap([secret(spare)], [copy(theirs[0])]);

    const [row] = await sql<{ proposer_gave: unknown[]; recipient_gave: unknown[] }>(
      "SELECT * FROM public.trades WHERE id = $1",
      [tradeId],
    );
    expect(row).toMatchObject({
      proposer_id: IDS.alice,
      recipient_id: IDS.bob,
      event_id: IDS.event,
      proposer_gave: [{ kind: "secret", secretCardId: card, name: "Gary the Grill" }],
      // The CARD, resolved from the copy — and nothing about the copy itself.
      recipient_gave: [{ kind: "roster", eventParticipantId: bobCard }],
    });

    const blob = JSON.stringify(row.proposer_gave) + JSON.stringify(row.recipient_gave);
    // The pull row's id is not the card's, and it is nobody else's business.
    for (const leak of [spare, "platinum", "edition", theirs[0]]) expect(blob).not.toContain(leak);
  });

  it("raises on an offer that does not exist, to accept and to reopen", async () => {
    await expect(accept(IDS.outsider, IDS.bob)).rejects.toThrow(/not found/i);
    await expect(reopen(IDS.outsider, IDS.bob)).rejects.toThrow(/offer not found/i);
  });
});

describe("two accepts racing over one spare", () => {
  it("produces one winner and one voided offer, and no deadlock", async () => {
    // Mirror-image accepts: locking proposer-then-recipient would deadlock, hence
    // least()/greatest(). Both stake the same copies, so the loser re-validates and voids.
    const { aliceCard, bobCard, mine, theirs } = await deal();
    const first = await offer([copy(mine[0])], [copy(theirs[0])]);
    const second = await createOffer(IDS.bob, IDS.alice, [copy(theirs[0])], [copy(mine[0])]);

    const ACCEPT = "SELECT public.accept_trade_offer($1, $2) AS r";
    const outcomes = await together(
      [ACCEPT, [first.offerId, IDS.bob]],
      [ACCEPT, [second.offerId, IDS.alice]],
    );
    // Either way the race falls, the loser answers 'voided' (since 20261006130000).
    expect(outcomes.filter((o) => o.ok)).toHaveLength(1);
    expect(outcomes.filter((o) => !o.ok && o.reason === "voided")).toHaveLength(1);

    // Exactly one trade happened, and the copies were spent once.
    expect(await tradesMade()).toBe(1);
    expect(await pullCount(IDS.alice, aliceCard)).toBe(1);
    expect(await pullCount(IDS.bob, bobCard)).toBe(1);
    expect(await sql("SELECT status FROM public.trade_offers ORDER BY status")).toEqual([
      { status: "accepted" },
      { status: "voided" },
    ]);
  });
});

describe("reopen_trade_offer", () => {
  /** Alice offers Bob a spare, and the offer is settled. The state every case below starts from. */
  async function settled(status: "declined" | "cancelled" = "declined") {
    const dealt = await deal();
    const { offerId } = await offer([copy(dealt.mine[0])], [copy(dealt.theirs[0])]);
    await settle(offerId, status);
    return { offerId, ...dealt };
  }

  it("puts a declined offer back for the person who declined it", async () => {
    const { offerId } = await settled();

    expect(await reopen(offerId, IDS.bob)).toEqual({ ok: true, counterpartyId: IDS.alice });
    // A pending offer has no resolved_at; with one it would sort under settled.
    expect(await sql("SELECT status, resolved_at FROM public.trade_offers")).toEqual([
      { status: "pending", resolved_at: null },
    ]);
    // And it is a real offer again, not just a row that says pending.
    expect(await accept(offerId, IDS.bob)).toMatchObject({ ok: true });
  });

  it("puts a cancelled offer back for the person who pulled it", async () => {
    const { offerId } = await settled("cancelled");
    expect(await reopen(offerId, IDS.alice)).toEqual({ ok: true, counterpartyId: IDS.bob });
    expect(await offerStatus(offerId)).toBe("pending");
  });

  it("refuses the other side of the same offer, and anybody outside it", async () => {
    // Only the decliner may undo: Alice un-declining would push her offer back at Bob.
    const { offerId } = await settled();
    for (const who of [IDS.alice, IDS.carol]) {
      await expect(reopen(offerId, who)).rejects.toThrow(/not your offer/i);
    }
    expect(await offerStatus(offerId)).toBe("declined");
  });

  it("says so rather than raising when the offer has moved on", async () => {
    // Pending, accepted and voided are all somebody else's answer, and none of
    // them is ours to overwrite. A person gets a sentence, not a stack trace.
    const { mine, theirs } = await deal();
    const { offerId } = await offer([copy(mine[0])], [copy(theirs[0])]);
    expect(await reopen(offerId, IDS.bob)).toEqual({ ok: false, reason: "resolved" });

    await accept(offerId, IDS.bob);
    expect(await reopen(offerId, IDS.bob)).toEqual({ ok: false, reason: "resolved" });
    expect(await offerStatus(offerId)).toBe("accepted");
  });

  it.each([
    ["once the window has closed", "expired", ({ offerId }) => settle(offerId, "declined", 61)],
    [
      // A reopened offer with a spent card would only queue a void and waste the other person's
      // tap.
      "once a staked card has been spent",
      "stale",
      ({ mine, aliceCard }) => dropCopy(mine[1], IDS.alice, aliceCard),
    ],
    [
      // A cascade emptied one side; reopening it would make a gift.
      "once one side has been emptied out from under it",
      "stale",
      ({ theirs }) => sql("DELETE FROM public.card_copies WHERE id = ANY($1::uuid[])", [theirs]),
    ],
    [
      // A row from before the column cannot be trusted, so the undo declines.
      "an offer old enough to have no baseline",
      "stale",
      ({ offerId }) => sql("UPDATE public.trade_offers SET staked_count = NULL WHERE id = $1", [offerId]), // prettier-ignore
    ],
  ] satisfies [string, string, (s: Awaited<ReturnType<typeof settled>>) => Promise<unknown>][])(
    "refuses %s, and leaves it settled",
    async (_, reason, change) => {
      const state = await settled();
      await change(state);
      expect(await reopen(state.offerId, IDS.bob)).toEqual({ ok: false, reason });
      // Left settled, not voided: unlike accept, nothing here is half-finished.
      expect(await offerStatus(state.offerId)).toBe("declined");
    },
  );

  it("refuses once ONE of several staked cards has gone, with both sides intact", async () => {
    // Every surviving item is a spare on both sides, so only the count stops a two-for-two
    // reopening as a one-for-two. Three of each leaves a copy behind.
    const { aliceCard, bobCard, mine, theirs } = await deal(Array<string>(3).fill("standard"));
    await giveCopies(IDS.bob, bobCard, ["standard"]);
    const { offerId } = await offer(mine.slice(0, 2).map(copy), theirs.map(copy));
    await settle(offerId, "declined");

    // One stake cascades away — what removing a rostered player does — leaving
    // three items and a still-valid-looking offer.
    await dropCopy(mine[0], IDS.alice, aliceCard);
    expect(await count("FROM public.trade_offer_items WHERE offer_id = $1", [offerId])).toBe(3);
    // Both sides survive and every remaining card is still a spare, so the three
    // older checks would wave this through on their own.
    expect(await one("SELECT public.trade_has_both_sides($1) AS r", [offerId])).toBe(true);

    expect(await reopen(offerId, IDS.bob)).toEqual({ ok: false, reason: "stale" });
    expect(await offerStatus(offerId)).toBe("declined");
  });

  it("counts the stake at creation and never lets it drift downwards", async () => {
    // The baseline comes from a trigger on the items, and a cascade must not take it down.
    const { mine, theirs } = await deal();
    const { offerId } = await offer([copy(mine[0])], [copy(theirs[0])]);
    const staked = () => one("SELECT staked_count AS r FROM public.trade_offers WHERE id = $1", [offerId]); // prettier-ignore
    expect(await staked()).toBe(2);
    await sql("DELETE FROM public.card_copies WHERE id = $1", [mine[0]]);
    expect(await staked()).toBe(2);
  });
});

describe("a card that changes hands takes its stale stakes with it", () => {
  // Stakes name a copy. Accept used to leave other offers on a moved copy standing, blocking the
  // receiver's mill, sell, re-roll and list; 20261006130000 voids them.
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

  const listingStatus = (id = "") =>
    one<string>("SELECT status AS r FROM public.market_listings WHERE id = $1", [id]);
  const list = (who: string, c: string, price = 25) =>
    rpc("list_card_for_dust", [who, "roster", c, null, price]);

  /** Alice holds `copies` of card A; Bob and Carol each hold two of their own to give back, and
   * Carol one A, so an A she receives is a spare. */
  async function seedThree(copies = 3) {
    const [cardA, cardB, cardC] = await cardIds();
    for (const who of [IDS.alice, IDS.bob, IDS.carol]) await claim(who);
    await giveCopies(IDS.carol, cardA, ["standard"]);
    return {
      cardC,
      alice: await giveRoster(IDS.alice, cardA, copies),
      bob: await giveRoster(IDS.bob, cardB),
      carol: await giveRoster(IDS.carol, cardC),
    };
  }

  it("voids the other offer on a traded copy, and the receiver can list, re-roll and mill it", async () => {
    const { alice, bob, carol } = await seedThree();
    const c1 = alice[0];
    const toBob = await createOffer(IDS.alice, IDS.bob, [copy(c1)], [copy(bob[0])]);
    const toCarol = await createOffer(IDS.alice, IDS.carol, [copy(c1)], [copy(carol[0])]);

    expect(await accept(toCarol.offerId, IDS.carol)).toMatchObject({ ok: true });
    expect(await offerStatus(toBob.offerId)).toBe("voided");
    expect(await copyRow(c1)).toMatchObject({ participant_id: IDS.carol });
    // Bob, tapping Accept on the inbox he rendered before that, is told a card
    // moved on — not that somebody answered the offer.
    expect(await accept(toBob.offerId, IDS.bob)).toEqual({ ok: false, reason: "voided" });

    await dustOn();
    // No 'already_listed', and no 'last_copy' from Alice's dead offer being
    // counted against Carol's commitments.
    const listed = await list(IDS.carol, c1, 10);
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
    const toBob = await createOffer(IDS.alice, IDS.bob, [secret(s1)], [copy(bob[0])]);
    const toCarol = await createOffer(IDS.alice, IDS.carol, [secret(s1)], [copy(carol[0])]);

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
    const askCarol = await createOffer(IDS.bob, IDS.carol, [copy(bob[0])], [copy(carol[0])]);
    const toCarol = await createOffer(IDS.alice, IDS.carol, [copy(alice[0])], [copy(carol[0])]);

    expect(await accept(toCarol.offerId, IDS.carol)).toMatchObject({ ok: true });
    expect(await offerStatus(askCarol.offerId)).toBe("voided");
  });

  it("takes the giver's active listing of the copy off the shelf, and the receiver can list it", async () => {
    const { alice, carol } = await seedThree();
    const c1 = alice[0];
    await dustOn();
    const mine = await list(IDS.alice, c1);
    expect(mine).toMatchObject({ ok: true });
    const toCarol = await createOffer(IDS.alice, IDS.carol, [copy(c1)], [copy(carol[0])]);

    expect(await accept(toCarol.offerId, IDS.carol)).toMatchObject({ ok: true });

    expect(await listingStatus(mine.listingId)).toBe("voided");
    expect(await list(IDS.carol, c1, 30)).toMatchObject({ ok: true });
  });

  it("leaves an offer or a listing on a DIFFERENT copy of the same card standing", async () => {
    const { alice, bob, carol } = await seedThree();
    const [c1, c2, c3] = alice;
    await dustOn();
    const otherListing = await list(IDS.alice, c3);
    expect(otherListing).toMatchObject({ ok: true });
    const otherCopy = await createOffer(IDS.alice, IDS.bob, [copy(c2)], [copy(bob[0])]);
    const toCarol = await createOffer(IDS.alice, IDS.carol, [copy(c1)], [copy(carol[0])]);

    expect(await accept(toCarol.offerId, IDS.carol)).toMatchObject({ ok: true });

    expect(await offerStatus(otherCopy.offerId)).toBe("pending");
    expect(await listingStatus(otherListing.listingId)).toBe("active");
  });

  it("leaves the offer's settled history alone", async () => {
    // Only PENDING offers are touched; a declined one stays declined (reopen
    // still refuses it on its own, because the copy is no longer the giver's).
    const { alice, bob, carol } = await seedThree();
    const c1 = alice[0];
    const declined = await createOffer(IDS.alice, IDS.bob, [copy(c1)], [copy(bob[0])]);
    await settle(declined.offerId, "declined");
    const toCarol = await createOffer(IDS.alice, IDS.carol, [copy(c1)], [copy(carol[0])]);

    expect(await accept(toCarol.offerId, IDS.carol)).toMatchObject({ ok: true });
    expect(await offerStatus(declined.offerId)).toBe("declined");
    expect(await reopen(declined.offerId, IDS.bob)).toEqual({ ok: false, reason: "stale" });
  });

  describe("an accepted Alice-for-Bob swap, and the other stakes it leaves behind", () => {
    // Giving one copy can make another the giver's last; only stakes on that one go with the
    // settle.
    type Seeded = Awaited<ReturnType<typeof seedThree>>;
    const aliceForBob = ({ alice, bob }: Seeded) =>
      createOffer(IDS.alice, IDS.bob, [copy(alice[0])], [copy(bob[0])]);

    it.each([
      [
        "an offer of the giver's now-last copy",
        2,
        ({ alice, carol }) => createOffer(IDS.alice, IDS.carol, [copy(alice[1])], [copy(carol[0])]),
        "voided",
      ],
      [
        // Carol wants Alice's c2: the item's giver is Alice either way.
        "an offer asking the giver for their now-last copy",
        2,
        ({ alice, carol }) => createOffer(IDS.carol, IDS.alice, [copy(carol[0])], [copy(alice[1])]),
        "voided",
      ],
      [
        // Bob gave bob[0] of his card in the accept, leaving bob[1] his last.
        "the recipient's own offer of what is now their last copy",
        3,
        ({ bob, carol }) => createOffer(IDS.bob, IDS.carol, [copy(bob[1])], [copy(carol[0])]),
        "voided",
      ],
      [
        "an offer of a copy that is still a spare",
        3,
        ({ alice, carol }) => createOffer(IDS.alice, IDS.carol, [copy(alice[1])], [copy(carol[0])]),
        "pending",
      ],
      [
        "an offer of a different card",
        2,
        async ({ cardC, carol }) => {
          const aliceC = await giveCopies(IDS.alice, cardC, ["standard", "standard"]);
          return createOffer(IDS.alice, IDS.carol, [copy(aliceC[0])], [copy(carol[0])]);
        },
        "pending",
      ],
      [
        // Each of the three is a spare alone, but together they leave none: trade_leaves_a_copy
        // says no.
        "an offer of several still-spare copies that together would take the last",
        4,
        ({ alice, carol }) => createOffer(IDS.alice, IDS.carol, alice.slice(1).map(copy), [copy(carol[0])]), // prettier-ignore
        "voided",
      ],
      [
        // ...while one giving two of them leaves her one, and stays.
        "an offer of two still-spare copies that leaves one behind",
        4,
        ({ alice, carol }) => createOffer(IDS.alice, IDS.carol, alice.slice(1, 3).map(copy), [copy(carol[0])]), // prettier-ignore
        "pending",
      ],
    ] satisfies [string, number, (s: Seeded) => ReturnType<typeof createOffer>, string][])(
      "settles %s (Alice holding %i)",
      async (_, copies, stake, status) => {
        const seeded = await seedThree(copies);
        const other = await stake(seeded);
        expect(await accept((await aliceForBob(seeded)).offerId, IDS.bob)).toMatchObject({ ok: true }); // prettier-ignore
        expect(await offerStatus(other.offerId)).toBe(status);
      },
    );

    it("frees the giver's now-last copy for a re-roll", async () => {
      const seeded = await seedThree(2);
      await createOffer(IDS.alice, IDS.carol, [copy(seeded.alice[1])], [copy(seeded.carol[0])]);
      expect(await accept((await aliceForBob(seeded)).offerId, IDS.bob)).toMatchObject({ ok: true }); // prettier-ignore
      await dustOn();
      await fund(IDS.alice, 50);
      expect(await rpc("reroll_copy_edition", [IDS.alice, seeded.alice[1], REQ])).toMatchObject({
        ok: true,
      });
    });

    it.each([
      [2, "voided"],
      [3, "active"],
    ])("leaves a listing of her second copy, from a holding of %i, %s", async (copies, status) => {
      const seeded = await seedThree(copies);
      await dustOn();
      const listing = await list(IDS.alice, seeded.alice[1]);
      expect(listing).toMatchObject({ ok: true });
      expect(await accept((await aliceForBob(seeded)).offerId, IDS.bob)).toMatchObject({ ok: true }); // prettier-ignore
      expect(await listingStatus(listing.listingId)).toBe(status);
    });
  });
});
