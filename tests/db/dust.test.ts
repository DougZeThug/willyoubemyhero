// The dust economy, against real Postgres.
//
// Three properties live here and nowhere else. A balance can never go negative,
// which no CHECK can enforce because the invariant is over a sum rather than a
// row — the participant row lock is the whole guard, so the concurrency test is
// the one that matters most. Dust cannot be minted faster than the game hands
// it out: the mill and sale rules, not the prices, are what keep the sinks
// meaningful. And no sale may buy back a daily pull — pull, sell, pull is the
// one sequence that would print dust forever. Today's pull sells the day it
// lands since 20260930120000; what stands in front of that sequence now is
// open_pack keying the day on pack_opens and the mint cap counting card_mints,
// neither of which a sale touches.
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
  one,
  rpc,
  seedEvent,
  sql,
  together,
  withSecretRoll,
} from "./helpers";
import { MILL_BY_EDITION, MILL_CLIENT_FLAT, SELL_BY_SECRET_TIER, DUST_PRICES } from "../../src/lib/dust"; // prettier-ignore

afterAll(closeDb);
beforeEach(async () => {
  await seedEvent();
  // Dust ships switched OFF — 20260828120000 defaults events.dust_enabled to
  // false, which is what makes deploying it a no-op. Every test below is about
  // what the economy does once somebody turns it on, so the fixture turns it on;
  // the "while the switch is off" block at the bottom is the other half.
  await sql("UPDATE public.events SET dust_enabled = true");
});

/** Put the switch back where production has it. */
async function switchOff() {
  await sql("UPDATE public.events SET dust_enabled = false");
}

const GUEST = "99999999-9999-4999-8999-999999999999";
type Tier = keyof typeof SELL_BY_SECRET_TIER;

/**
 * The league day, as the RPCs see it.
 *
 * Every function here runs under SET timezone = 'America/New_York' while this
 * session is UTC, so a test that writes `current_date` is writing tomorrow's NY
 * date for five hours every evening — and mill_card_copy would answer `too_fresh`
 * for a copy the test meant to be yesterday's.
 */
const NY = "(now() AT TIME ZONE 'America/New_York')::date";

const seedSecret = (name: string) =>
  one<string>(
    "INSERT INTO public.secret_cards (name, art_path, active) VALUES ($1, $2, true) RETURNING id AS r",
    [name, `secrets/${name}/art-1.webp`],
  );

const balance = (participantId = IDS.alice) =>
  one<number>("SELECT public.dust_balance($1) AS r", [participantId]);
const ledgerRows = () => count("FROM public.dust_ledger");

type Pull = { duplicate: boolean; pullId: string; tier: Tier };
/** Today's pack from the secrets alone, reduced to its first secret slot. */
async function pullSecret(participantId: string | null, guestId: string | null = null) {
  const pack = await one<{ cards: ({ kind: string } & Pull)[] }>(
    "SELECT public.open_pack($1, $2, null) AS r",
    [participantId, guestId],
  );
  const slot = pack.cards.find((c) => c.kind === "secret");
  if (!slot) throw new Error("the pack dealt no secret");
  return slot;
}

/** Pretend every pull and copy on file happened `days` ago. */
async function rewindDay(days = 1) {
  await sql("UPDATE public.secret_card_pulls SET pulled_on = pulled_on - $1::int", [days]);
  await sql(
    "UPDATE public.card_copies SET acquired_on = acquired_on - $1::int WHERE source = 'pull'",
    [days],
  );
  // card_mints as well, or "a later day" never arrives: record_card_pulls asks
  // that table whether this card was already minted today, so a rewind that left
  // it alone would report every seeded copy as still being today's.
  await sql("UPDATE public.card_mints SET minted_on = minted_on - $1::int", [days]);
  // And the pack itself: open_pack answers today's row back rather than dealing
  // again, so a rewind that left it in place would never reach a second pull.
  await sql("UPDATE public.pack_opens SET opened_on = opened_on - $1::int", [days]);
}

/** A pulled copy of Alice's card, `daysAgo` days old. */
async function pulledCopy(daysAgo: number, edition = "standard", assertedBy = "server") {
  const [cardId] = await cardIds();
  const id = await one<string>(
    `INSERT INTO public.card_copies
       (participant_id, event_participant_id, edition, acquired_on, source, edition_asserted_by)
     VALUES ($1, $2, $3, ${NY} - $4::int, 'pull', $5) RETURNING id AS r`,
    [IDS.alice, cardId, edition, daysAgo, assertedBy],
  );
  await sql("SELECT public.resync_card_pull($1, $2)", [IDS.alice, cardId]);
  return { id, cardId };
}

/** Two copies of one card, the older one millable. Returns the spare's id. */
async function twoCopies(edition = "gold", assertedBy = "server") {
  const { id: spareId, cardId } = await pulledCopy(1, edition, assertedBy);
  await pulledCopy(0);
  return { spareId, cardId };
}

