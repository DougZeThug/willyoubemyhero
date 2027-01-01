// The pull ledger against real Postgres. A row per card IS its count of distinct packers, held by
// the composite key, so the tests that matter hammer one pair and watch the count stay put.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { cardIds, closeDb, count, isDenied, IDS, one, seedEvent, sql, together } from "./helpers";

afterAll(closeDb);
beforeEach(seedEvent);

const NOBODY = "00000000-0000-4000-8000-0000000000ee";

/** What record_card_pulls answers with since editions moved server-side. */
type RecordResult = { recorded: number; editions: Record<string, string> };

const record = (participantId: string, ids: string[], editions: string[] | null = null) =>
  one<RecordResult>("SELECT public.record_card_pulls($1, $2, $3) AS r", [
    participantId,
    ids,
    editions,
  ]);

/** Pretend the last pack was `days` ago. The once-a-day rule lives on `card_copies.acquired_on`, so
 * rewinding only the `last_pulled_at` stamp would leave the copy dated today and mint nothing. */
async function rewindDay(days = 1) {
  await sql("UPDATE public.card_pulls SET last_pulled_at = last_pulled_at - make_interval(days => $1)", [days]); // prettier-ignore
  await sql(
    "UPDATE public.card_copies SET acquired_on = acquired_on - $1::int WHERE source = 'pull'",
    [days],
  );
  // card_mints too: record_card_pulls asks it whether the card was minted today.
  await sql("UPDATE public.card_mints SET minted_on = minted_on - $1::int", [days]);
}

/** Alice's card_pulls row for one card. */
const pullRow = (ep: string, participantId = IDS.alice) =>
  one<{ pull_count: number; edition: string }>(
    "SELECT to_jsonb(p) AS r FROM public.card_pulls p WHERE participant_id = $1 AND event_participant_id = $2",
    [participantId, ep],
  );

/** How many distinct people have packed each card — a plain row count, by design. */
async function counts(): Promise<Record<string, number>> {
  const rows = await sql<{ event_participant_id: string; n: number }>(
    `SELECT event_participant_id, count(*)::int AS n
       FROM public.card_pulls GROUP BY event_participant_id`,
  );
  return Object.fromEntries(rows.map((r) => [r.event_participant_id, r.n]));
}

const rowCount = () => count("FROM public.card_pulls");

/** The finish Postgres derives today, on the league day: the RPC runs in New York time and this
 * session in UTC, which used to fail nightly for five hours either side of midnight. */
const derive = (participantId: string, eventParticipantId: string) =>
  one<string>(
    "SELECT public.roll_card_edition($1, $2, (now() AT TIME ZONE 'America/New_York')::date) AS r",
    [participantId, eventParticipantId],
  );

/** The best finish Alice holds in copies of a card, which card_pulls.edition must track. */
const bestHeld = (ep: string) =>
  one<string>(
    `SELECT edition AS r FROM public.card_copies
      WHERE participant_id = $1 AND event_participant_id = $2
      ORDER BY public.card_edition_rank(edition) ASC LIMIT 1`,
    [IDS.alice, ep],
  );

describe("grants", () => {
  it.each([
    // Unrevoked, the browser key could credit itself the whole roster in any finish. isDenied
    // swallows every error, so the control below proves this signature still exists.
    ["record_card_pulls", "SELECT public.record_card_pulls($1, $2, $3)", [IDS.alice, [], null]],
    ["roll_card_edition", "SELECT public.roll_card_edition($1, $2, current_date)", [IDS.alice, IDS.bob]], // prettier-ignore
    ["adopt_card_copies", "SELECT public.adopt_card_copies($1, $2, NULL)", [IDS.alice, []]],
    ["resolve_card_restore", "SELECT public.resolve_card_restore($1, $2, $3, true)", [IDS.event, IDS.alice, IDS.bob]], // prettier-ignore
    ["the restore list", "SELECT * FROM public.card_restore_requests", []],
  ] satisfies [string, string, unknown[]][])(
    "keep %s from the publishable key",
    async (_, text, params) => {
      // prettier-ignore
      for (const role of ["anon", "authenticated"] as const) {
      expect(await isDenied(role, text, params)).toBe(true);
    }
    },
  );

  it("lets service_role record, which is what makes the revoke meaningful", async () => {
    // The positive control: run as owner, a vanished signature throws instead of silently passing.
    expect(await record(IDS.alice, [])).toEqual({ recorded: 0, editions: {} });
    expect(await rowCount()).toBe(0);
  });
});

