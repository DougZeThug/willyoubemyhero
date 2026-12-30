// The marketplace against real Postgres: a sale sums to zero (no house cut), never takes a seller's
// last copy, is paid once (replay check before status), and never buys back a daily pull.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  type Answer,
  cardIds,
  claim,
  closeDb,
  copy,
  count,
  createOffer,
  IDS,
  isDenied,
  newClient,
  offerStatus,
  one,
  rpc,
  secret,
  seedEvent,
  sql,
  together,
} from "./helpers";
import { SELL_BY_SECRET_TIER } from "../../src/lib/dust";
import { MARKET_MAX_ACTIVE } from "../../src/lib/market";
import { shelfRefuses, shelfRoom, titlesOf } from "../../src/lib/spare-titles";

afterAll(closeDb);
beforeEach(async () => {
  await seedEvent();
  // Dust ships off, so these tests turn it on; the block at the bottom covers it off.
  await sql("UPDATE public.events SET dust_enabled = true");
});

/** The league day as the RPCs see it (see dust.test.ts): a bare `current_date` is tomorrow's New
 * York date for five hours each evening. */
const NY = "(now() AT TIME ZONE 'America/New_York')::date";

const REQ = (n: string) => `aaaaaaaa-0000-4000-8000-00000000000${n}`;

const balance = (participantId: string) =>
  one<number>("SELECT public.dust_balance($1) AS r", [participantId]);

async function credit(amount: number, participantId: string) {
  // dust_ledger_delta_nonzero is a CHECK, so a zero credit raises rather than
  // doing nothing — which is what a caller asking for no funds means.
  if (amount === 0) return;
  await sql(
    "INSERT INTO public.dust_ledger (participant_id, delta, reason) VALUES ($1, $2, 'admin_adjust')",
    [participantId, amount],
  );
}

/** `copies` copies of one roster card, dated yesterday. `source = 'trade'` so several dodge the
 * pull-only once-a-day index. */
async function holdCopies(
  participantId: string,
  cardId: string,
  copies: number,
  edition = "gold",
  assertedBy = "server",
) {
  const ids: string[] = [];
  for (let i = 0; i < copies; i++) {
    ids.push(
      await one<string>(
        `INSERT INTO public.card_copies
           (participant_id, event_participant_id, edition, source, edition_asserted_by)
         VALUES ($1, $2, $3, 'trade', $4) RETURNING id AS r`,
        [participantId, cardId, edition, assertedBy],
      ),
    );
  }
  await sql("SELECT public.resync_card_pull($1, $2)", [participantId, cardId]);
  return ids;
}

async function seedSecret(name: string, collection: string | null = null) {
  // award_collection_trophy returns NULL for an unknown or inactive set: a name alone is not a set.
  if (collection) {
    await sql(
      `INSERT INTO public.secret_collections (id, label) VALUES ($1, $2)
       ON CONFLICT (id) DO NOTHING`,
      [collection, collection],
    );
  }
  return one<string>(
    `INSERT INTO public.secret_cards (name, art_path, active, collection)
     VALUES ($1, $2, true, $3) RETURNING id AS r`,
    [name, `secrets/${name}/art-1.webp`, collection],
  );
}

/** One secret copy on file, granted (so listable) unless the test says otherwise. */
const pullOf = (participantId: string, cardId: string, tier = "rare", granted = true, day = NY) =>
  one<string>(
    `INSERT INTO public.secret_card_pulls
       (participant_id, secret_card_id, pulled_on, event_id, is_duplicate, granted, tier)
     VALUES ($1, $2, ${day}, $3, false, $4, $5) RETURNING id AS r`,
    [participantId, cardId, IDS.event, granted, tier],
  );

async function heldSecret(
  participantId: string,
  name = "gary",
  tier = "rare",
  collection: string | null = null,
) {
  const cardId = await seedSecret(name, collection);
  return { pullId: await pullOf(participantId, cardId, tier), cardId };
}

type ListOpts = { copyId?: string; pullId?: string; price?: number };
type ListResult = Answer & { price?: number };
const list = (participantId: string, { copyId, pullId, price = 100 }: ListOpts) =>
  rpc<ListResult>("list_card_for_dust", [
    participantId,
    pullId ? "secret" : "roster",
    copyId ?? null,
    pullId ?? null,
    price,
  ]);

/** A listing that has to succeed for the test to mean anything, by its id. */
async function listedId(participantId: string, opts: ListOpts): Promise<string> {
  const res = await list(participantId, opts);
  if (!res.listingId) throw new Error(`Listing refused: ${res.reason ?? "no reason given"}`);
  return res.listingId;
}

type BuyResult = Answer & {
  price?: number;
  balance?: number;
  duplicate?: boolean;
  tier?: string;
  completedCollection?: unknown;
};
const BUY = "SELECT public.buy_market_listing($1, $2, $3) AS r";
const buy = (participantId: string, listingId: string, req = REQ("1")) =>
  one<BuyResult>(BUY, [participantId, listingId, req]);
const cancel = (participantId: string, listingId: string) =>
  rpc("cancel_market_listing", [participantId, listingId]);
const mill = (participantId: string, copyId: string) =>
  rpc<Answer & { awarded?: number }>("mill_card_copy", [participantId, copyId]);

const statusOf = (listingId: string) =>
  one<string>("SELECT status AS r FROM public.market_listings WHERE id = $1", [listingId]);