/** What card_pulls says Alice holds of a card: the public row and its derived fields. */
const pullRow = (cardId: string) =>
  one<{ pull_count: number; edition: string }>(
    "SELECT to_jsonb(p) AS r FROM public.card_pulls p WHERE participant_id = $1 AND event_participant_id = $2",
    [IDS.alice, cardId],
  );

type SellResult = Answer & { awarded?: number; tier?: string; secretCardId?: string };
const sell = (pullId: string, participantId = IDS.alice) =>
  rpc<SellResult>("sell_secret_card", [participantId, pullId]);

/**
 * One secret on file at a given tier, already sellable.
 *
 * Written directly rather than pulled and rewound, because the tier is what every
 * assertion here is about and `roll_secret_tier()` will not be told what to roll.
 * `granted` is what keeps it out of the daily-slot rule — it is not a row the
 * pack dealt today — which is also true of a real bonus pull.
 */
async function heldSecret(tier = "common", name = "gary") {
  const cardId = await seedSecret(name);
  const pullId = await one<string>(
    `INSERT INTO public.secret_card_pulls
       (participant_id, secret_card_id, pulled_on, event_id, is_duplicate, granted, tier)
     VALUES ($1, $2, ${NY}, $3, false, true, $4) RETURNING id AS r`,
    [IDS.alice, cardId, IDS.event, tier],
  );
  return { pullId, cardId };
}

type MillResult = Answer & { awarded?: number };
const mill = (copyId: string, participantId = IDS.alice) =>
  rpc<MillResult>("mill_card_copy", [participantId, copyId]);

async function credit(amount: number, participantId = IDS.alice) {
  await sql(
    "INSERT INTO public.dust_ledger (participant_id, delta, reason) VALUES ($1, $2, 'admin_adjust')",
    [participantId, amount],
  );
}

/** Stake a copy on a bare pending offer from Alice to Bob. */
async function stake(kind: "roster" | "secret", id: string) {
  const offerId = await one<string>(
    `INSERT INTO public.trade_offers (event_id, proposer_id, recipient_id)
     VALUES ($1, $2, $3) RETURNING id AS r`,
    [IDS.event, IDS.alice, IDS.bob],
  );
  await sql(
    `INSERT INTO public.trade_offer_items (offer_id, giver_side, kind, ${kind === "roster" ? "card_copy_id" : "secret_pull_id"})
     VALUES ($1, 'proposer', $2, $3)`,
    [offerId, kind, id],
  );
}

describe("dust_ledger", () => {
  it("is unreachable with the publishable key, table and functions alike", async () => {
    // isDenied counts any error as a denial, so a positive control for each of
    // these lives further down — otherwise a renamed function would keep passing
    // here while guarding nothing.
    for (const role of ["anon", "authenticated"] as const) {
      for (const [text, params] of [
        ["SELECT * FROM public.dust_ledger", []],
        ["SELECT public.dust_balance($1)", [IDS.alice]],
        ["SELECT public.mill_card_copy($1, $2)", [IDS.alice, IDS.bob]],
        ["SELECT public.sell_secret_card($1, $2)", [IDS.alice, IDS.bob]],
        ["SELECT public.secret_sell_value($1)", ["mythic"]],
        ["SELECT public.buy_bonus_secret_pull($1, $2, $3)", [IDS.alice, IDS.event, IDS.bob]],
        ["SELECT public.reroll_copy_edition($1, $2, $3)", [IDS.alice, IDS.bob, IDS.carol]],
      ] satisfies [string, unknown[]][]) {
        expect(await isDenied(role, text, params), text).toBe(true);
      }
    }
  });

  it("is reachable by service_role, sums signed movements, and refuses ones the rules do not know", async () => {
    // The first read is what makes the revoke above meaningful.
    expect(await balance()).toBe(0);
    await credit(25);
    await credit(-10);
    expect(await balance()).toBe(15);
    await expect(credit(0)).rejects.toThrow();
    await expect(
      sql(
        "INSERT INTO public.dust_ledger (participant_id, delta, reason) VALUES ($1, 5, 'vibes')",
        [IDS.alice],
      ),
    ).rejects.toThrow();
  });

  it("takes somebody's dust with them when they leave the league", async () => {
    await credit(25);
    await sql("DELETE FROM public.participants WHERE id = $1", [IDS.alice]);
    expect(await ledgerRows()).toBe(0);
  });
});

describe.each([
  // card_edition_rank answers 99 for an unknown value and ARRAY[...][99] is NULL.
  // Inside a payout that has to land on the floor, not on an exception.
  ["mill_value", MILL_BY_EDITION, MILL_CLIENT_FLAT, ["mythic"]],
  // Same for secret_tier_rank. 'platinum' is the trap worth naming: it is a real
  // value in the OTHER ladder, which is exactly why the two vocabularies are
  // kept apart.
  ["secret_sell_value", SELL_BY_SECRET_TIER, SELL_BY_SECRET_TIER.common, ["platinum", "MYTHIC", "", "vibes", null]], // prettier-ignore
] as const)("%s", (fn, ladder, floor, unknowns) => {
  const value = (rung: string | null) => one<number>(`SELECT public.${fn}($1) AS r`, [rung]);

  it("mirrors the ladder in src/lib/dust.ts", async () => {
    // The TS side is what the shop prints before the call. Two numbers that
    // disagree would have the sheet promise one payout and the ledger file another.
    for (const [rung, expected] of Object.entries(ladder)) {
      expect(await value(rung), rung).toBe(expected);
    }
  });

  it("pays the floor for a rung it does not recognise, rather than raising", async () => {
    for (const unknown of unknowns) expect(await value(unknown), String(unknown)).toBe(floor);
  });
});

