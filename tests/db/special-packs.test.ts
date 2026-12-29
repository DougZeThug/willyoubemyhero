// A day whose pack is not the ordinary one: more cards, one of them promised from a set, the rest
// from the sets of the day. Every other day has to deal exactly as it did before there were any.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, count, IDS, isDenied, newClient, one, rpc, seedEvent, sql } from "./helpers";

afterAll(closeDb);

const GUEST = "00000000-0000-4000-8000-0000000000e1";
type Pack = { fresh: boolean; cards: { kind: string; id: string }[] } | null;
type Status = {
  dealable: boolean;
  packSize: number;
  title: string | null;
  line: string | null;
  opensAt: string | null;
  held: boolean;
};

/** The party is one set, the art two, and the old cards are everything there was before. */
async function catalogue(sizes = { party: 20, artA: 46, artB: 46, old: 30 }) {
  await sql(`
    INSERT INTO public.secret_collections (id, label, sort_order)
    VALUES ('party', 'Party', 200), ('artA', 'Art A', 201), ('artB', 'Art B', 202)
    ON CONFLICT (id) DO NOTHING`);
  for (const [set, n] of Object.entries(sizes)) {
    await sql(
      `INSERT INTO public.secret_cards (name, art_path, collection)
       SELECT $1 || g, 'secrets/' || g || '/art-1.webp', NULLIF($1, 'old')
         FROM generate_series(1, $2::int) g`,
      [set, n],
    );
  }
}

/** Today by the league's clock, which is not always this session's. */
const TODAY = "(now() AT TIME ZONE 'America/New_York')::date";

const special = (day = TODAY, size = 5) =>
  sql(
    `INSERT INTO public.special_packs (day, card_count, promised_set, sets, title, line)
     VALUES (${day}, $1, 'party', '{party,artA,artB}', 'Party pack', 'Five cards tonight.')`,
    [size],
  );

const open = () => one<Pack>("SELECT public.open_pack($1, null, $2) AS r", [IDS.alice, IDS.event]);
const status = () => rpc<Status>("pack_status", [IDS.alice, null]);

/** Which sets a pack's cards are from; a roster card and an old one both read "old". */
async function setsOf(pack: Pack): Promise<string[]> {
  const ids = pack?.cards.map((c) => c.id) ?? [];
  expect(new Set(ids).size).toBe(ids.length);
  const rows = await sql<{ id: string; collection: string | null }>(
    "SELECT id, collection FROM public.secret_cards WHERE id = ANY($1::uuid[])",
    [ids],
  );
  const byId = new Map(rows.map((r) => [r.id, r.collection]));
  return ids.map((id) => byId.get(id) ?? "old");
}

/** `n` packs of today, one after the other, as if everybody's had been the first. */
async function deals(n: number): Promise<string[][]> {
  const packs: string[][] = [];
  for (let i = 0; i < n; i += 1) {
    await sql("DELETE FROM public.secret_card_pulls");
    await sql("DELETE FROM public.pack_opens");
    packs.push(await setsOf(await open()));
  }
  return packs;
}

beforeEach(async () => {
  await seedEvent();
  await sql("DELETE FROM public.secret_collections WHERE id IN ('party', 'artA', 'artB')");
  await catalogue();
});