describe("record_card_pulls", () => {
  it("records one server-derived, server-asserted row per card, and answers with a map keyed by card", async () => {
    // The premise of the whole migration: a phone can claim what it likes and the
    // stored finish is still the one Postgres derived.
    const ids = await cardIds();
    const res = await record(IDS.alice, ids, ["platinum", "platinum", "platinum"]);
    expect(res.recorded).toBe(3);
    expect(Object.keys(res.editions).sort()).toEqual([...ids].sort());
    for (const ep of ids) {
      expect(res.editions[ep]).toBe(await derive(IDS.alice, ep));
      expect((await pullRow(ep)).edition).toBe(res.editions[ep]);
    }
    expect(await counts()).toEqual({ [ids[0]]: 1, [ids[1]]: 1, [ids[2]]: 1 });
    expect(
      await sql("SELECT DISTINCT edition_asserted_by FROM public.card_copies WHERE participant_id = $1", [IDS.alice]), // prettier-ignore
    ).toEqual([{ edition_asserted_by: "server" }]);
  });

  it("still resolves the two-argument call, for a client that predates editions", async () => {
    // `_editions` DEFAULT NULL keeps old cached bundles resolving mid-rollout; the RPC derives the
    // finish.
    const [ep] = await cardIds();
    expect(await one("SELECT public.record_card_pulls($1, $2) AS r", [IDS.alice, [ep]])).toMatchObject({ recorded: 1 }); // prettier-ignore
    expect((await pullRow(ep)).edition).toBe(await derive(IDS.alice, ep));
  });

  it("answers a replay with what it already stored, and counts nothing twice", async () => {
    // Anti-ratchet: replays are normal, so a re-draw would climb to platinum. Fifty calls, one row
    // each, and a card filed today still passes the cap on retry.
    const ids = await cardIds();
    const first = await record(IDS.alice, ids);
    for (let i = 0; i < 50; i++) {
      expect((await record(IDS.alice, ids)).editions).toEqual(first.editions);
    }
    expect(await rowCount()).toBe(3);
    for (const ep of ids) expect((await pullRow(ep)).pull_count).toBe(1);
  });

  it("bumps the invisible pull_count on a later day, keeping the best finish and the visible number", async () => {
    // resync_card_pull still owns card_pulls.edition, and a second day's copy of
    // the same card is where a better finish can arrive.
    const [ep] = await cardIds();
    await record(IDS.alice, [ep]);
    await rewindDay(1);
    await record(IDS.alice, [ep]);
    expect(await pullRow(ep)).toMatchObject({ pull_count: 2, edition: await bestHeld(ep) });
    expect((await counts())[ep]).toBe(1);
  });

  it("still moves last_pulled_at on a replay, which is what makes the day check work", async () => {
    const [ep] = await cardIds();
    await record(IDS.alice, [ep]);
    await rewindDay(2);
    await record(IDS.alice, [ep]);
    // Both sides in league time: a bare current_date is tomorrow in UTC every night until New York
    // midnight.
    expect(
      await one(
        `SELECT (last_pulled_at AT TIME ZONE 'America/New_York')::date
              = (now() AT TIME ZONE 'America/New_York')::date AS r
           FROM public.card_pulls WHERE event_participant_id = $1`,
        [ep],
      ),
    ).toBe(true);
  });

  it("counts two people on the same card as two, each in their own finish", async () => {
    const [ep] = await cardIds();
    await record(IDS.alice, [ep]);
    await record(IDS.bob, [ep]);
    expect((await counts())[ep]).toBe(2);
    for (const who of [IDS.alice, IDS.bob]) {
      expect((await pullRow(ep, who)).edition).toBe(await derive(who, ep));
    }
  });

  it.each([
    // A pack dealt from a bundle that has since changed must still record the
    // cards that are still real.
    ["drops an unknown card rather than failing the whole pack", IDS.alice, (ids: string[]) => [ids[0], NOBODY, ids[1]], 2], // prettier-ignore
    // ON CONFLICT cannot affect the same row twice in one INSERT — the DISTINCT
    // in the RPC is what stops that raising.
    ["survives a duplicated id inside one call", IDS.alice, (ids: string[]) => [ids[0], ids[0], ids[0]], 1], // prettier-ignore
    // A member token stays valid for 90 days; the participant behind it might not.
    ["records nothing, and does not raise, for a participant who no longer exists", NOBODY, (ids: string[]) => ids, 0], // prettier-ignore
  ])("%s", async (_, who, pack, recorded) => {
    expect((await record(who, pack(await cardIds()))).recorded).toBe(recorded);
    expect(await rowCount()).toBe(recorded);
  });

  it.each([
    // Unlike the secret ledger, there is nothing to preserve here — this is a
    // decorative count, not a record of what somebody found.
    ["lets a card be deleted, and takes its pull rows with it", (ids: string[]) => sql("DELETE FROM public.event_participants WHERE id = $1", [ids[0]]), 2], // prettier-ignore
    ["takes a person's pulls with them when they leave the league", () => sql("DELETE FROM public.participants WHERE id = $1", [IDS.alice]), 0], // prettier-ignore
  ])("%s", async (_, remove, left) => {
    const ids = await cardIds();
    await record(IDS.alice, ids);
    await remove(ids);
    expect(await rowCount()).toBe(left);
  });

  it.each([
    // The rule is the schema's, not the RPC's.
    ["a second card_pulls row for the same person and card", "INSERT INTO public.card_pulls (participant_id, event_participant_id) VALUES ($1, $2)"], // prettier-ignore
    // Unlike `edition`, this column IS money, so an unrecognised value has to be
    // a write that fails rather than a payout that guesses.
    ["a copy whose provenance the payout rules do not know", "INSERT INTO public.card_copies (participant_id, event_participant_id, edition_asserted_by) VALUES ($1, $2, 'trustme')"], // prettier-ignore
  ])("refuses %s, inserted directly", async (_, insert) => {
    const [ep] = await cardIds();
    await record(IDS.alice, [ep]);
    await expect(sql(insert, [IDS.alice, ep])).rejects.toThrow();
  });

  it("leaves a hand-filed copy labelled client", async () => {
    // The default is what keeps history honest: those editions did come off a
    // phone, and mill_card_copy pays the flat floor for exactly this reason.
    const [ep] = await cardIds();
    expect(
      await one(
        `INSERT INTO public.card_copies (participant_id, event_participant_id, edition, source)
         VALUES ($1, $2, 'platinum', 'grant') RETURNING edition_asserted_by AS r`,
        [IDS.alice, ep],
      ),
    ).toBe("client");
  });

  it("mints nothing more once the day's mint is on file, even if the copy goes", async () => {
    // Once asserted the same finish re-minted; since 20260827120000 card_mints stops any re-mint,
    // which closes the trade-and-remint loop (dust.test.ts drives it).
    const [ep] = await cardIds();
    await record(IDS.alice, [ep]);
    await sql("DELETE FROM public.card_copies WHERE participant_id = $1", [IDS.alice]);

    expect(await record(IDS.alice, [ep])).toEqual({ recorded: 0, editions: {} });
    expect(await count("FROM public.card_mints WHERE participant_id = $1", [IDS.alice])).toBe(1);
  });

  it("rations the day's minting rather than trusting the payload", async () => {
    // Hand-posted roster ids were once harmless; with card copies, and dust, every extra copy is
    // currency.
    await sql(
      `INSERT INTO public.participants (id, name, active)
       SELECT gen_random_uuid(), 'Extra ' || g, true FROM generate_series(1, 8) g`,
    );
    await sql(
      `INSERT INTO public.event_participants (event_id, participant_id, running_order)
       SELECT $1, p.id, 10 + row_number() OVER (ORDER BY p.id)
         FROM public.participants p WHERE p.name LIKE 'Extra %'`,
      [IDS.event],
    );
    const ids = await cardIds();
    expect(ids.length).toBeGreaterThan(6);

    const res = await record(IDS.alice, ids);
    expect(res.recorded).toBe(6);
    expect(Object.keys(res.editions)).toHaveLength(6);
  });
});