describe("sell_secret_card", () => {
  it("pays each rung the number the ladder pins", async () => {
    for (const [tier, expected] of Object.entries(SELL_BY_SECRET_TIER)) {
      const { pullId } = await heldSecret(tier, `card-${tier}`);
      expect(await sell(pullId), tier).toMatchObject({ ok: true, awarded: expected, tier });
    }
    const total = Object.values(SELL_BY_SECRET_TIER).reduce((a, b) => a + b, 0);
    expect(await balance()).toBe(total);
  });

  it("pays the floor for a level it does not recognise", async () => {
    // A row written before a tier was retired, or by a migration nobody has
    // taught this about. It must land on the floor rather than raise inside a
    // payout — the same direction mill_value errs in.
    const { pullId } = await heldSecret("common");
    await sql("UPDATE public.secret_card_pulls SET tier = 'vibes' WHERE id = $1", [pullId]);
    expect(await sell(pullId)).toMatchObject({ ok: true, awarded: SELL_BY_SECRET_TIER.common });
  });

  it("sells your ONLY copy, which is the headline", async () => {
    // No last-copy rule, deliberately: the rule trade_item_is_spare's secret
    // branch already keeps, since no public count rides on a member holding one.
    const { pullId, cardId } = await heldSecret("mythic");
    expect(await sell(pullId)).toMatchObject({
      ok: true,
      awarded: SELL_BY_SECRET_TIER.mythic,
      secretCardId: cardId,
    });
    expect(await count("FROM public.secret_card_pulls WHERE id = $1", [pullId])).toBe(0);
    expect(await balance()).toBe(SELL_BY_SECRET_TIER.mythic);
  });

  it("sells today's own pull the day it lands, and yesterday's too", async () => {
    // What lets the pack screen offer "Sell for N" on the card it just dealt. No
    // day rule either way: rewindDay is what every mill test uses to reach a
    // later day, and a sale on it still works.
    await seedSecret("only-card");
    const yesterdays = await pullSecret(IDS.alice);
    await rewindDay(1);
    const todays = await pullSecret(IDS.alice);
    const res = await sell(todays.pullId);
    expect(res).toMatchObject({ ok: true, awarded: SELL_BY_SECRET_TIER[todays.tier] });
    expect(await balance()).toBe(res.awarded);
    expect(await sell(yesterdays.pullId)).toMatchObject({ ok: true });
  });

  it("cannot buy back the day's pull — open, sell, open deals nothing new", async () => {
    // THE EXPLOIT, as a test. This used to be closed by refusing the sale; it is
    // closed now by open_pack answering today's pack_opens row back byte-for-byte,
    // which no sale touches. So the second open replays the sold slot, mints no
    // row, and the replayed slot sells for nothing.
    await seedSecret("only-card");
    const first = await pullSecret(IDS.alice);
    const sold = await sell(first.pullId);
    expect(sold).toMatchObject({ ok: true });

    const again = await pullSecret(IDS.alice);
    expect(again.pullId).toBe(first.pullId);
    expect(await count("FROM public.secret_card_pulls WHERE participant_id = $1", [IDS.alice])).toBe(0); // prettier-ignore
    expect(await sell(again.pullId)).toMatchObject({ ok: false, reason: "not_yours" });
    expect(await balance()).toBe(sold.awarded);
  });

  it.each([
    [
      // trade_offer_items.secret_pull_id cascades, so selling a staked copy would
      // silently shrink an offer the counterparty is about to accept.
      "a copy somebody has already been offered",
      "staked",
      async () => {
        const { pullId } = await heldSecret("epic");
        await stake("secret", pullId);
        return [pullId, IDS.alice];
      },
    ],
    [
      // Proved under the lock. The id comes from the verified token, never from a
      // payload — but the row still has to be shown to belong to it.
      "a copy that is not yours",
      "not_yours",
      async () => [(await heldSecret("rare")).pullId, IDS.bob],
    ],
    [
      // The row is gone after the first sale, so the replay is answered not_yours
      // — and the earn-once index is the backstop under that.
      "a second payment for one copy",
      "not_yours",
      async () => {
        const { pullId } = await heldSecret("legendary");
        await sell(pullId);
        return [pullId, IDS.alice];
      },
    ],
    [
      // A guest holds secrets and has no ledger. The row is keyed on guest_id, so
      // no participant id can ever match it.
      "a guest's copy, because dust starts at the claim",
      "not_yours",
      async () => {
        await seedSecret("only-card");
        const pull = await pullSecret(null, GUEST);
        await rewindDay(1);
        return [pull.pullId, IDS.alice];
      },
    ],
    [
      "a missing row, rather than raising",
      "not_yours",
      () => Promise.resolve<[string, string]>([IDS.bob, IDS.alice]),
    ],
  ] satisfies [string, string, () => Promise<[string, string]>][])(
    "refuses %s, paying nothing",
    async (_, reason, setup) => {
      const [pullId, seller] = await setup();
      const held = await count("FROM public.secret_card_pulls WHERE id = $1", [pullId]);
      const ledger = await ledgerRows();
      expect(await sell(pullId, seller)).toMatchObject({ ok: false, reason });
      expect(await count("FROM public.secret_card_pulls WHERE id = $1", [pullId])).toBe(held);
      expect(await ledgerRows()).toBe(ledger);
    },
  );

  it("promotes a duplicate when the owning row is the one sold", async () => {
    // resync_secret_ownership, for the reason accept_trade_offer calls it:
    // `is_duplicate = false` is what four separate counts read as "this person
    // owns this card", so leaving it unset behind a sale would show a vault card
    // that every count says is not theirs.
    const cardId = await seedSecret("gary");
    const insert = (duplicate: boolean, tier: string) =>
      one<string>(
        `INSERT INTO public.secret_card_pulls
           (participant_id, secret_card_id, pulled_on, event_id, is_duplicate, granted, tier)
         VALUES ($1, $2, ${NY} - 1, $3, $4, $4, $5) RETURNING id AS r`,
        [IDS.alice, cardId, IDS.event, duplicate, tier],
      );
    const owning = await insert(false, "common");
    const dupe = await insert(true, "mythic");

    expect(await sell(owning)).toMatchObject({ ok: true });
    expect(await one("SELECT is_duplicate AS r FROM public.secret_card_pulls WHERE id = $1", [dupe])).toBe(false); // prettier-ignore
  });
});