/** The public "Held by N": one card_pulls row per person who holds the card. */
const packedBy = (cardId: string) =>
  count("FROM public.card_pulls WHERE event_participant_id = $1", [cardId]);

const copyCount = (participantId: string, cardId: string) =>
  count("FROM public.card_copies WHERE participant_id = $1 AND event_participant_id = $2", [
    participantId,
    cardId,
  ]);

const marketRows = (reason: string) =>
  count("FROM public.dust_ledger WHERE reason LIKE $1", [reason]);

/** A listed roster card of Alice's, with Bob funded to buy it. */
async function shelf(price = 100, funds = 500) {
  const [cardId] = await cardIds();
  const [copyId] = await holdCopies(IDS.alice, cardId, 2);
  await credit(funds, IDS.bob);
  return { listingId: await listedId(IDS.alice, { copyId, price }), copyId, cardId };
}

/** Alice holding `copies` of her card, Carol two of hers, both claimed; Bob funded. */
async function aliceAndCarol(copies = 3) {
  const [aliceCard, , carolCard] = await cardIds();
  await claim(IDS.alice);
  await claim(IDS.carol);
  const alice = await holdCopies(IDS.alice, aliceCard, copies);
  const carols = await holdCopies(IDS.carol, carolCard, 2);
  await credit(500, IDS.bob);
  /** Alice offers Carol `give` for Carol's first spare. */
  const offerCarol = (...give: string[]) =>
    createOffer(IDS.alice, IDS.carol, give.map(copy), [copy(carols[0])]);
  return { aliceCard, alice, carols, offerCarol };
}

describe("market_listings", () => {
  it("is unreachable with the publishable key, table and functions alike", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      for (const [text, params] of [
        ["SELECT * FROM public.market_listings", []],
        ["SELECT public.list_card_for_dust($1, 'roster', $2, NULL, 10)", [IDS.alice, IDS.alice]],
        [BUY, [IDS.bob, IDS.alice, REQ("1")]],
        ["SELECT public.cancel_market_listing($1, $2)", [IDS.alice, IDS.alice]],
      ] satisfies [string, unknown[]][]) {
        expect(await isDenied(role, text, params)).toBe(true);
      }
    }
  });

  it.each([
    // Inserted directly: the CHECK is the schema's rule, and keeps a zero price off the ledger.
    ["a zero price", "roster", "card_copy_id", 0],
    ["a negative price", "roster", "card_copy_id", -5],
    ["a price past the ceiling", "roster", "card_copy_id", 10000],
    // And a listing whose kind and target disagree, either way round.
    ["a roster listing that names no copy", "roster", "secret_pull_id", 10],
    ["a secret listing that names a copy", "secret", "card_copy_id", 10],
  ])("refuses %s at the schema", async (_, kind, column, price) => {
    const [cardId] = await cardIds();
    const [copyId] = await holdCopies(IDS.alice, cardId, 2);
    await expect(
      sql(
        `INSERT INTO public.market_listings (seller_id, kind, ${column}, price)
         VALUES ($1, $2, $3, $4)`,
        [IDS.alice, kind, column === "card_copy_id" ? copyId : null, price],
      ),
    ).rejects.toThrow();
  });

  it("takes an ACTIVE listing with the copy when the copy is deleted", async () => {
    // CASCADE, as a live listing on nothing is a Buy button on nothing; a settled one is the
    // seller's receipt and stays (see below).
    const { listingId, copyId } = await shelf();
    await sql("DELETE FROM public.card_copies WHERE id = $1", [copyId]);
    expect(await count("FROM public.market_listings WHERE id = $1", [listingId])).toBe(0);
  });
});