describe("card_edition_rank", () => {
  it("orders the ladder rarest first", async () => {
    const [row] = await sql<Record<string, number>>(
      `SELECT public.card_edition_rank('platinum') AS platinum,
              public.card_edition_rank('gold')     AS gold,
              public.card_edition_rank('silver')   AS silver,
              public.card_edition_rank('bronze')   AS bronze,
              public.card_edition_rank('standard') AS standard,
              public.card_edition_rank('legendary') AS unknown,
              public.card_edition_rank(NULL)        AS missing`,
    );
    expect(row.platinum).toBeLessThan(row.gold);
    expect(row.gold).toBeLessThan(row.silver);
    expect(row.silver).toBeLessThan(row.bronze);
    expect(row.bronze).toBeLessThan(row.standard);
    // Last, so a real finish can still displace a corrupt stored value.
    expect(row.unknown).toBeGreaterThan(row.standard);
    expect(row.missing).toBeGreaterThan(row.standard);
  });
});

describe("roll_card_edition", () => {
  it("gives the same triple the same finish every time", async () => {
    const [ep] = await cardIds();
    expect(await derive(IDS.alice, ep)).toBe(await derive(IDS.alice, ep));
  });

  it("walks the same ladder card-edition.ts does", async () => {
    // The TS mirror: WEIGHT_BP sets the rung widths and Postgres must land on them.
    const rows = await sql<{ edition: string; n: number }>(`
      SELECT public.roll_card_edition(gen_random_uuid(), gen_random_uuid(), current_date) AS edition,
             count(*)::int AS n
        FROM generate_series(1, 40000)
       GROUP BY 1
    `);
    const share: Record<string, number | undefined> = Object.fromEntries(
      rows.map((r) => [r.edition, r.n / 40000]),
    );
    // Generous bands: this is a distribution test on 40k draws, and a tight one
    // would flake nightly for no signal. It still fails loudly if a rung moves.
    for (const [edition, low, high] of [
      ["standard", 0.66, 0.74],
      ["bronze", 0.15, 0.21],
      ["silver", 0.06, 0.1],
      ["gold", 0, 0.05],
      ["platinum", 0, 0.015],
    ] as const) {
      const got = share[edition] ?? 0;
      expect(got, edition).toBeGreaterThanOrEqual(low);
      expect(got, edition).toBeLessThan(high);
    }
  });
});