describe("the dupe, now that the credit is folded into the sale", () => {
  it.each([
    ["a member", IDS.alice, null],
    ["a guest, because dust starts at the claim", null, GUEST],
  ])("credits %s nothing when a duplicate lands, and keeps the row", async (_, pid, guest) => {
    // The old behaviour, deleted: a flat 25 paid automatically, ignoring the tier
    // entirely. The duplicate is still the moment the economy answers — it just
    // answers with a card worth selling rather than an automatic payout.
    await seedSecret("only-card");
    await pullSecret(pid, guest);
    // One card in the pool, so tomorrow's pull can only be a duplicate.
    await rewindDay(1);
    expect((await pullSecret(pid, guest)).duplicate).toBe(true);
    expect(await ledgerRows()).toBe(0);
    // The whole trade this release makes. Without a second row there would be no
    // copy to put on the counter, and the duplicate really would be worth zero.
    expect(await count("FROM public.secret_card_pulls")).toBe(2);
  });

  const owners = () =>
    sql("SELECT id, tier, is_duplicate FROM public.secret_card_pulls ORDER BY created_at");

  it("hands ownership to a better duplicate, so each copy sells at the level it rolled", async () => {
    // The double pay this closed. Raising the owned row to the duplicate's level
    // left two mythics where one was rolled, and selling both paid 600. Now the
    // mythic takes ownership, the common becomes the spare, and the two sell for
    // what they are: 300 + 15.
    await seedSecret("only-card");
    const first = await withSecretRoll("common", () => pullSecret(IDS.alice));
    await rewindDay(1);
    const dupe = await withSecretRoll("mythic", () => pullSecret(IDS.alice));
    expect(dupe.duplicate).toBe(true);
    expect(await owners()).toEqual([
      { id: first.pullId, tier: "common", is_duplicate: true },
      { id: dupe.pullId, tier: "mythic", is_duplicate: false },
    ]);

    expect(await sell(first.pullId)).toMatchObject({ ok: true, awarded: SELL_BY_SECRET_TIER.common }); // prettier-ignore
    expect(await sell(dupe.pullId)).toMatchObject({ ok: true, awarded: SELL_BY_SECRET_TIER.mythic }); // prettier-ignore
    expect(await balance()).toBe(315);
  });

  it("hands ownership to a better bought pull the same way", async () => {
    // buy_bonus_secret_pull goes through pull_bonus_secret_card, the streak
    // rung's path too.
    await seedSecret("only-card");
    const first = await withSecretRoll("rare", () => pullSecret(IDS.alice));
    await credit(DUST_PRICES.bonusPull);
    const { pull } = await withSecretRoll(
      "legendary",
      () =>
      rpc<{ pull: Pull }>("buy_bonus_secret_pull", [IDS.alice, IDS.event, "aaaaaaaa-0000-4000-8000-0000000000b1"]), // prettier-ignore
    );
    expect(pull).toMatchObject({ duplicate: true, tier: "legendary" });
    expect(await owners()).toEqual([
      { id: first.pullId, tier: "rare", is_duplicate: true },
      { id: pull.pullId, tier: "legendary", is_duplicate: false },
    ]);
  });
});