describe("list_card_for_dust", () => {
  it("puts a spare on the shelf", async () => {
    const [cardId] = await cardIds();
    const [spare] = await holdCopies(IDS.alice, cardId, 2);
    const res = await list(IDS.alice, { copyId: spare, price: 250 });
    expect(res).toMatchObject({ ok: true, price: 250 });
    expect(await statusOf(res.listingId ?? "")).toBe("active");
  });

  /** Alice and Bob claimed, Bob with a spare; Alice offers `a` for it. */
  async function staked(a: string) {
    const [, bobCard] = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    const [bobs] = await holdCopies(IDS.bob, bobCard, 2);
    await createOffer(IDS.alice, IDS.bob, [copy(a)], [copy(bobs)]);
  }

  it.each([
    ["somebody else's card", "not_yours", (c: string[]) => list(IDS.bob, { copyId: c[0] })],
    // The rule the whole design hangs off: a sale may never take somebody to zero
    // copies, because the row count per card is the public "Held by N".
    ["an only copy", "last_copy", (c: string[]) => list(IDS.alice, { copyId: c[0] }), 1],
    ["a zero price, without raising", "bad_price", (c: string[]) => list(IDS.alice, { copyId: c[0], price: 0 })], // prettier-ignore
    ["a price past the ceiling, without raising", "bad_price", (c: string[]) => list(IDS.alice, { copyId: c[0], price: 10000 })], // prettier-ignore
    [
      // The multi-listing hole: each listing of a pair passes "hold >= 2" alone.
      "both copies of a pair, so a sale can never take the last one",
      "last_copy",
      async (c: string[]) => {
        expect((await list(IDS.alice, { copyId: c[0] })).ok).toBe(true);
        return list(IDS.alice, { copyId: c[1] });
      },
    ],
    [
      // The same over-commitment wearing a different hat: stake your second copy
      // on an offer, shelve the first, and both settling takes you to zero.
      "a copy whose pair is staked on a pending offer",
      "last_copy",
      async (c: string[]) => {
        await staked(c[0]);
        return list(IDS.alice, { copyId: c[1] });
      },
    ],
  ] satisfies [string, string, (c: string[]) => Promise<Answer>, number?][])(
    "refuses %s",
    async (_, reason, attempt, copies = 2) => {
      const [cardId] = await cardIds();
      const held = await holdCopies(IDS.alice, cardId, copies);
      expect(await attempt(held)).toMatchObject({ ok: false, reason });
    },
  );

  it("refuses a second listing of a copy that is already up, and says which", async () => {
    // Answered here rather than left to market_listings_copy_once, which raises a
    // unique violation and puts a raw Postgres string on a button.
    const [cardId] = await cardIds();
    const [spare] = await holdCopies(IDS.alice, cardId, 2);
    const first = await listedId(IDS.alice, { copyId: spare, price: 100 });
    expect(await list(IDS.alice, { copyId: spare, price: 900 })).toMatchObject({
      ok: false,
      reason: "already_listed",
      listingId: first,
    });
    // And the price did not move. That immutability is what lets a buyer trust
    // the number on the tile.
    expect(await one("SELECT price AS r FROM public.market_listings WHERE id = $1", [first])).toBe(100); // prettier-ignore
  });

  it.each([
    [
      // Allowed: a listing promises rather than destroys, like a copy on several offers. First to
      // settle voids the other.
      "a staked copy while a copy remains uncommitted",
      async () => {
        const [cardId] = await cardIds();
        const [a] = await holdCopies(IDS.alice, cardId, 3);
        await staked(a);
        return { copyId: a };
      },
    ],
    // The rule trading already keeps: no public count rides on holding a secret.
    ["any secret copy, including an only one", () => heldSecret(IDS.alice)],
    [
      // Refused until 20260930120000; the sequence it guarded is pinned below.
      "today's un-granted pull the day it lands",
      async () => ({ pullId: await pullOf(IDS.alice, await seedSecret("fresh"), "rare", false) }),
    ],
  ] satisfies [string, () => Promise<ListOpts>][])("lists %s", async (_, target) => {
    expect((await list(IDS.alice, { ...(await target()), price: 300 })).ok).toBe(true);
  });

  // The rule counts what is open and not which copies it is about: one copy on the shelf and in
  // an offer is two, although it can only leave once. The picker has to say the same, or it hands
  // somebody a copy this refuses.
  it.each([
    ["nothing", 3, () => []],
    ["one of three listed", 3, (a: string) => [() => list(IDS.alice, { copyId: a })]],
    ["one of three in an offer", 3, (a: string) => [() => staked(a)]],
    ["one of three listed and offered", 3, (a: string) => [() => staked(a), () => list(IDS.alice, { copyId: a })]], // prettier-ignore
    ["one of three in two offers", 3, (a: string) => [() => staked(a), () => staked(a)]],
    ["one of four listed and offered", 4, (a: string) => [() => staked(a), () => list(IDS.alice, { copyId: a })]], // prettier-ignore
    ["one of four in an offer", 4, (a: string) => [() => staked(a)]],
    ["one of five in three offers", 5, (a: string) => [() => staked(a), () => staked(a), () => staked(a)]], // prettier-ignore
  ] satisfies [string, number, (a: string) => (() => Promise<unknown>)[]][])(
    "answers what the picker says, with %s",
    async (_, copies, open) => {
      const [cardId] = await cardIds();
      const [a, ...others] = await holdCopies(IDS.alice, cardId, copies);
      const steps = open(a);
      for (const step of steps) await step();
      const promised = { committed: "offer" as const, commitments: steps.length };
      const asShown = [steps.length > 0 ? promised : {}, ...others.map(() => ({}))];
      const offered = shelfRefuses(asShown[1]!, asShown) === undefined;
      expect(await list(IDS.alice, { copyId: others[0] })).toMatchObject(
        offered ? { ok: true } : { ok: false, reason: "last_copy" },
      );
      // And as many of them go as it says are to spare, one after the other, until no copy will.
      const [title] = titlesOf(
        asShown.map((copy, i) => ({
          item: { kind: "roster" as const, copyId: `${i}`, eventParticipantId: cardId!, edition: "gold" as const }, // prettier-ignore
          taken: shelfRefuses(copy, asShown),
          room: shelfRoom(asShown),
        })),
      );
      let went = offered ? 1 : 0;
      for (const copyId of [...others.slice(1), a])
        if ((await list(IDS.alice, { copyId })).ok) went += 1;
      expect(title!.toSpare).toBe(went);
    },
  );

  it("caps one person's shelf so a browse stays readable", async () => {
    // Not an economic rule — the only shape of denial-of-service a marketplace of
    // thirteen people with no pagination has.
    const [cardId] = await cardIds();
    const copies = await holdCopies(IDS.alice, cardId, MARKET_MAX_ACTIVE + 10);
    let refused: string | undefined;
    for (const copyId of copies) {
      refused = (await list(IDS.alice, { copyId, price: 5 })).reason;
      if (refused) break;
    }
    expect(refused).toBe("too_many");
    expect(await count("FROM public.market_listings WHERE status = 'active'")).toBe(
      MARKET_MAX_ACTIVE,
    );
  });
});