describe("adopt_card_copies", () => {
  // Guest-to-member handover, the last unrationed mint: it trusted the phone's finish, held no lock
  // and joined any roster. 20260902120000 closed all three.
  const ADOPT = "SELECT public.adopt_card_copies($1, $2, $3) AS r";
  const adopt = (ids: string[], editions: string[] | null = null) =>
    one<number>(ADOPT, [IDS.alice, ids, editions]);

  const copies = () =>
    sql<{ event_participant_id: string; edition: string; source: string; edition_asserted_by: string }> // prettier-ignore
    (
      `SELECT event_participant_id, edition, source, edition_asserted_by
         FROM public.card_copies WHERE participant_id = $1 ORDER BY event_participant_id, source`,
      [IDS.alice],
    );

  /** A recorded pack. A guest's slots carry no `edition`: nothing was minted for them. */
  const dealt = (ids: string[], slot: Record<string, unknown> = {}) =>
    sql(
      `INSERT INTO public.pack_opens (participant_id, opened_on, card_count, cards)
       VALUES ($1, DATE '2026-09-10', $2, $3::jsonb)`,
      [IDS.alice, ids.length, JSON.stringify(ids.map((id) => ({ kind: "roster", id, ...slot })))],
    );

  const waiting = async () =>
    (
      await sql<{ event_participant_id: string }>(
        "SELECT event_participant_id FROM public.card_restore_requests WHERE participant_id = $1",
        [IDS.alice],
      )
    ).map((r) => r.event_participant_id);

  const resolve = (ep: string, restore: boolean) =>
    one<boolean>("SELECT public.resolve_card_restore($1, $2, $3, $4) AS r", [
      IDS.event,
      IDS.alice,
      ep,
      restore,
    ]);

  it("files only cards a recorded pack dealt, and lists the rest for the commissioner", async () => {
    const [backed, claimed] = await cardIds();
    await dealt([backed]);
    expect(await adopt([backed, claimed])).toBe(1);
    expect((await copies()).map((r) => r.event_participant_id)).toEqual([backed]);
    expect(await waiting()).toEqual([claimed]);
  });

  it("does not file a member's own pack slot a second time", async () => {
    // Its copy was minted when the pack opened, so an id from it must not mint again after a trade.
    const [ep] = await cardIds();
    await dealt([ep], { edition: "standard" });
    expect(await adopt([ep])).toBe(0);
    expect(await copies()).toEqual([]);
  });

  it("restores a listed card once when the commissioner says yes", async () => {
    const [ep] = await cardIds();
    await adopt([ep]);
    expect(await resolve(ep, true)).toBe(true);
    expect(await resolve(ep, true)).toBe(false);
    expect((await copies()).map((r) => [r.edition, r.source])).toEqual([["standard", "grant"]]);
    expect(await waiting()).toEqual([]);
  });

  it("never lists a dismissed card again", async () => {
    const [ep] = await cardIds();
    await adopt([ep]);
    expect(await resolve(ep, false)).toBe(true);
    expect(await adopt([ep])).toBe(0);
    expect(await copies()).toEqual([]);
    expect(await waiting()).toEqual([]);
  });

  it("files one standard copy of each card not already held, ignoring the finish the phone claims", async () => {
    // The guest's finish is the phone's word, and card_pulls derives from copies, so 'platinum'
    // stuck everywhere.
    const ids = await cardIds();
    await dealt([ids[0], ids[1]]);
    expect(await adopt([ids[0], ids[1]], ["platinum", "gold"])).toBe(2);
    expect((await copies()).map((r) => [r.edition, r.source, r.edition_asserted_by])).toEqual([
      ["standard", "adopt", "client"],
      ["standard", "adopt", "client"],
    ]);
    expect(
      await sql("SELECT pull_count, edition FROM public.card_pulls WHERE participant_id = $1", [IDS.alice]), // prettier-ignore
    ).toEqual([
      { pull_count: 1, edition: "standard" },
      { pull_count: 1, edition: "standard" },
    ]);
  });

  it("skips a card from another event", async () => {
    // A guest's pack is dealt from the live roster and nothing else, so an id
    // from another event is not a card the phone could honestly hold.
    const OLD_EVENT = "00000000-0000-4000-8000-0000000000fd";
    await sql(
      "INSERT INTO public.events (id, name, year, active) VALUES ($1, 'Last year', 2025, false)",
      [OLD_EVENT],
    );
    const old = await one<string>(
      `INSERT INTO public.event_participants (event_id, participant_id, running_order)
       VALUES ($1, $2, 1) RETURNING id AS r`,
      [OLD_EVENT, IDS.bob],
    );
    const [ep] = await cardIds();
    await dealt([old, ep]);
    expect(await adopt([old, ep])).toBe(1);
    expect((await copies()).map((r) => r.event_participant_id)).toEqual([ep]);
  });

  it.each([
    // The old NOT EXISTS guard went true again after a mill or trade, so every sign-in paid out 5
    // dust.
    ["adopted", (ep: string) => adopt([ep]).then((n) => expect(n).toBe(1))],
    // Noted anyway, and adoption refuses a held card, which is why recording the pack first is
    // safe.
    ["pulled", (ep: string) => record(IDS.alice, [ep]).then(({ recorded }) => expect(recorded).toBe(1))], // prettier-ignore
  ])("considers each card once, ever, once it was %s", async (_, first) => {
    const [ep] = await cardIds();
    await dealt([ep]);
    await first(ep);
    expect(await adopt([ep])).toBe(0);
    expect(await copies()).toHaveLength(1);
    await sql("DELETE FROM public.card_copies WHERE participant_id = $1", [IDS.alice]);
    expect(await adopt([ep])).toBe(0);
    expect(await copies()).toEqual([]);
    expect(await count("FROM public.card_adoptions WHERE participant_id = $1", [IDS.alice])).toBe(1); // prettier-ignore
  });

  it("mints a SECOND, re-rolled copy when a pack is recorded after the same cards were adopted", async () => {
    // B-07: adoption writes no mint, so re-recording an adopted pack duplicates its cards and
    // re-decides their finish. The RPC is right; the pack screen must not ask.
    const ids = await cardIds();
    await dealt([ids[0], ids[1]]);
    expect(await adopt([ids[0], ids[1]])).toBe(2);
    expect((await record(IDS.alice, [ids[0], ids[1]])).recorded).toBe(2);
    expect((await copies()).map((c) => [c.source, c.edition_asserted_by])).toEqual([
      ["adopt", "client"],
      ["pull", "server"],
      ["adopt", "client"],
      ["pull", "server"],
    ]);
  });

  it("serialises two adoptions racing on one account", async () => {
    // Proves the primary key: the second insert waits and hits ON CONFLICT DO NOTHING. The row lock
    // is for another race, queuing adoption behind record_card_pulls and mill_card_copy.
    const ids = await cardIds();
    await dealt(ids);
    const filed = await together<number>([ADOPT, [IDS.alice, ids, null]], [ADOPT, [IDS.alice, ids, null]]); // prettier-ignore
    expect(filed.reduce((a, b) => a + b, 0)).toBe(ids.length);
    expect(await copies()).toHaveLength(ids.length);
  });
});