describe("today's pack, dusted the day it lands", () => {
  it("lists today's roster spare and secret where the Shop reads them, and burns and sells both", async () => {
    // The Shop's "Burn" and "Sell" lists are getTradeSpares, which reads every
    // card_copies row for this event's cards and every secret_card_pulls row the
    // member holds, with no date in either query. So once the pack has landed,
    // today's copies are on the list, and both RPCs take them.
    //
    // A pool of exactly three — two roster cards and one secret — so open_pack's
    // three picks are all of it and the pack is certain to hold both kinds. A
    // heavy weight only made the secret very likely; with four candidates the
    // draw could still leave it out.
    await sql("DELETE FROM public.event_participants WHERE event_id = $1 AND participant_id = $2", [
      IDS.event,
      IDS.carol,
    ]);
    const ids = await cardIds();
    expect(ids).toHaveLength(2);
    // An older copy of every roster card, so whichever ones the pack deals,
    // today's copy is the second and therefore a spare.
    for (const ep of ids) {
      await sql(
        `INSERT INTO public.card_copies
           (participant_id, event_participant_id, edition, acquired_on, source, edition_asserted_by)
         VALUES ($1, $2, 'standard', ${NY} - 1, 'pull', 'server')`,
        [IDS.alice, ep],
      );
      await sql("SELECT public.resync_card_pull($1, $2)", [IDS.alice, ep]);
    }
    await seedSecret("only-card");

    const pack = await one<{ cards: { kind: string; id: string; pullId?: string; tier?: Tier }[] }>(
      "SELECT public.open_pack($1, null, $2) AS r",
      [IDS.alice, IDS.event],
    );
    expect(pack.cards).toHaveLength(3);
    const [secretSlot] = pack.cards.filter((c) => c.kind === "secret");
    const [rosterSlot] = pack.cards.filter((c) => c.kind === "roster");

    // getTradeSpares' two reads, as it makes them.
    const [todaysCopy] = await sql<{ id: string }>(
      `SELECT id FROM public.card_copies
        WHERE participant_id = $1 AND event_participant_id = ANY($2::uuid[])
          AND event_participant_id = $3 AND acquired_on = ${NY}`,
      [IDS.alice, ids, rosterSlot.id],
    );
    expect(todaysCopy).toBeTruthy();
    const held = await sql<{ id: string }>(
      "SELECT id FROM public.secret_card_pulls WHERE participant_id = $1",
      [IDS.alice],
    );
    expect(held.map((r) => r.id)).toContain(secretSlot.pullId);

    // The spare rule both lists and both RPCs share.
    expect(
      await sql(
        `SELECT public.trade_item_is_spare($1, 'roster', $2, NULL) AS roster,
                public.trade_item_is_spare($1, 'secret', NULL, $3) AS secret`,
        [IDS.alice, todaysCopy.id, secretSlot.pullId],
      ),
    ).toEqual([{ roster: true, secret: true }]);

    expect(await mill(todaysCopy.id)).toMatchObject({ ok: true });
    expect(await sell(secretSlot.pullId ?? "")).toMatchObject({
      ok: true,
      awarded: SELL_BY_SECRET_TIER[secretSlot.tier ?? "common"],
    });
  });
});