describe("cancel_market_listing", () => {
  it("takes a listing back down", async () => {
    const { listingId } = await shelf();
    expect((await cancel(IDS.alice, listingId)).ok).toBe(true);
    expect(await statusOf(listingId)).toBe("cancelled");
  });

  it("refuses somebody else's listing", async () => {
    const { listingId } = await shelf();
    expect(await cancel(IDS.bob, listingId)).toMatchObject({ ok: false, reason: "not_yours" });
    expect(await statusOf(listingId)).toBe("active");
  });

  it("answers a listing that already sold with a toast rather than an error", async () => {
    const { listingId } = await shelf();
    await buy(IDS.bob, listingId);
    expect(await cancel(IDS.alice, listingId)).toMatchObject({ ok: false, reason: "resolved" });
  });

  it("still works once the commissioner switches dust off", async () => {
    // The only RPC in the feature without a dust_enabled() gate, on purpose:
    // switching the economy off must not strand somebody's cards on a shelf.
    const { listingId } = await shelf();
    await sql("UPDATE public.events SET dust_enabled = false");
    expect((await cancel(IDS.alice, listingId)).ok).toBe(true);
  });
});

describe("buy_market_listing", () => {
  it("moves the card and the dust in two ledger rows that sum to zero, and never lowers Held by N", async () => {
    // NO HOUSE CUT. The marketplace moves dust and creates none, which is what
    // keeps the economy's only faucets the mill and the secret sale.
    const { listingId, cardId } = await shelf(120, 500);
    expect(await packedBy(cardId)).toBe(1);

    expect(await buy(IDS.bob, listingId)).toMatchObject({ ok: true, price: 120 });
    expect(await balance(IDS.bob)).toBe(380);
    expect(await balance(IDS.alice)).toBe(120);
    expect(
      await sql(
        `SELECT participant_id, delta, reason, ref FROM public.dust_ledger
          WHERE reason IN ('market_buy', 'market_sale') ORDER BY reason`,
      ),
    ).toEqual([
      { participant_id: IDS.bob, delta: -120, reason: "market_buy", ref: listingId },
      { participant_id: IDS.alice, delta: 120, reason: "market_sale", ref: listingId },
    ]);

    expect(await copyCount(IDS.alice, cardId)).toBe(1);
    expect(await copyCount(IDS.bob, cardId)).toBe(1);
    expect(await statusOf(listingId)).toBe("sold");
    // The number a sale may not touch. Alice keeps a copy because the spare rule
    // says so, and Bob gains a row he did not have — so it can rise, never fall.
    expect(await packedBy(cardId)).toBe(2);
  });

  it("carries the finish, and how the finish was decided, across with the copy", async () => {
    // edition_asserted_by travels untouched, so a hand-asserted platinum still
    // mills at the floor in the buyer's hands. Buying cannot launder a finish.
    const [cardId] = await cardIds();
    const [copyId] = await holdCopies(IDS.alice, cardId, 2, "platinum", "client");
    await credit(500, IDS.bob);
    await buy(IDS.bob, await listedId(IDS.alice, { copyId, price: 10 }));

    expect(
      await one("SELECT to_jsonb(c) AS r FROM public.card_copies c WHERE id = $1", [copyId]),
    ).toMatchObject({
      edition: "platinum",
      edition_asserted_by: "client",
      source: "market",
      // Cleared, or a buyer who pulled this card today collides on
      // card_copies_one_pull_per_day and the whole sale aborts.
      acquired_on: null,
    });

    // And it still mills at the flat floor for its new owner — who needs a second
    // copy first, because the spare rule binds them exactly as it bound Alice.
    await holdCopies(IDS.bob, cardId, 1, "standard");
    expect((await mill(IDS.bob, copyId)).awarded).toBe(5);
  });

  it("lets a copy pulled today be bought by somebody who pulled the same card today", async () => {
    // The acquired_on clear, from the other side: without it this is a unique
    // violation on card_copies_one_pull_per_day and the sale raises.
    const [cardId] = await cardIds();
    const todays = await one<string>(
      `INSERT INTO public.card_copies (participant_id, event_participant_id, acquired_on, source)
       VALUES ($1, $2, ${NY}, 'pull') RETURNING id AS r`,
      [IDS.alice, cardId],
    );
    await sql(
      `INSERT INTO public.card_copies (participant_id, event_participant_id, acquired_on, source)
       VALUES ($1, $2, NULL, 'trade'), ($3, $2, ${NY}, 'pull')`,
      [IDS.alice, cardId, IDS.bob],
    );
    for (const who of [IDS.alice, IDS.bob]) {
      await sql("SELECT public.resync_card_pull($1, $2)", [who, cardId]);
    }
    await credit(200, IDS.bob);
    const listingId = await listedId(IDS.alice, { copyId: todays, price: 10 });
    expect((await buy(IDS.bob, listingId)).ok).toBe(true);
    expect(await copyCount(IDS.bob, cardId)).toBe(2);
  });

  it("refuses your own listing", async () => {
    const { listingId } = await shelf();
    await credit(500, IDS.alice);
    expect(await buy(IDS.alice, listingId)).toMatchObject({ ok: false, reason: "own_listing" });
    expect(await statusOf(listingId)).toBe("active");
  });

  it("refuses an empty wallet without moving anything", async () => {
    const { listingId, cardId } = await shelf(400, 50);
    expect(await buy(IDS.bob, listingId)).toMatchObject({
      ok: false,
      reason: "insufficient",
      balance: 50,
      price: 400,
    });
    expect(await balance(IDS.bob)).toBe(50);
    expect(await copyCount(IDS.bob, cardId)).toBe(0);
    expect(await statusOf(listingId)).toBe("active");
  });

  it("voids a listing whose card has since moved, rather than raising", async () => {
    // A raise would roll the transaction back and the void with it, leaving the
    // listing active and the same failure waiting on every retry.
    const { listingId, copyId, cardId } = await shelf();
    // Alice mills her OTHER copy, so the listed one is now her last.
    const other = await one<string>(
      "SELECT id AS r FROM public.card_copies WHERE participant_id = $1 AND id <> $2",
      [IDS.alice, copyId],
    );
    await mill(IDS.alice, other);

    expect(await buy(IDS.bob, listingId)).toMatchObject({ ok: false, reason: "voided" });
    expect(await statusOf(listingId)).toBe("voided");
    expect(await copyCount(IDS.alice, cardId)).toBe(1);
    expect(await packedBy(cardId)).toBe(1);
  });

  it("answers a retry of a successful buy with the sale it already made, and anybody else with resolved", async () => {
    // Why the replay check comes first: a retry finds its own listing sold, and must not be refused
    // after paying.
    const { listingId } = await shelf(120, 500);
    const first = await buy(IDS.bob, listingId, REQ("7"));
    expect(first.ok).toBe(true);

    expect(await buy(IDS.bob, listingId, REQ("7"))).toEqual(first);
    expect(await balance(IDS.bob)).toBe(380);
    expect(await marketRows("market_buy")).toBe(1);
    // A fresh tap on a sold listing is somebody else's answer.
    expect(await buy(IDS.carol, listingId, REQ("8"))).toMatchObject({
      ok: false,
      reason: "resolved",
    });
  });

  it("refuses a cancelled listing", async () => {
    const { listingId } = await shelf();
    await cancel(IDS.alice, listingId);
    expect(await buy(IDS.bob, listingId)).toMatchObject({ ok: false, reason: "resolved" });
  });
});