describe("on the day", () => {
  it("deals five different cards, at least one promised, all from the day's sets", async () => {
    await special();
    for (const sets of await deals(60)) {
      expect(sets).toHaveLength(5);
      expect(sets).toContain("party");
      expect(sets).not.toContain("old");
    }
  });

  it("draws the other four evenly from all of the day's cards", async () => {
    await special();
    const packs = await deals(600);
    // One is promised. Of the 111 cards then left, 19 are the party's: 4 x 19 / 111 = 0.68 more.
    const extra = packs.map((sets) => sets.filter((s) => s === "party").length - 1);
    const mean = extra.reduce((a, b) => a + b, 0) / packs.length;
    // Six standard errors either way, so chance does not turn this red.
    expect(mean).toBeGreaterThan(0.5);
    expect(mean).toBeLessThan(0.87);
    // And the promised one is not always the first to be turned.
    const first = packs.filter((sets) => sets[0] === "party").length / packs.length;
    expect(first).toBeGreaterThan(0.22);
    expect(first).toBeLessThan(0.47);
  });

  it("gives a guest the same pack, and nobody a second one", async () => {
    await special();
    const guest = await one<Pack>("SELECT public.open_pack(null, $1, $2) AS r", [GUEST, IDS.event]);
    expect(await setsOf(guest)).toContain("party");
    const mine = await open();
    expect(await open()).toMatchObject({ fresh: false, cards: mine?.cards });
    expect(await count("FROM public.pack_opens WHERE card_count = 5")).toBe(2);
  });

  it("tells the pack screen how many cards, and what to say", async () => {
    await special();
    expect(await status()).toMatchObject({
      dealable: true,
      packSize: 5,
      title: "Party pack",
      line: "Five cards tonight.",
      opensAt: null,
    });
  });

  it("deals five all the same when the other sets are still empty", async () => {
    await sql("DELETE FROM public.secret_cards WHERE collection LIKE 'art%'");
    await special();
    for (const sets of await deals(10)) {
      expect(sets).toEqual(["party", "party", "party", "party", "party"]);
    }
  });

  it("fills up from everything else rather than dealing a short pack", async () => {
    await sql("DELETE FROM public.secret_cards WHERE collection LIKE 'art%'");
    await sql("DELETE FROM public.secret_cards WHERE name IN (SELECT 'party' || generate_series(3, 20))"); // prettier-ignore
    await special();
    const sets = (await deals(1)).flat();
    expect(sets.filter((s) => s === "party")).toHaveLength(2);
    expect(sets.filter((s) => s === "old")).toHaveLength(3);
  });
});