describe("the daily mint cap", () => {
  // The cap used to count copies the member currently held today, and every term
  // of that predicate is mutable: accept_trade_offer re-parents the row, sets
  // source = 'trade' and nulls acquired_on, all at once. Trading today's copy
  // away handed the slot back AND took the row out of the partial unique index,
  // so the same pack could be recorded again for a replacement — and the copy the
  // counterparty received escaped mill_card_copy's freshness guard, still priced
  // at the full server rate. Two members with duplicates could swap, re-mint and
  // burn on a loop. card_mints is what makes the budget unspendable.
  const record = (ids: string[]) =>
    rpc<{ recorded: number; editions: Record<string, string> }>("record_card_pulls", [IDS.alice, ids, null]); // prettier-ignore
  const mintsToday = () =>
    count(`FROM public.card_mints WHERE participant_id = $1 AND minted_on = ${NY}`, [IDS.alice]);
  const copiesOf = (participantId: string, ep: string) =>
    count("FROM public.card_copies WHERE participant_id = $1 AND event_participant_id = $2", [participantId, ep]); // prettier-ignore
  /** Alice's copy of her card pulled today. */
  const todays = () =>
    one<string>(
      `SELECT id AS r FROM public.card_copies
        WHERE participant_id = $1 AND source = 'pull' AND acquired_on = ${NY}`,
      [IDS.alice],
    );

  it("does not hand the slot back when the copy is traded away", async () => {
    // THE EXPLOIT, as a test.
    const [aliceCard, bobCard] = await cardIds();
    await claim(IDS.alice);
    await claim(IDS.bob);
    // Alice needs a second copy of the card so the spare rule lets her stake it,
    // and Bob needs a spare of his own — create_trade_offer refuses a one-sided
    // offer.
    await sql(
      `INSERT INTO public.card_copies (participant_id, event_participant_id, source)
       VALUES ($1, $2, 'backfill'), ($3, $4, 'backfill'), ($3, $4, 'backfill')`,
      [IDS.alice, aliceCard, IDS.bob, bobCard],
    );
    await sql("SELECT public.resync_card_pull($1, $2)", [IDS.bob, bobCard]);
    await record([aliceCard]);
    expect(await mintsToday()).toBe(1);

    const bobSpare = await one<string>(
      "SELECT id AS r FROM public.card_copies WHERE participant_id = $1 LIMIT 1",
      [IDS.bob],
    );
    const { offerId } = await createOffer(IDS.alice, IDS.bob, [copy(await todays())], [copy(bobSpare)]); // prettier-ignore
    await rpc("accept_trade_offer", [offerId, IDS.bob]);

    // The copy is Bob's now, so nothing of Alice's is left marked as today's pull.
    expect(await copiesOf(IDS.bob, aliceCard)).toBe(1);

    // And the re-record mints nothing: the mint row outlived the copy.
    const again = await record([aliceCard]);
    expect(await mintsToday()).toBe(1);
    expect(await copiesOf(IDS.alice, aliceCard)).toBe(1);
    // Alice no longer holds a today-pull copy of it, so it is absent from the
    // answer rather than reported as a card she owns.
    expect(again.editions[aliceCard]).toBeUndefined();
  });

  it("does not hand the slot back when the copy is milled, and the mill is allowed", async () => {
    // The mint-and-mill loop: burn today's copy, record the pack again for a
    // replacement, burn that, forever. It used to be closed by refusing the burn;
    // it is closed now by record_card_pulls counting card_mints, which outlives
    // the copy it minted.
    const { cardId } = await pulledCopy(1);
    expect((await record([cardId])).recorded).toBe(1);
    expect(await mill(await todays())).toMatchObject({ ok: true });

    expect((await record([cardId])).recorded).toBe(0);
    expect(await mintsToday()).toBe(1);
    expect(await count("FROM public.card_copies WHERE participant_id = $1", [IDS.alice])).toBe(1);
  });

  it("still answers a plain retry with the finishes it already filed", async () => {
    // The property the old ON CONFLICT DO UPDATE trick was protecting. It is the
    // read-back at the end of the RPC that provides it now.
    const ids = await cardIds();
    const first = await record(ids);
    for (let i = 0; i < 4; i++) {
      expect((await record(ids)).editions).toEqual(first.editions);
    }
    expect(await mintsToday()).toBe(ids.length);
  });
});

describe("mill_card_copy", () => {
  it.each([
    ["by edition for a finish the server decided", "gold", "server", MILL_BY_EDITION.gold],
    // The whole reason edition_asserted_by exists. A hand-filed platinum is worth
    // five, which is what makes forging one pointless.
    ["the flat floor for a finish a phone asserted", "platinum", "client", MILL_CLIENT_FLAT],
  ])("pays %s", async (_, edition, assertedBy, awarded) => {
    const { spareId } = await twoCopies(edition, assertedBy);
    expect(await mill(spareId)).toMatchObject({ ok: true, awarded });
    expect(await balance()).toBe(awarded);
  });

  it("leaves the public count alone, drops the private one, recomputes the finish, and pays once", async () => {
    // "Packed by N" is the ROW count in card_pulls — one row per person per card
    // — and the spare rule guarantees a copy survives, so the row does too.
    // card_pulls.edition is derived from the copies, so milling your gold has to
    // take the advertised finish down with it.
    const { spareId, cardId } = await twoCopies("gold", "server");
    expect(await pullRow(cardId)).toMatchObject({ pull_count: 2, edition: "gold" });

    await mill(spareId);
    expect(await pullRow(cardId)).toMatchObject({ pull_count: 1, edition: "standard" });
    expect(await count("FROM public.card_pulls WHERE event_participant_id = $1", [cardId])).toBe(1); // prettier-ignore

    expect(await mill(spareId)).toMatchObject({ ok: false });
    expect(await balance()).toBe(MILL_BY_EDITION.gold);
  });

  it.each([
    ["your last copy of a card", "last_copy", async () => (await pulledCopy(1)).id, IDS.alice],
    [
      "a copy somebody has already been offered",
      "staked",
      async () => {
        const { spareId } = await twoCopies();
        await stake("roster", spareId);
        return spareId;
      },
      IDS.alice,
    ],
    ["a copy that is not yours", "not_yours", async () => (await twoCopies()).spareId, IDS.bob],
  ])("refuses %s, paying nothing", async (_, reason, target, who) => {
    expect(await mill(await target(), who)).toMatchObject({ ok: false, reason });
    expect(await ledgerRows()).toBe(0);
  });
});