describe("buying a secret", () => {
  it.each([
    // A bought card left un-granted would pass for one of the buyer's own pulls.
    ["arrives granted and owned when the buyer had none", "mythic", null, false],
    // The buyer's own copy outranks the rare being bought, so ownership stays put.
    ["arrives as a duplicate when the buyer already owns a better one", "rare", "epic", true],
    // Same rule as a trade: the better copy owns the card, no level is rewritten,
    // and the receipt still says the buyer already had one.
    ["hands the buyer ownership when the copy bought is better than theirs", "mythic", "common", false], // prettier-ignore
  ] as const)("%s", async (_, tier, bobTier, arrivesDuplicate) => {
    const { pullId, cardId } = await heldSecret(IDS.alice, "shared", tier);
    const mine = bobTier && (await pullOf(IDS.bob, cardId, bobTier, true, `${NY} - 2`));
    await credit(500, IDS.bob);

    const bought = await buy(IDS.bob, await listedId(IDS.alice, { pullId, price: 300 }));
    expect(bought).toMatchObject({ ok: true, duplicate: Boolean(bobTier), tier });

    expect(
      await one("SELECT to_jsonb(s) AS r FROM public.secret_card_pulls s WHERE id = $1", [pullId]),
    ).toMatchObject({ participant_id: IDS.bob, granted: true, is_duplicate: arrivesDuplicate });
    if (mine) {
      expect(
        await one("SELECT is_duplicate AS r FROM public.secret_card_pulls WHERE id = $1", [mine]),
      ).toBe(!arrivesDuplicate);
    }
    // The seller's only copy is gone, so they own none of it.
    expect(await count("FROM public.secret_card_pulls WHERE participant_id = $1", [IDS.alice])).toBe(0); // prettier-ignore
  });

  it("cannot hand the seller a second daily pull", async () => {
    // pull, list, sell, pull: the buy grants the moved row, and open_pack replays the first pack
    // anyway.
    await seedSecret("a");
    await seedSecret("b");
    const secretsDealt = async () => {
      const pack = await one<{ cards: { kind: string; pullId?: string }[] }>(
        "SELECT public.open_pack($1, NULL, NULL) AS r",
        [IDS.alice],
      );
      return pack.cards.flatMap((c) => (c.kind === "secret" && c.pullId ? [c.pullId] : []));
    };
    const held = () => count("FROM public.secret_card_pulls WHERE participant_id = $1", [IDS.alice]); // prettier-ignore

    const pulls = await secretsDealt();
    await credit(500, IDS.bob);
    const listing = await listedId(IDS.alice, { pullId: pulls[0], price: 60 });
    expect((await buy(IDS.bob, listing)).ok).toBe(true);
    expect(await held()).toBe(pulls.length - 1);

    expect(await secretsDealt()).toEqual(pulls);
    expect(await held()).toBe(pulls.length - 1);
  });

  it("mints a trophy for a set the buyer just completed", async () => {
    const { pullId } = await heldSecret(IDS.alice, "set-closer", "epic", "the-set");
    await credit(500, IDS.bob);
    const bought = await buy(IDS.bob, await listedId(IDS.alice, { pullId, price: 60 }));
    expect(bought.completedCollection).toBeTruthy();
    // 'trade' rather than a sixth rung on the append-only vocabulary: a purchase
    // is a card changing hands between two members.
    expect(await sql("SELECT participant_id, via FROM public.collection_trophies")).toEqual([
      { participant_id: IDS.bob, via: "trade" },
    ]);
  });
});

