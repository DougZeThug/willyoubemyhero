// The night a launch and its special pack are made for, by the clock: every function in the database
// that asks what time it is asks this file instead, in a transaction that is rolled back.
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, count, IDS, one, rpc, seedEvent, sql } from "./helpers";

afterAll(closeDb);

const GUEST = "00000000-0000-4000-8000-0000000000e1";
type Pack = { day: string; fresh: boolean; cards: { id: string }[] } | null;
type Status = { day: string; dealable: boolean; packSize: number; title: string | null; opensAt: string | null; held: boolean }; // prettier-ignore

/** Let it be this time in New York. */
const at = (newYork: string) => sql("SELECT set_config('test.now', $1, true)", [newYork]);
const open = (who: string = IDS.alice) =>
  one<Pack>("SELECT public.open_pack($1, null, $2) AS r", [who, IDS.event]);
const status = () => rpc<Status>("pack_status", [IDS.alice, null]);
const addCards = (set: string | null, n: number) =>
  sql(
    `INSERT INTO public.secret_cards (name, art_path, collection)
     SELECT 'Card ' || g, 'secrets/' || g || '/art-1.webp', $1 FROM generate_series(1, $2::int) g`,
    [set, n],
  );
/** How many of a pack's cards are from the party. */
const party = (pack: Pack) =>
  count("FROM public.secret_cards WHERE collection = 'party' AND id = ANY($1::uuid[])", [
    pack?.cards.map((c) => c.id) ?? [],
  ]);
const minute = (pack: Status) =>
  pack.opensAt &&
  new Date(pack.opensAt).toLocaleString("sv-SE", { timeZone: "America/New_York" }).slice(0, 16);

beforeEach(async () => {
  await seedEvent();
  await sql("BEGIN");
  await sql(`
    CREATE FUNCTION public.test_now() RETURNS timestamptz LANGUAGE sql STABLE AS
      $$ SELECT current_setting('test.now')::timestamp AT TIME ZONE 'America/New_York' $$;
    DO $do$
    DECLARE _fn text;
    BEGIN
      FOR _fn IN SELECT pg_get_functiondef(p.oid) FROM pg_proc p
                  WHERE p.pronamespace = 'public'::regnamespace AND p.proname <> 'test_now'
                    AND p.prosrc ~* '\\mnow\\(\\)|\\mcurrent_date\\M'
      LOOP
        _fn := regexp_replace(_fn, '\\mnow\\(\\)', 'public.test_now()', 'gi');
        EXECUTE regexp_replace(_fn, '\\mcurrent_date\\M',
          '(public.test_now() AT TIME ZONE ''America/New_York'')::date', 'gi');
      END LOOP;
    END
    $do$;
    INSERT INTO public.secret_collections (id, label, sort_order)
    VALUES ('party', 'Party', 200), ('art', 'Art', 201) ON CONFLICT (id) DO NOTHING`);
  await at("2098-12-28 12:00");
  await addCards(null, 30);
  expect(await rpc("set_card_launch", ["2099-01-01 00:01"])).toMatchObject({ ok: true });
  await sql(`INSERT INTO public.special_packs (day, card_count, promised_set, sets, title)
             VALUES ('2099-01-01', 5, 'party', '{party,art}', 'Happy New Year')`);
});
afterEach(() => sql("ROLLBACK"));

describe("the night of the launch", () => {
  it("is an ordinary day until midnight, shut for a minute, and then the special one", async () => {
    await addCards("art", 40);
    await addCards("party", 20);

    await at("2098-12-31 23:59");
    expect(await status()).toMatchObject({ dealable: true, packSize: 3, title: null, held: false });
    const before = await open();
    expect(before?.cards).toHaveLength(3);
    expect(await party(before)).toBe(0);

    await at("2099-01-01 00:00");
    const shut = await status();
    expect(shut).toMatchObject({ day: "2099-01-01", dealable: false, held: true });
    expect(minute(shut)).toBe("2099-01-01 00:01");
    expect(await open()).toBeNull();
    expect(await count("FROM public.pack_opens")).toBe(1);

    await at("2099-01-01 00:01");
    expect(await status()).toMatchObject({ dealable: true, packSize: 5, opensAt: null });
    const mine = await open();
    expect(new Set(mine?.cards.map((c) => c.id)).size).toBe(5);
    expect(await party(mine)).toBeGreaterThan(0);

    await at("2099-01-01 00:02");
    expect(await open()).toMatchObject({ fresh: false, cards: mine?.cards });
    expect(await party(await open(IDS.bob))).toBeGreaterThan(0);
    const guest = await one<Pack>("SELECT public.open_pack(null, $1, $2) AS r", [GUEST, IDS.event]);
    expect(await party(guest)).toBeGreaterThan(0);
    // Alice's two days, Bob and the guest.
    expect(await count("FROM public.pack_opens")).toBe(4);

    await at("2099-01-02 00:00");
    expect(await status()).toMatchObject({ dealable: true, packSize: 3, title: null, held: false });
    expect((await open())?.cards).toHaveLength(3);
  });

  it("keeps everybody's pack when the party's cards are late", async () => {
    await addCards("art", 40);
    await at("2099-01-01 00:01");
    expect(await status()).toMatchObject({ dealable: false, held: true, opensAt: null });
    expect(await open()).toBeNull();
    await at("2099-01-01 09:30");
    // The launch has been, so a card added now is out at once.
    await addCards("party", 1);
    expect(await party(await open())).toBe(1);
    expect(await count("FROM public.pack_opens")).toBe(1);
  });

  it("moves with a launch that is put off, by hours or to the next day", async () => {
    await addCards("party", 20);
    await at("2098-12-31 20:00");
    await rpc("set_card_launch", ["2099-01-01 08:00"]);
    await at("2099-01-01 00:01");
    expect(minute(await status())).toBe("2099-01-01 08:00");
    expect(await open()).toBeNull();
    await rpc("set_card_launch", ["2099-01-02 08:00"]);
    expect(await status()).toMatchObject({ dealable: true, packSize: 3, title: null });
    await at("2099-01-02 08:00");
    expect(await status()).toMatchObject({ dealable: true, packSize: 5, title: "Happy New Year" });
    expect(await party(await open())).toBe(5);
  });
});