describe("buy_bonus_secret_pull", () => {
  const REQ = (n = "1") => `aaaaaaaa-0000-4000-8000-00000000000${n}`;
  const BUY = "SELECT public.buy_bonus_secret_pull($1, $2, $3) AS r";
  const buy = (requestId = REQ()) =>
    one<Answer & { price?: number; pull?: { completedCollection: unknown } }>(BUY, [IDS.alice, IDS.event, requestId]); // prettier-ignore
  const pulls = (where = "") => count(`FROM public.secret_card_pulls ${where}`);

  beforeEach(() => seedSecret("a-card"));

  it("refuses a balance that cannot cover it, and files nothing", async () => {
    await credit(DUST_PRICES.bonusPull - 1);
    expect(await buy()).toMatchObject({ ok: false, reason: "insufficient" });
    expect(await balance()).toBe(DUST_PRICES.bonusPull - 1);
    expect(await pulls()).toBe(0);
  });

  it("debits and hands over a pull, and answers a repeated tap with the same one", async () => {
    // A lost response on a 150-dust purchase is the worst bug in this release.
    await credit(DUST_PRICES.bonusPull);
    const first = await buy();
    expect(first).toMatchObject({ ok: true, price: DUST_PRICES.bonusPull });
    expect(await buy()).toEqual(first);
    expect(await balance()).toBe(0);
    expect(await pulls()).toBe(1);
  });

  it("leaves the free daily pull alone, and cannot be doubled by it", async () => {
    // The bought pull is inserted granted = true, which is what sidesteps the
    // daily unique index by design. The free pull still gets exactly one row.
    await credit(DUST_PRICES.bonusPull);
    await buy();
    expect((await pullSecret(IDS.alice)).duplicate).toBe(true);
    expect(await pulls("WHERE granted")).toBe(1);
    // And the free one still cannot fire twice.
    await pullSecret(IDS.alice);
    expect(await pulls("WHERE NOT granted")).toBe(1);
  });

  it("never lets two concurrent buys overdraw", async () => {
    // THE TEST THAT MATTERS. No CHECK can enforce this — the invariant is over a
    // sum — so the participant row lock is the entire guard, and a balance read
    // moved above it would let both callers see the same number and both spend.
    await credit(DUST_PRICES.bonusPull + 50);
    const answers = await together(
      [BUY, [IDS.alice, IDS.event, REQ("a")]],
      [BUY, [IDS.alice, IDS.event, REQ("b")]],
    );
    expect(answers.filter((r) => r.ok)).toHaveLength(1);
    expect(await balance()).toBe(50);
  });

  it("says so rather than raising when the pool is empty", async () => {
    await sql("DELETE FROM public.secret_cards");
    await credit(DUST_PRICES.bonusPull);
    expect(await buy()).toMatchObject({ ok: false, reason: "unavailable" });
    expect(await balance()).toBe(DUST_PRICES.bonusPull);
  });

  it("mints a trophy for the set it finishes", async () => {
    // The repair. pull_bonus_secret_card never called award_collection_trophy, so
    // a milestone that completed a set minted nothing — and spending 150 dust on
    // the card that finishes yours would have done the same.
    await sql(
      `INSERT INTO public.secret_collections (id, label) VALUES ('set-a', 'Set A')
       ON CONFLICT DO NOTHING`,
    );
    await sql("UPDATE public.secret_cards SET collection = 'set-a'");
    await credit(DUST_PRICES.bonusPull);
    expect((await buy()).pull?.completedCollection).not.toBeNull();
    expect(await count("FROM public.collection_trophies")).toBe(1);
  });
});

describe("reroll_copy_edition", () => {
  const REQ = (n = 1) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const reroll = (copyId: string, requestId = REQ(), participantId = IDS.alice) =>
    rpc<Answer & { from?: string; to?: string }>("reroll_copy_edition", [participantId, copyId, requestId]); // prettier-ignore

  it("debits, replaces the finish, marks it server-decided, re-derives the best, and answers a repeat with the same roll", async () => {
    const { spareId, cardId } = await twoCopies("gold", "client");
    await credit(DUST_PRICES.reroll);
    const first = await reroll(spareId);
    expect(first).toMatchObject({ ok: true, from: "gold" });
    expect(await reroll(spareId)).toEqual(first);
    expect(await balance()).toBe(0);
    // A re-roll launders a client row into a server one, which is what converges
    // the fleet onto trusted finishes. It is not an exploit: the flat floor is 5
    // and the expected value of a server roll is 8.8, against a 50 dust price.
    expect(await one("SELECT edition_asserted_by AS r FROM public.card_copies WHERE id = $1", [spareId])).toBe("server"); // prettier-ignore
    const best = await one(
      `SELECT edition AS r FROM public.card_copies
        WHERE participant_id = $1 AND event_participant_id = $2
        ORDER BY public.card_edition_rank(edition) ASC LIMIT 1`,
      [IDS.alice, cardId],
    );
    expect((await pullRow(cardId)).edition).toBe(best);
  });

  it("can go down, because a best-of would be a risk-free ratchet", async () => {
    // Statistical, not deterministic: seven rolls in ten are standard, so across
    // enough re-rolls of a platinum at least one has to come back worse. A
    // best-of implementation makes this loop forever.
    const { spareId } = await twoCopies("platinum", "server");
    await credit(DUST_PRICES.reroll * 40);
    let wentDown = false;
    for (let i = 0; i < 40 && !wentDown; i++) {
      await sql("UPDATE public.card_copies SET edition = 'platinum' WHERE id = $1", [spareId]);
      wentDown = (await reroll(spareId, REQ(i))).to !== "platinum";
    }
    expect(wentDown).toBe(true);
  });

  it.each([
    ["a balance that cannot cover it", "insufficient", DUST_PRICES.reroll - 1, IDS.alice, false],
    // Sharper than mill's version: a re-roll deletes nothing, so the counterparty
    // would simply receive a different finish than the offer showed them.
    ["a copy somebody has already been offered", "staked", DUST_PRICES.reroll, IDS.alice, true],
    ["a copy that is not yours", "not_yours", DUST_PRICES.reroll, IDS.bob, false],
  ])("refuses %s, spending nothing", async (_, reason, funds, who, staked) => {
    const { spareId } = await twoCopies();
    await credit(funds, who);
    if (staked) await stake("roster", spareId);
    expect(await reroll(spareId, REQ(), who)).toMatchObject({ ok: false, reason });
    expect(await balance(who)).toBe(funds);
  });
});