describe("a listed card is spoken for", () => {
  it.each([
    ["milled", (copyId: string) => mill(IDS.alice, copyId)],
    [
      "re-rolled",
      async (copyId: string) => {
        await credit(500, IDS.alice);
        return rpc("reroll_copy_edition", [IDS.alice, copyId, REQ("3")]);
      },
    ],
  ])("cannot be %s", async (_, attempt) => {
    const { copyId } = await shelf();
    expect(await attempt(copyId)).toMatchObject({ ok: false, reason: "staked" });
  });

  it("cannot be sold to the house", async () => {
    const { pullId } = await heldSecret(IDS.alice);
    await list(IDS.alice, { pullId, price: 30 });
    expect(await rpc("sell_secret_card", [IDS.alice, pullId])).toMatchObject({
      ok: false,
      reason: "staked",
    });
  });

  it("burns freely once the listing comes down", async () => {
    const { copyId, listingId } = await shelf();
    await cancel(IDS.alice, listingId);
    expect((await mill(IDS.alice, copyId)).ok).toBe(true);
  });

  it("leaves the other copy of the same secret free, and is free again once withdrawn", async () => {
    // What the picker and the Dust desk show for a Mythic that is up and a Rare that is not: see
    // `houseRefuses` and `shelfRefuses` in src/lib/spare-titles.ts.
    const { pullId: mythic, cardId } = await heldSecret(IDS.alice, "gary", "mythic");
    const rare = await one<string>(
      `INSERT INTO public.secret_card_pulls
         (participant_id, secret_card_id, pulled_on, event_id, is_duplicate, granted, tier)
       VALUES ($1, $2, ${NY} - 1, $3, true, true, 'rare') RETURNING id AS r`,
      [IDS.alice, cardId, IDS.event],
    );
    const sell = (pullId: string) =>
      rpc<Answer & { awarded?: number }>("sell_secret_card", [IDS.alice, pullId]);
    const held = () => count("FROM public.secret_card_pulls WHERE participant_id = $1", [IDS.alice]); // prettier-ignore

    const listingId = await listedId(IDS.alice, { pullId: mythic, price: 90 });
    expect(await held()).toBe(2);
    expect(await list(IDS.alice, { pullId: mythic })).toMatchObject({ ok: false, reason: "already_listed" }); // prettier-ignore
    expect(await sell(mythic)).toMatchObject({ ok: false, reason: "staked" });
    // The one that is free goes up and comes back down like any other.
    const second = await listedId(IDS.alice, { pullId: rare, price: 9 });
    expect((await cancel(IDS.alice, second)).ok).toBe(true);
    expect(await sell(rare)).toMatchObject({ ok: true, awarded: SELL_BY_SECRET_TIER.rare });

    expect(await sell(mythic)).toMatchObject({ ok: false, reason: "staked" });
    expect((await cancel(IDS.alice, listingId)).ok).toBe(true);
    expect(await sell(mythic)).toMatchObject({ ok: true, awarded: SELL_BY_SECRET_TIER.mythic });
  });
});

describe("a sale's receipt", () => {
  // The stall is a sale's only record; these used to cascade away when a buyer milled the card.
  const listingRow = (listingId: string) =>
    one("SELECT to_jsonb(m) AS r FROM public.market_listings m WHERE id = $1", [listingId]);

  it("remembers the roster copy it listed, and survives the buyer milling it", async () => {
    const { listingId, copyId, cardId } = await shelf();
    const snapshot = { listed_event_participant_id: cardId, listed_edition: "gold" };
    expect(await listingRow(listingId)).toMatchObject({
      ...snapshot,
      listed_edition_asserted_by: "server",
    });

    // A copy of their own first, so the bought one is a spare they may burn.
    await holdCopies(IDS.bob, cardId, 1);
    expect((await buy(IDS.bob, listingId)).ok).toBe(true);
    expect((await mill(IDS.bob, copyId)).ok).toBe(true);

    expect(await listingRow(listingId)).toMatchObject({
      ...snapshot,
      status: "sold",
      card_copy_id: null,
    });
  });

  it("remembers the secret it listed, and survives the buyer selling it to the house", async () => {
    const { pullId, cardId } = await heldSecret(IDS.alice, "gary", "epic");
    await credit(500, IDS.bob);
    const listingId = await listedId(IDS.alice, { pullId, price: 30 });
    const snapshot = { listed_secret_card_id: cardId, listed_tier: "epic" };
    expect(await listingRow(listingId)).toMatchObject(snapshot);

    expect((await buy(IDS.bob, listingId)).ok).toBe(true);
    expect((await rpc("sell_secret_card", [IDS.bob, pullId])).ok).toBe(true);

    expect(await listingRow(listingId)).toMatchObject({
      ...snapshot,
      status: "sold",
      secret_pull_id: null,
    });
  });

  it("keeps a cancelled listing when the seller later burns the copy", async () => {
    const { listingId, copyId } = await shelf();
    await cancel(IDS.alice, listingId);
    await mill(IDS.alice, copyId);
    expect(await listingRow(listingId)).toMatchObject({ status: "cancelled", card_copy_id: null });
  });

  it("still refuses an active listing that names no card", async () => {
    const { listingId } = await shelf();
    await expect(
      sql("UPDATE public.market_listings SET card_copy_id = NULL WHERE id = $1", [listingId]),
    ).rejects.toThrow(/market_listings_identity_ck/);
  });
});

