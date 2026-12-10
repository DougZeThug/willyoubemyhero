// The player-card pull ledger, against real Postgres.
//
// One property lives here and nowhere else: a row count per card IS the number of
// distinct people who have packed it. That only holds because the composite
// primary key makes a second row for the same (person, card) impossible — so the
// tests that matter most are the ones that hammer the same pair and prove the
// count does not move.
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

/**
 * Pretend the last pack was `days` ago.
 *
 * TWO columns, because the once-a-day rule moved. `card_pulls.last_pulled_at` is
 * the "when did we last hear about this" stamp and nothing more; the rule itself
 * is now the partial unique index on `card_copies.acquired_on`
 * (20260817115000_card_copies.sql), the same shape secret_card_pulls has always
 * used. Rewinding only the stamp — which is all this needed before copies
 * existed — leaves the copy dated today and mints nothing.
 */
async function rewindDay(days = 1) {
  await sql("UPDATE public.card_pulls SET last_pulled_at = last_pulled_at - make_interval(days => $1)", [days]); // prettier-ignore
  await sql(
    "UPDATE public.card_copies SET acquired_on = acquired_on - $1::int WHERE source = 'pull'",
    [days],
  );
  // card_mints as well, or "a later day" never arrives: record_card_pulls asks
  // that table whether this card was already minted today, so a rewind that left
  // it alone would report every seeded copy as still being today's.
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

/**
 * The finish Postgres derives for a person and a card today.
 *
 * On the league day, as the RPC sees it: record_card_pulls runs under SET
 * timezone = 'America/New_York' while this session is UTC, so anything that
 * re-derives a finish has to ask for the same day the function used or it will
 * disagree for the five hours either side of midnight — the window that used to
 * fail card-pulls nightly and invisibly.
 */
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
    // Without the REVOKE, anyone holding the key that ships to every browser can
    // credit themselves the whole roster, now in any finish they like.
    //
    // The three-arg signature, deliberately. isDenied swallows every error alike,
    // so pointing this at a signature that no longer exists would keep passing
    // while guarding nothing — which is exactly what happened to the two-arg call
    // when 20260813120000 dropped it. The positive control below is the other
    // half: it separates "denied because revoked" from "denied because gone".
    ["record_card_pulls", "SELECT public.record_card_pulls($1, $2, $3)", [IDS.alice, [], null]],
    ["roll_card_edition", "SELECT public.roll_card_edition($1, $2, current_date)", [IDS.alice, IDS.bob]], // prettier-ignore
    ["adopt_card_copies", "SELECT public.adopt_card_copies($1, $2, NULL)", [IDS.alice, []]],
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
    // The positive control. `record` runs as the owning superuser, so a signature
    // that vanished would surface here as a thrown error rather than as a test
    // that quietly stopped testing anything. An empty pack records nothing.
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
    // The DEFAULT NULL on `_editions` is there to keep it resolving: a phone
    // holding a cached bundle from before editions still posts this shape
    // mid-rollout. And it still gets a real finish, because the RPC derives its own.
    const [ep] = await cardIds();
    expect(await one("SELECT public.record_card_pulls($1, $2) AS r", [IDS.alice, [ep]])).toMatchObject({ recorded: 1 }); // prettier-ignore
    expect((await pullRow(ep)).edition).toBe(await derive(IDS.alice, ep));
  });

  it("answers a replay with what it already stored, and counts nothing twice", async () => {
    // THE ANTI-RATCHET TEST. The client records a pack up to three times per
    // cycle and re-arms on 'online' and 'visibilitychange', so a replay is normal
    // traffic. If a replay could re-draw and keep the better result, a member in
    // a dead spot would ratchet themselves to platinum for free.
    //
    // And the property the entire UI rests on: fifty calls, one row each. A pack
    // is once a day, so a second call today is a replay — the pack screen fires
    // this once per mount for whatever pack is stored, so reopening an
    // already-torn pack used to add a duplicate to the stats every time. A card
    // already filed today also has to get through the cap on a retry, or the
    // reveal would fall back to standard forever.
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
    // Both sides of the comparison in the league's timezone. The RPCs run with
    // SET timezone = 'America/New_York', so *their* current_date is the league
    // day — but this session is on the cluster default (UTC in CI), where a
    // bare current_date is tomorrow's date every night between midnight UTC
    // and midnight New York. That mismatch failed this test nightly in that
    // window, invisibly for as long as the db job was advisory.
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
    // This used to assert the opposite — that deleting the copy and recording
    // again re-minted the SAME finish, which the derivation guaranteed. Deriving
    // rather than rolling is still what makes the finish stable (pinned in the
    // roll_card_edition describe below), but 20260827120000 stopped the re-mint
    // happening at all: the mint is recorded in card_mints, which nothing that
    // moves or destroys a copy can edit. That is what closes the trade-and-remint
    // loop; tests/db/dust.test.ts drives it end to end.
    const [ep] = await cardIds();
    await record(IDS.alice, [ep]);
    await sql("DELETE FROM public.card_copies WHERE participant_id = $1", [IDS.alice]);

    expect(await record(IDS.alice, [ep])).toEqual({ recorded: 0, editions: {} });
    expect(await count("FROM public.card_mints WHERE participant_id = $1", [IDS.alice])).toBe(1);
  });

  it("rations the day's minting rather than trusting the payload", async () => {
    // The endpoint has always tolerated hand-posted roster ids on the argument
    // that the worst anyone could manufacture was a phantom pack on a private
    // stat. card_copies made that false — the once-a-day index is per CARD — and
    // the dust migration turns every extra copy into currency.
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
    // The TS side of the mirror. WEIGHT_BP is the source of the rung widths and
    // this asserts Postgres lands on them, so the two cannot drift apart without
    // one of these numbers moving.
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
  // The guest-to-member handover. It was the one unrationed mint left once
  // copies became currency: it took the finish from the phone, held no lock, and
  // joined any event's roster. 20260902120000 closed all three.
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

  it("files one standard copy of each card not already held, ignoring the finish the phone claims", async () => {
    // The finish on a guest's card is the phone's word alone, and card_pulls
    // derives its edition from the copies — so a trusted 'platinum' here dressed
    // the card as platinum on every screen and priced it that way on the shelf.
    const ids = await cardIds();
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
    expect(await adopt([old, ep])).toBe(1);
    expect((await copies()).map((r) => r.event_participant_id)).toEqual([ep]);
  });

  it.each([
    // The old guard was NOT EXISTS over card_copies, which is true again the
    // moment the copy is milled or traded away — so every sign-in after that
    // filed a fresh one, and the mill paid 5 dust for it each time round.
    ["adopted", (ep: string) => adopt([ep]).then((n) => expect(n).toBe(1))],
    // Noted anyway: the pair has been through adoption, whatever was held. And
    // adoption already refuses a card the person holds a copy of, which is why
    // recording the pack first is the safe order.
    ["pulled", (ep: string) => record(IDS.alice, [ep]).then(({ recorded }) => expect(recorded).toBe(1))], // prettier-ignore
  ])("considers each card once, ever, once it was %s", async (_, first) => {
    const [ep] = await cardIds();
    await first(ep);
    expect(await adopt([ep])).toBe(0);
    expect(await copies()).toHaveLength(1);
    await sql("DELETE FROM public.card_copies WHERE participant_id = $1", [IDS.alice]);
    expect(await adopt([ep])).toBe(0);
    expect(await copies()).toEqual([]);
    expect(await count("FROM public.card_adoptions WHERE participant_id = $1", [IDS.alice])).toBe(1); // prettier-ignore
  });

  it("mints a SECOND, re-rolled copy when a pack is recorded after the same cards were adopted", async () => {
    // B-07's load-bearing finding, and the reason the pack screen refuses to
    // re-record a carried pack. The day's ration is card_mints, and an adopted
    // copy writes no mint row — it is not a pull. So a guest's pack that the
    // claim has just adopted, recorded again a moment later under the member,
    // files a whole second copy of every card in it: three become six for one
    // league day, in a game whose economy is scarcity.
    //
    // This is documenting the behaviour rather than asking for it to change. The
    // RPC is right: adoption and pulling are different events and the once-a-day
    // index is deliberately scoped to pulls. The client is what must not ask.
    //
    // And why the client's skip stays even if the count ever became one. An
    // adopted copy is standard and client-asserted on purpose; the minted one is
    // server-rolled, and card_pulls.edition is best-of-copies — so recording a
    // carried pack does not merely duplicate it, it re-decides what the card is
    // wearing.
    const ids = await cardIds();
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
    // What this proves is the ledger's primary key: the second insert into
    // card_adoptions waits on the first and lands on ON CONFLICT DO NOTHING, so
    // it files no copies whether or not the row lock is held. The lock is for a
    // different race — record_card_pulls and mill_card_copy hold the same
    // participant row, and adoption's "no copy held yet" read has to queue
    // behind them rather than interleave.
    const ids = await cardIds();
    const filed = await together<number>([ADOPT, [IDS.alice, ids, null]], [ADOPT, [IDS.alice, ids, null]]); // prettier-ignore
    expect(filed.reduce((a, b) => a + b, 0)).toBe(ids.length);
    expect(await copies()).toHaveLength(ids.length);
  });
});