describe("while the switch is off", () => {
  // The whole economy behind one flag, checked in SQL rather than only in the
  // handlers, because that is where the money moves. A client that skipped the
  // check still gets refused here.
  const REQ = "cccccccc-0000-4000-8000-000000000001";

  it.each([
    [
      "burning a spare",
      async () => {
        const { spareId } = await twoCopies();
        return {
          attempt: () => mill(spareId),
          probe: () => count("FROM public.card_copies WHERE id = $1", [spareId]),
        };
      },
    ],
    [
      "selling a pull",
      async () => {
        await seedSecret("a-card");
        await credit(DUST_PRICES.bonusPull);
        return {
          attempt: () => rpc("buy_bonus_secret_pull", [IDS.alice, IDS.event, REQ]),
          probe: () => count("FROM public.secret_card_pulls"),
        };
      },
    ],
    [
      "re-rolling a finish",
      async () => {
        const { spareId } = await twoCopies("gold", "server");
        await credit(DUST_PRICES.reroll);
        return {
          attempt: () => rpc("reroll_copy_edition", [IDS.alice, spareId, REQ]),
          probe: () => one("SELECT edition AS r FROM public.card_copies WHERE id = $1", [spareId]),
        };
      },
    ],
    [
      "selling a secret",
      async () => {
        const { pullId } = await heldSecret("legendary");
        return {
          attempt: () => sell(pullId),
          probe: () => count("FROM public.secret_card_pulls WHERE id = $1", [pullId]),
        };
      },
    ],
  ] satisfies [
    string,
    () => Promise<{ attempt: () => Promise<Answer>; probe: () => Promise<unknown> }>,
  ][])(
    // prettier-ignore
    "says so rather than %s, and touches nothing",
    async (_, setup) => {
      const { attempt, probe } = await setup();
      const before = { held: await probe(), balance: await balance() };
      await switchOff();
      expect(await attempt()).toEqual({ ok: false, reason: "disabled" });
      // Refused before it touched anything.
      expect({ held: await probe(), balance: await balance() }).toEqual(before);
    },
  );

  it("pays nothing at all for a duplicate secret, and leaves the pull itself working", async () => {
    // The decision behind the switch: no ledger row while it is off. A balance
    // built out of history nobody knew was being scored — during a stretch when
    // burning was unavailable — would be lopsided towards whoever pulled most.
    // Since the credit was folded into the sale this is the sale being refused
    // rather than the credit being skipped, but the property is the same one.
    //
    // The economy is off, not the game. A dupe still lands, still takes
    // ownership when it rolled better, still counts — it simply pays nothing.
    await seedSecret("only-card");
    await switchOff();
    const first = await pullSecret(IDS.alice);
    expect(first).toMatchObject({ duplicate: false, pullId: expect.any(String) });
    await rewindDay(1);

    expect((await pullSecret(IDS.alice)).duplicate).toBe(true);
    expect(await ledgerRows()).toBe(0);
  });

  it("is off by default, which is what makes deploying it a no-op", async () => {
    // seedEvent inserts a plain event and the beforeEach above switches it on;
    // this asserts the column's own default rather than the fixture's choice.
    expect(
      await one(
        "INSERT INTO public.events (name, year, active) VALUES ('Defaults', 2027, false) RETURNING dust_enabled AS r",
      ),
    ).toBe(false);
  });

  it("reads off the ACTIVE event, and calls no active event off", async () => {
    // dust_ledger carries no event id — a balance is a fact about a person, not
    // about a combine — so there is one answer rather than one per event.
    await sql("UPDATE public.events SET active = false");
    expect(await one("SELECT public.dust_enabled() AS r")).toBe(false);
  });
});