describe("two people at once", () => {
  it("lets exactly one of two buyers have the listing", async () => {
    const { listingId } = await shelf(100, 0);
    await credit(500, IDS.bob);
    await credit(500, IDS.carol);
    const answers = await together(
      [BUY, [IDS.bob, listingId, REQ("a")]],
      [BUY, [IDS.carol, listingId, REQ("b")]],
    );
    expect(answers.filter((a) => a.ok)).toHaveLength(1);
    expect(answers.filter((a) => a.reason === "resolved")).toHaveLength(1);
    expect(await marketRows("market_buy")).toBe(1);
  });

  it("never lets two sales take a seller's last copy", async () => {
    // The seller lock: forcing in two listings of a pair, as an old race could, proves the buy
    // holds.
    const [cardId] = await cardIds();
    const [a, b] = await holdCopies(IDS.alice, cardId, 2);
    await credit(500, IDS.bob);
    await credit(500, IDS.carol);
    const [first, second] = await sql<{ id: string }>(
      `INSERT INTO public.market_listings (event_id, seller_id, kind, card_copy_id, price)
       VALUES ($1, $2, 'roster', $3, 10), ($1, $2, 'roster', $4, 10) RETURNING id`,
      [IDS.event, IDS.alice, a, b],
    );

    const answers = await together(
      [BUY, [IDS.bob, first.id, REQ("c")]],
      [BUY, [IDS.carol, second.id, REQ("d")]],
    );
    expect(answers.filter((x) => x.ok)).toHaveLength(1);
    expect(answers.filter((x) => x.reason === "voided")).toHaveLength(1);

    // The whole point: Alice still holds one, so the public count did not move.
    expect(await copyCount(IDS.alice, cardId)).toBe(1);
    expect(await packedBy(cardId)).toBe(2);
  });

  it("does not deadlock against a trade between the same two people", async () => {
    // buy and accept lock disjoint top rows, then the same sorted pair, so one queues rather than
    // cycling.
    const [aliceCard, bobCard] = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    const [aliceSpare, aliceOther] = await holdCopies(IDS.alice, aliceCard, 3);
    const [bobs] = await holdCopies(IDS.bob, bobCard, 3);
    await credit(500, IDS.bob);
    const listing = await listedId(IDS.alice, { copyId: aliceSpare, price: 10 });
    // Alice's card, not a second of Bob's — create_trade_offer refuses an offer
    // whose want side is not the recipient's.
    const { offerId } = await createOffer(IDS.bob, IDS.alice, [copy(bobs)], [copy(aliceOther)]);

    // Neither raised, which is the assertion — a deadlock surfaces as a thrown
    // "deadlock detected" rather than as a false answer.
    expect(
      await together(
        [BUY, [IDS.bob, listing, REQ("e")]],
        ["SELECT public.accept_trade_offer($1, $2) AS r", [offerId, IDS.alice]],
      ),
    ).toHaveLength(2);
  });
});

describe("while the switch is off", () => {
  it("refuses to list or buy, and touches nothing", async () => {
    const { listingId } = await shelf(100, 500);
    const [, otherCard] = await cardIds();
    const [spare] = await holdCopies(IDS.alice, otherCard, 2);
    await sql("UPDATE public.events SET dust_enabled = false");

    expect(await list(IDS.alice, { copyId: spare })).toMatchObject({
      ok: false,
      reason: "disabled",
    });
    expect(await buy(IDS.bob, listingId)).toMatchObject({ ok: false, reason: "disabled" });
    expect(await balance(IDS.bob)).toBe(500);
    expect(await statusOf(listingId)).toBe("active");
    expect(await marketRows("market%")).toBe(0);
  });
});