// Five ordinary cards instead would cost everybody the one pack they get that day.
describe("while nobody can supply the promised card", () => {
  it.each([
    ["has nothing in it", "DELETE FROM public.secret_cards WHERE collection = 'party'"],
    ["is switched off", "UPDATE public.secret_cards SET active = false WHERE collection = 'party'"],
    ["has no art yet", "UPDATE public.secret_cards SET art_path = NULL WHERE collection = 'party'"],
    ["is never drawn", "UPDATE public.secret_cards SET weight = 0 WHERE collection = 'party'"],
    [
      "comes out another day",
      `UPDATE public.secret_cards SET goes_live_at = now() + interval '3 days' WHERE collection = 'party'`,
    ],
  ])("stays shut and spends nothing when the set %s", async (_, emptied) => {
    await special();
    await sql(emptied);
    expect(await status()).toMatchObject({ dealable: false, held: true, opensAt: null });
    expect(await open()).toBeNull();
    expect(await one("SELECT public.open_pack(null, $1, $2) AS r", [GUEST, IDS.event])).toBeNull();
    expect(await count("FROM public.pack_opens")).toBe(0);
    expect(await count("FROM public.secret_card_pulls")).toBe(0);
    expect(await count("FROM public.card_copies")).toBe(0);
  });

  it("opens as soon as a late card is there, with that card in it", async () => {
    await sql("DELETE FROM public.secret_cards WHERE collection = 'party'");
    await special();
    expect(await open()).toBeNull();
    await catalogue({ party: 1, artA: 0, artB: 0, old: 0 });
    expect(await status()).toMatchObject({ dealable: true, held: false, opensAt: null });
    const pack = await open();
    const sets = await setsOf(pack);
    expect(sets).toHaveLength(5);
    expect(sets.filter((s) => s === "party")).toHaveLength(1);
    expect(await open()).toMatchObject({ fresh: false, cards: pack?.cards });
  });

  it("deals once to two taps that come back at the same moment", async () => {
    await sql("UPDATE public.secret_cards SET active = false WHERE collection = 'party'");
    await special();
    const taps = await Promise.all([newClient(), newClient()]);
    const both = () =>
      Promise.all(
        taps.map(async (c) => {
          const { rows } = await c.query("SELECT public.open_pack($1, null, $2) AS r", [
            IDS.alice,
            IDS.event,
          ]);
          return rows[0].r as Pack;
        }),
      );
    try {
      expect(await both()).toEqual([null, null]);
      await sql("UPDATE public.secret_cards SET active = true WHERE collection = 'party'");
      const [a, b] = await both();
      expect([a?.fresh, b?.fresh].sort()).toEqual([false, true]);
      expect(a?.cards).toEqual(b?.cards);
      expect(await count("FROM public.pack_opens")).toBe(1);
    } finally {
      await Promise.all(taps.map((c) => c.end()));
    }
  });

  // The question and the deal are two looks at the table, and a card can go in between.
  it("asks again of the cards it has just drawn", async () => {
    await special();
    await sql("BEGIN");
    try {
      await sql(`CREATE OR REPLACE FUNCTION public.pack_held_for(_day date, _closed text[]) RETURNS timestamptz
                 LANGUAGE sql STABLE SECURITY DEFINER AS 'SELECT NULL::timestamptz'`);
      expect(await setsOf(await open())).toContain("party");
      await sql("DELETE FROM public.pack_opens");
      await sql("UPDATE public.secret_cards SET active = false WHERE collection = 'party'");
      expect(await open()).toBeNull();
      expect(await count("FROM public.pack_opens")).toBe(0);
    } finally {
      await sql("ROLLBACK");
    }
  });

  it("still shows the pack somebody has opened", async () => {
    await special();
    const mine = await open();
    await sql("UPDATE public.secret_cards SET active = false WHERE collection = 'party'");
    expect(await open()).toMatchObject({ fresh: false, cards: mine?.cards });
  });

  it("opens without one once the promise is taken back", async () => {
    await special();
    await sql("DELETE FROM public.secret_cards WHERE collection = 'party'");
    expect(await open()).toBeNull();
    await sql("UPDATE public.special_packs SET promised_set = NULL");
    const sets = await setsOf(await open());
    expect(sets).toHaveLength(5);
    expect(sets).not.toContain("old");
  });
});

describe("on every other day", () => {
  it.each([
    ["none is planned", null],
    ["one is planned for tomorrow", `${TODAY} + 1`],
    ["there was one yesterday", `${TODAY} - 1`],
  ])("deals three from the whole pool when %s", async (_, day) => {
    if (day) await special(day);
    expect(await status()).toMatchObject({
      dealable: true,
      packSize: 3,
      title: null,
      line: null,
      opensAt: null,
      held: false,
    });
    const packs = await deals(150);
    expect(packs.every((sets) => sets.length === 3)).toBe(true);
    // 20 of 145 cards. A promise that leaked into other days would put one in every pack.
    const party = packs.filter((sets) => sets.includes("party")).length / packs.length;
    expect(party).toBeGreaterThan(0.15);
    expect(party).toBeLessThan(0.6);
  });
});

it("is not held up by a promise somebody made for tomorrow", async () => {
  await special(`${TODAY} + 1`);
  await sql("DELETE FROM public.secret_cards WHERE collection = 'party'");
  expect(await status()).toMatchObject({ dealable: true, held: false });
  expect((await open())?.cards).toHaveLength(3);
});