describe("a bought card takes its stale offers with it", () => {
  // 20261006130000: an offer on a bought copy can never settle, and used to block the buyer's
  // actions.
  it("voids pending offers naming the copy, and the buyer can mill it", async () => {
    const { aliceCard, alice, offerCarol } = await aliceAndCarol();
    const [listed, other] = alice;
    await holdCopies(IDS.bob, aliceCard, 1);
    const listing = await listedId(IDS.alice, { copyId: listed, price: 10 });
    const stake = await offerCarol(listed);
    const untouched = await offerCarol(other);

    expect(await buy(IDS.bob, listing)).toMatchObject({ ok: true });

    expect(await offerStatus(stake.offerId)).toBe("voided");
    expect(await offerStatus(untouched.offerId)).toBe("pending");
    expect(await mill(IDS.bob, listed)).toMatchObject({ ok: true });
  });

  it("voids pending offers naming a bought secret, and the buyer can sell it", async () => {
    const { carols } = await aliceAndCarol();
    const { pullId } = await heldSecret(IDS.alice);
    const listing = await listedId(IDS.alice, { pullId, price: 10 });
    const stake = await createOffer(IDS.alice, IDS.carol, [secret(pullId)], [copy(carols[0])]);

    expect(await buy(IDS.bob, listing)).toMatchObject({ ok: true });

    expect(await offerStatus(stake.offerId)).toBe("voided");
    expect(await rpc("sell_secret_card", [IDS.bob, pullId])).toMatchObject({ ok: true });
  });

  /** One copy of Alice's both listed for Bob and staked on an offer to Carol. */
  async function contested() {
    const { alice, offerCarol } = await aliceAndCarol();
    const listing = await listedId(IDS.alice, { copyId: alice[0], price: 10 });
    const { offerId } = await offerCarol(alice[0]);
    return { copyId: alice[0], listing, offerId };
  }

  it("does not deadlock when a buy and an accept race for the same copy", async () => {
    // Each locks its own row then the pair, then wants the other's: SKIP LOCKED leaves it to the
    // loser's re-validation.
    const { copyId, listing, offerId } = await contested();
    const answers = await together(
      [BUY, [IDS.bob, listing, REQ("f")]],
      ["SELECT public.accept_trade_offer($1, $2) AS r", [offerId, IDS.carol]],
    );
    // Exactly one of them moved the copy.
    expect(answers.filter((a) => a.ok)).toHaveLength(1);

    // And whichever lost is settled, not left standing.
    const owner = await one("SELECT participant_id AS r FROM public.card_copies WHERE id = $1", [copyId]); // prettier-ignore
    const bobWon = owner === IDS.bob;
    expect(owner).toBe(bobWon ? IDS.bob : IDS.carol);
    expect(await offerStatus(offerId)).toBe(bobWon ? "voided" : "accepted");
    expect(await statusOf(listing)).toBe(bobWon ? "sold" : "voided");
  });

  describe("a stake somebody else holds is skipped, then settles itself", () => {
    // Holds the lock on purpose so the skip is tested: the settle must not wait
    // (statement_timeout), must leave the row, and its re-validation voids it.
    async function whileHeld(table: string, id: string, settle: string, params: unknown[]) {
      const holder = await newClient();
      const settler = await newClient();
      try {
        await holder.query("BEGIN");
        await holder.query(`SELECT 1 FROM public.${table} WHERE id = $1 FOR UPDATE`, [id]);
        await settler.query("SET statement_timeout = '3s'");
        return (await settler.query<{ r: Answer }>(settle, params)).rows[0].r;
      } finally {
        await holder.end();
        await settler.end();
      }
    }

    it("a buy skips an offer another transaction holds, and the offer voids itself on accept", async () => {
      const { listing, offerId } = await contested();
      expect(await whileHeld("trade_offers", offerId, BUY, [IDS.bob, listing, REQ("9")])).toMatchObject({ ok: true }); // prettier-ignore
      expect(await offerStatus(offerId)).toBe("pending");

      expect(await rpc("accept_trade_offer", [offerId, IDS.carol])).toEqual({
        ok: false,
        reason: "voided",
      });
      expect(await offerStatus(offerId)).toBe("voided");
    });

    it("an accept skips a listing another transaction holds, and the listing voids itself on buy", async () => {
      const { listing, offerId } = await contested();
      expect(await whileHeld("market_listings", listing, "SELECT public.accept_trade_offer($1, $2) AS r", [offerId, IDS.carol])).toMatchObject({ ok: true }); // prettier-ignore
      expect(await statusOf(listing)).toBe("active");

      expect(await buy(IDS.bob, listing, REQ("8"))).toEqual({ ok: false, reason: "voided" });
      expect(await statusOf(listing)).toBe("voided");
    });
  });
});

describe("a sale that leaves the seller's other stakes on the card unable to settle", () => {
  // 20261007120000. Selling one copy can make another the seller's last; a stake
  // on it can never settle, so the sale voids it — and only it.
  it.each([
    ["an offer of their now-last copy", 2, [1], "voided"],
    ["an offer of a copy that is still a spare", 3, [1], "pending"],
    // Four copies, one sold: three left. Giving all three does not leave one,
    // though each is a spare on its own...
    ["an offer of copies that would now take the last together", 4, [1, 2, 3], "voided"],
    // ...while giving two of them still does.
    ["an offer of copies that still leaves one", 4, [1, 2], "pending"],
  ])("settles %s (from %i copies)", async (_, copies, staked, status) => {
    const { alice, offerCarol } = await aliceAndCarol(copies);
    const listing = await listedId(IDS.alice, { copyId: alice[0], price: 10 });
    const { offerId } = await offerCarol(...staked.map((i) => alice[i]));

    expect(await buy(IDS.bob, listing)).toMatchObject({ ok: true });
    expect(await offerStatus(offerId)).toBe(status);
  });

  it.each([
    // Listing two of a pair is refused, but burning the third copy after listing gets there.
    ["voids the seller's other listing once it would take their last copy", 3, "voided"],
    ["leaves the seller's other listing while it is still a spare", 4, "active"],
  ])("%s", async (_, copies, status) => {
    const { alice } = await aliceAndCarol(copies);
    const first = await listedId(IDS.alice, { copyId: alice[0], price: 10 });
    const second = await listedId(IDS.alice, { copyId: alice[1], price: 10 });
    if (copies === 3) expect((await mill(IDS.alice, alice[2])).ok).toBe(true);

    expect(await buy(IDS.bob, first)).toMatchObject({ ok: true });
    expect(await statusOf(second)).toBe(status);
  });
});