describe("while its cards are still waiting", () => {
  it("says nothing of what the day is about while it is shut", async () => {
    await special();
    await sql("UPDATE public.secret_cards SET active = false WHERE collection = 'party'");
    expect(await status()).toMatchObject({ packSize: 3, title: null, line: null });
    await sql("UPDATE public.secret_cards SET active = true WHERE collection = 'party'");
    expect(await status()).toMatchObject({ packSize: 5, title: "Party pack" });
  });

  // The promise used to go with its set, and the pack was dealt without the card.
  it("keeps the promise when somebody deletes the empty set", async () => {
    await special();
    await sql("DELETE FROM public.secret_cards WHERE collection = 'party'");
    await expect(sql("DELETE FROM public.secret_collections WHERE id = 'party'")).rejects.toThrow(
      /special_packs_promised_set_fkey/,
    );
  });

  /** Hold every card of the day's sets until `when`. */
  const hold = (when: string, sets = "party,artA,artB") =>
    sql(
      `UPDATE public.secret_cards SET goes_live_at = ${when}
        WHERE collection = ANY(string_to_array($1, ','))`,
      [sets],
    );
  /** The last second of today, by the league's clock: later today, whenever this runs. */
  const LATER = `((${TODAY} + 1)::timestamp AT TIME ZONE 'America/New_York') - interval '1 second'`;

  it("keeps the pack shut for the minute before, and spends nothing", async () => {
    await special();
    await hold(LATER);
    expect(await open()).toBeNull();
    expect(await count("FROM public.pack_opens")).toBe(0);
    const { dealable, held, opensAt } = await status();
    expect(dealable).toBe(false);
    expect(held).toBe(true);
    expect(Date.parse(opensAt ?? "")).toBeGreaterThan(Date.now());
    await hold("now()");
    expect((await open())?.cards).toHaveLength(5);
  });

  it("does not shut a pack that has cards of its own out already", async () => {
    await special();
    await hold(LATER, "artA");
    expect((await open())?.cards).toHaveLength(5);
  });

  // Dealt now it would hold none of the promised set, and the day would be spent.
  it("waits for the promised set, whatever else of the day is out", async () => {
    await special();
    await hold(LATER, "party");
    expect(await open()).toBeNull();
    expect(await count("FROM public.pack_opens")).toBe(0);
    await hold("now()", "party");
    expect(await setsOf(await open())).toContain("party");
  });

  it("waits for it as well when the day's sets do not name it", async () => {
    await special();
    await sql("UPDATE public.special_packs SET sets = '{artA,artB}'");
    await hold(LATER, "party");
    expect(await open()).toBeNull();
  });

  // With nothing promised, the day's own sets are all there is to wait for.
  it("waits for the day's sets when nothing is promised, but not for another day's", async () => {
    await special();
    await sql("UPDATE public.special_packs SET promised_set = NULL");
    await hold(LATER);
    expect(await open()).toBeNull();
    expect(Date.parse((await status()).opensAt ?? "")).toBeGreaterThan(Date.now());
    await hold("now() + interval '3 days'");
    expect(await status()).toMatchObject({ dealable: true, held: false, opensAt: null });
    const sets = await setsOf(await open());
    expect(sets).toEqual(["old", "old", "old", "old", "old"]);
  });

  it("moves with the launch it was made for, and stays when the switch is thrown by hand", async () => {
    await rpc("set_card_launch", ["2099-01-01 00:01"]);
    await special("DATE '2099-01-01'");
    await special("DATE '2098-05-05'");
    await rpc("set_card_launch", ["2099-02-03 09:00"]);
    const days = () =>
      one<string[]>("SELECT array_agg(day::text ORDER BY day) AS r FROM public.special_packs");
    expect(await days()).toEqual(["2098-05-05", "2099-02-03"]);
    await rpc("launch_cards_now", []);
    expect(await days()).toEqual(["2098-05-05", "2099-02-03"]);
    // Onto a day that has a pack of its own already: that one stays, and the time still moves.
    await rpc("set_card_launch", ["2099-02-03 09:00"]);
    expect(await rpc("set_card_launch", ["2098-05-05 09:00"])).toMatchObject({ ok: true });
    expect(await days()).toEqual(["2098-05-05", "2099-02-03"]);
  });
});

it.each(["anon", "authenticated"] as const)("%s cannot ask when a pack opens", async (role) => {
  const ask = `SELECT public.pack_held_until(${TODAY})`;
  expect(await isDenied(role, ask)).toBe(true);
  expect(await isDenied("service_role", ask)).toBe(false);
});
