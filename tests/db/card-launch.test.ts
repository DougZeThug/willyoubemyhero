// Cards uploaded early and held for a launch. The hold is the whole surprise, so each function that
// can hand a card out is tried a second before the time and a second after it.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { migrationFiles } from "./cluster";
import {
  asRole,
  closeDb,
  count,
  isDenied,
  IDS,
  newClient,
  one,
  rpc,
  seedEvent,
  sql,
  together,
  type Role,
} from "./helpers";

afterAll(closeDb);
beforeEach(seedEvent);

const MIGRATION = path.resolve("supabase/migrations/20261228120000_card_launch.sql");
const LAUNCH = "2099-01-01 00:01";

async function addCard(name: string, collection: string | null = null): Promise<string> {
  const [row] = await sql<{ id: string }>(
    `INSERT INTO public.secret_cards (name, art_path, collection) VALUES ($1, $2, $3) RETURNING id`,
    [name, `secrets/${name}/art-1.webp`, collection],
  );
  return row.id;
}

const plan = (newYorkTime: string | null = LAUNCH) =>
  rpc<{ ok: boolean; reason?: string; goesLiveAt?: string }>("set_card_launch", [newYorkTime]);

/** Let the clock run to `seconds` after the launch (before it, when negative) by moving the launch. */
async function atLaunch(seconds: number) {
  for (const table of ["card_launch", "secret_cards"]) {
    await sql(
      `UPDATE public.${table} SET goes_live_at = now() - make_interval(secs => $1)
        WHERE goes_live_at IS NOT NULL`,
      [seconds],
    );
  }
}

const waiting = (id: string) =>
  one<boolean>(
    "SELECT NOT public.card_is_out(goes_live_at) AS r FROM public.secret_cards WHERE id = $1",
    [id],
  );

/** Alice, with an account and a run of `days` packs, which is what a streak reward asks for. */
async function streak(days: number) {
  await sql(
    "INSERT INTO public.account_identities (user_id, participant_id) VALUES (gen_random_uuid(), $1)",
    [IDS.alice],
  );
  await sql("SELECT public.record_pack_open($1, $2, 3, NULL)", [IDS.alice, IDS.event]);
  await sql(
    `INSERT INTO public.pack_opens (participant_id, opened_on, event_id, card_count)
     SELECT $1, (SELECT max(opened_on) FROM public.pack_opens WHERE participant_id = $1) - g, $2, 3
       FROM generate_series(1, $3::int) g`,
    [IDS.alice, IDS.event, days - 1],
  );
}

/** As one runs them by hand, in order: this one alone would put back what a later one replaced. */
async function rerun() {
  for (const file of await migrationFiles())
    if (path.basename(file) >= path.basename(MIGRATION)) await sql(await readFile(file, "utf8"));
}

/** Run `first` and leave it open while `second` starts, then let the first one through. */
async function race(first: string, second: string) {
  const [a, b] = await Promise.all([newClient(), newClient()]);
  try {
    await a.query("BEGIN");
    await a.query(first);
    const waits = b.query(second);
    // Long enough for the second to be waiting on the first, which is what is being tried.
    await new Promise((done) => setTimeout(done, 150));
    await a.query("COMMIT");
    await waits;
  } finally {
    await Promise.all([a.end(), b.end()]);
  }
}

describe("a card added while a launch is planned", () => {
  it("waits, without the app sending anything", async () => {
    await plan();
    expect(await waiting(await addCard("Bean D.Bag"))).toBe(true);
  });

  it("is out at once when nothing is planned", async () => {
    expect(await waiting(await addCard("Bean D.Bag"))).toBe(false);
  });

  it("is out at once when the launch has been", async () => {
    await plan();
    await atLaunch(1);
    const id = await addCard("Bean D.Bag");
    expect(await one("SELECT goes_live_at AS r FROM public.secret_cards WHERE id = $1", [id])).toBe(
      null,
    );
  });

  it("leaves the cards that were already out alone", async () => {
    const old = await addCard("Gary the Grill");
    await plan();
    expect(await waiting(old)).toBe(false);
  });

  it("waits as well when the server role is the one adding it", async () => {
    await plan();
    const [row] = await asRole<{ goes_live_at: Date | null }>(
      "service_role",
      "INSERT INTO public.secret_cards (name) VALUES ('Bean D.Bag') RETURNING goes_live_at",
    );
    expect(row.goes_live_at).not.toBeNull();
  });
});

describe("no way of getting a card reaches one that is waiting", () => {
  let old: string;
  let held: string;

  beforeEach(async () => {
    old = await addCard("Gary the Grill", "pets");
    await plan();
    held = await addCard("Bean D.Bag", "pets");
    // So much heavier that a draw which could see it would all but certainly take it.
    await sql("UPDATE public.secret_cards SET weight = CASE id WHEN $1 THEN 10000 ELSE 1 END", [
      held,
    ]);
    // Roster cards out of the way, so a pack can only be filled from the secrets.
    await sql("DELETE FROM public.event_participants");
  });

  type Pack = { cards: { id: string }[] } | null;
  const pack = async () =>
    (await one<Pack>("SELECT public.open_pack($1, null, $2) AS r", [IDS.alice, IDS.event]))?.cards.map((c) => c.id) ?? []; // prettier-ignore
  const bonus = async () =>
    (await one<{ cardId: string } | null>("SELECT public.pull_bonus_secret_card($1, NULL, $2, NULL) AS r", [IDS.alice, IDS.event]))?.cardId; // prettier-ignore

  it("a pack a second early deals only what is out, and a second later the new card", async () => {
    await atLaunch(-1);
    expect(await pack()).not.toContain(held);
    await sql("TRUNCATE public.pack_opens, public.secret_card_pulls CASCADE");
    await atLaunch(1);
    expect(await pack()).toContain(held);
  });

  it("a bonus card, also once somebody holds everything that is out", async () => {
    await atLaunch(-1);
    expect(await bonus()).toBe(old);
    // The second goes down the branch for a finished collection, which has its own draw.
    expect(await bonus()).toBe(old);
    await atLaunch(1);
    expect(await bonus()).toBe(held);
  });

  it("a streak reward, when waiting cards are all there is", async () => {
    await sql("UPDATE public.secret_cards SET active = false WHERE id = $1", [old]);
    await streak(3);
    await atLaunch(-1);
    const reward = () =>
      one<{ ok: boolean; reason?: string }>(
        "SELECT public.claim_streak_milestone($1, NULL, 3, $2) AS r",
        [IDS.alice, IDS.event],
      );
    expect(await reward()).toMatchObject({ ok: false, reason: "unavailable" });
    expect(await count("FROM public.streak_milestone_claims")).toBe(0);
    await atLaunch(1);
    expect(await reward()).toMatchObject({ ok: true, reward: { cardId: held } });
  });

  it("a bought card, which is not charged for either", async () => {
    await sql("UPDATE public.secret_cards SET active = false WHERE id = $1", [old]);
    await sql("UPDATE public.events SET dust_enabled = true");
    await sql(
      "INSERT INTO public.dust_ledger (participant_id, delta, reason) VALUES ($1, 5000, 'admin_adjust')",
      [IDS.alice],
    );
    const buy = () =>
      one<{ ok: boolean; reason?: string }>(
        "SELECT public.buy_bonus_secret_pull($1, $2, gen_random_uuid()) AS r",
        [IDS.alice, IDS.event],
      );
    await atLaunch(-1);
    expect(await buy()).toMatchObject({ ok: false, reason: "unavailable" });
    expect(await one("SELECT sum(delta)::int AS r FROM public.dust_ledger")).toBe(5000);
    await atLaunch(1);
    expect((await buy()).ok).toBe(true);
  });

  it("a card handed out by the commissioner", async () => {
    await atLaunch(-1);
    const grant = () =>
      one<{ cardId: string }>("SELECT public.grant_secret_card($1, $2, $3) AS r", [
        IDS.alice,
        held,
        IDS.event,
      ]);
    await expect(grant()).rejects.toThrow("still waiting for its launch");
    expect(await count("FROM public.secret_card_pulls")).toBe(0);
    await atLaunch(1);
    expect((await grant()).cardId).toBe(held);
  });

  it("does not count towards finishing a set, until it is out", async () => {
    await atLaunch(-1);
    const [{ r }] = await sql<{ r: { completedCollection: { size: number } | null } }>(
      "SELECT public.grant_secret_card($1, $2, $3) AS r",
      [IDS.alice, old, IDS.event],
    );
    expect(r.completedCollection).toMatchObject({ size: 1 });
  });

  it("a day with nothing out yet cannot be opened", async () => {
    await sql("UPDATE public.secret_cards SET active = false WHERE id = $1", [old]);
    await atLaunch(-1);
    const dealable = () =>
      one<boolean>("SELECT (public.pack_status($1, NULL)->>'dealable')::boolean AS r", [IDS.alice]);
    expect(await dealable()).toBe(false);
    await atLaunch(1);
    expect(await dealable()).toBe(true);
  });
});

describe("planning the launch", () => {
  const at = () => one<Date | null>("SELECT max(goes_live_at) AS r FROM public.card_launch");

  it("reads the time as a New York clock, winter and summer", async () => {
    await plan("2099-01-01 00:01");
    expect((await at())?.toISOString()).toBe("2099-01-01T05:01:00.000Z");
    await plan("2099-07-01 00:01");
    expect((await at())?.toISOString()).toBe("2099-07-01T04:01:00.000Z");
  });

  it("takes every waiting card along, and no other", async () => {
    const old = await addCard("Gary the Grill");
    await plan();
    const held = await addCard("Bean D.Bag");
    await plan("2099-02-01 00:00");
    const rows = await sql<{ id: string; goes_live_at: Date | null }>(
      "SELECT id, goes_live_at FROM public.secret_cards",
    );
    const times = new Map(rows.map((r) => [r.id, r.goes_live_at?.toISOString() ?? null]));
    expect(times.get(held)).toBe("2099-02-01T05:00:00.000Z");
    expect(times.get(old)).toBeNull();
    expect(await count("FROM public.card_launch")).toBe(1);
  });

  it.each([["2026-01-01 00:01"], [null]])("refuses %s and releases nothing", async (time) => {
    await plan();
    const held = await addCard("Bean D.Bag");
    expect(await plan(time)).toEqual({ ok: false, reason: "past" });
    expect(await waiting(held)).toBe(true);
    expect((await at())?.toISOString()).toBe("2099-01-01T05:01:00.000Z");
  });

  it("never pulls a card back that is out", async () => {
    await plan();
    const held = await addCard("Bean D.Bag");
    await atLaunch(1);
    await plan("2099-02-01 00:00");
    expect(await waiting(held)).toBe(false);
  });
});

describe("an upload at the very moment the plan changes", () => {
  const LATER = "2099-02-02 00:01";
  const insert = "INSERT INTO public.secret_cards (name, art_path) VALUES ('Racer', 'x') RETURNING id"; // prettier-ignore
  const time = () =>
    one<string>(
      `SELECT (goes_live_at AT TIME ZONE 'America/New_York')::text AS r
         FROM public.secret_cards WHERE name = 'Racer'`,
    );
  // Its old time would let it out on its own, weeks before the rest.
  it.each([
    ["was on its way", insert, `SELECT public.set_card_launch('${LATER}')`],
    ["came just after", `SELECT public.set_card_launch('${LATER}')`, insert],
  ])("gives a card that %s the new time", async (_, first, second) => {
    await plan();
    await race(first, second);
    expect(await time()).toBe(`${LATER}:00`);
  });

  it("does not leave a card behind when the switch is thrown", async () => {
    await plan();
    await race("SELECT public.launch_cards_now()", insert);
    expect(await time()).toBeNull();
  });

  it("does not hold up anybody who is opening a pack", async () => {
    await addCard("Out already");
    await plan();
    const a = await newClient();
    try {
      await a.query("BEGIN");
      await a.query(`SELECT public.set_card_launch('${LATER}')`);
      const pack = await one("SELECT public.open_pack($1, null, $2) AS r", [IDS.alice, IDS.event]);
      expect(pack).not.toBeNull();
    } finally {
      await a.end();
    }
  });
});

describe("the switch by hand", () => {
  const now = () => rpc<{ ok: boolean; cards: number }>("launch_cards_now", []);

  it("puts every waiting card out, and says how many", async () => {
    await addCard("Gary the Grill");
    await plan();
    const ids = [await addCard("Bean D.Bag"), await addCard("Dana")];
    expect(await now()).toEqual({ ok: true, cards: 2 });
    for (const id of ids) expect(await waiting(id)).toBe(false);
    // And the plan is over: the next card does not wait for a day that has been.
    expect(await waiting(await addCard("KJ"))).toBe(false);
  });

  it("does nothing the second time", async () => {
    await plan();
    await addCard("Bean D.Bag");
    await now();
    expect(await now()).toEqual({ ok: true, cards: 0 });
  });
});

describe("the card back that waits with them", () => {
  const BACK = "'back/new.webp', 'back/new-thumb.webp', 'back/new-medium.webp'";
  const take = "SELECT public.take_launch_card_back() AS r";
  const backs = () =>
    one<string[]>(
      `SELECT ARRAY[card_back_path, card_back_path_thumb, card_back_path_medium] AS r
         FROM public.events WHERE id = $1`,
      [IDS.event],
    );

  beforeEach(async () => {
    await sql(
      `UPDATE public.events SET card_back_path = 'back/old.webp',
              card_back_path_thumb = 'back/old-thumb.webp' WHERE id = $1`,
      [IDS.event],
    );
    await plan();
    await sql(
      `UPDATE public.card_launch SET back_event_id = $1,
              (back_path, back_path_thumb, back_path_medium) = (${BACK})`,
      [IDS.event],
    );
  });

  it("stays put a second early", async () => {
    await atLaunch(-1);
    expect(await one(take)).toBeNull();
    expect((await backs())[0]).toBe("back/old.webp");
  });

  it("takes over a second later, and names the files it replaced", async () => {
    await atLaunch(1);
    expect(await one(take)).toEqual(["back/old.webp", "back/old-thumb.webp"]);
    expect(await backs()).toEqual(["back/new.webp", "back/new-thumb.webp", "back/new-medium.webp"]);
  });

  it("moves once, whoever asks first", async () => {
    await atLaunch(1);
    const answers = await together<string[] | null>([take, []], [take, []], [take, []]);
    expect(answers.filter((a) => a !== null)).toHaveLength(1);
    // So a back uploaded or taken away after the launch is not undone by the next visitor.
    await sql("UPDATE public.events SET card_back_path = 'back/later.webp'");
    expect(await one(take)).toBeNull();
    expect((await backs())[0]).toBe("back/later.webp");
  });
});

describe("an introduction added while a launch is planned", () => {
  const FACE = "cards/alice.webp";
  const hold = (art = FACE) => rpc<boolean>("hold_film", [art]);
  const playsAt = () =>
    one<string | null>(
      `SELECT to_char(max(goes_live_at) AT TIME ZONE 'America/New_York', 'YYYY-MM-DD HH24:MI') AS r
         FROM public.launch_films`,
    );

  it("waits for it, and again when a better take is added", async () => {
    await plan();
    expect(await hold()).toBe(true);
    expect(await hold()).toBe(true);
    expect(await count("FROM public.launch_films")).toBe(1);
    expect(await playsAt()).toBe(LAUNCH);
  });

  it("plays at once when nothing is planned, or the launch has been", async () => {
    expect(await hold()).toBe(false);
    await plan();
    await atLaunch(1);
    expect(await hold()).toBe(false);
    expect(await count("FROM public.launch_films")).toBe(0);
  });

  // Its card is hidden until the same second, and so is everything with it.
  it("needs no holding for a card that waits itself", async () => {
    const out = "secrets/Gary the Grill/art-1.webp";
    await addCard("Gary the Grill");
    await plan();
    await addCard("Bean D.Bag");
    expect(await hold("secrets/Bean D.Bag/art-1.webp")).toBe(false);
    expect(await hold(out)).toBe(true);
  });

  it("moves with the launch, and one that plays already does not", async () => {
    await sql(
      "INSERT INTO public.launch_films VALUES ('cards/bob.webp', now() - interval '1 day')",
    );
    await plan();
    await hold();
    await plan("2099-02-02 00:01");
    expect(await playsAt()).toBe("2099-02-02 00:01");
    expect(await count("FROM public.launch_films WHERE goes_live_at <= now()")).toBe(1);
  });

  // They are run by hand, and nothing stops anybody from running the older one again.
  it("moves with the launch also when the file before it has been run once more", async () => {
    await plan();
    await hold();
    await sql(await readFile(MIGRATION, "utf8"));
    await plan("2099-02-02 00:01");
    expect(await playsAt()).toBe("2099-02-02 00:01");
    await rerun();
  });

  it("leaves one that came with an earlier launch where it is, and playing", async () => {
    await sql("INSERT INTO public.launch_films VALUES ($1, now() - interval '1 day')", [FACE]);
    await plan();
    await expect(hold()).rejects.toThrow(/with an earlier launch/);
    expect(await count("FROM public.launch_films WHERE goes_live_at <= now()")).toBe(1);
  });

  it("plays with the switch by hand", async () => {
    await plan();
    await hold();
    await rpc("launch_cards_now", []);
    expect(await count("FROM public.launch_films WHERE goes_live_at <= now()")).toBe(1);
  });

  it.each([
    ["was on its way", `SELECT public.hold_film('${FACE}')`, "SELECT public.set_card_launch('2099-02-02 00:01')"], // prettier-ignore
    ["came just after", "SELECT public.set_card_launch('2099-02-02 00:01')", `SELECT public.hold_film('${FACE}')`], // prettier-ignore
  ])("has the new time when it %s as the launch was moved", async (_, first, second) => {
    await plan();
    await race(first, second);
    expect(await playsAt()).toBe("2099-02-02 00:01");
  });
});

describe("who may touch it", () => {
  const CALLS: [string, string][] = [
    ["read the plan", "SELECT * FROM public.card_launch"],
    ["change the plan", "UPDATE public.card_launch SET goes_live_at = now()"],
    ["ask when it is", "SELECT public.next_card_launch()"],
    ["ask whether a card is out", "SELECT public.card_is_out(now())"],
    ["plan a launch", `SELECT public.set_card_launch('${LAUNCH}')`],
    ["launch now", "SELECT public.launch_cards_now()"],
    ["swap the card back", "SELECT public.take_launch_card_back()"],
    ["read which introductions wait", "SELECT * FROM public.launch_films"],
    ["hold an introduction", "SELECT public.hold_film('cards/alice.webp')"],
  ];
  const roles = (["anon", "authenticated"] satisfies Role[]).flatMap((role) =>
    CALLS.map(([label, call]) => [role, label, call] as const),
  );

  it.each(roles)("%s cannot %s", async (role, _label, call) => {
    await plan();
    expect(await isDenied(role, call)).toBe(true);
  });

  it.each(CALLS)("the server can %s", async (_label, call) => {
    await plan();
    expect(await isDenied("service_role", call)).toBe(false);
  });
});

describe("the migration itself", () => {
  it("hides nothing that is out, even when it runs with a launch already planned", async () => {
    const old = await addCard("Gary the Grill");
    await plan();
    await sql("ALTER TABLE public.secret_cards DROP COLUMN goes_live_at");
    await rerun();
    expect(await waiting(old)).toBe(false);
    expect(await waiting(await addCard("Bean D.Bag"))).toBe(true);
  });

  it("plans nothing of its own", async () => {
    await rerun();
    expect(await count("FROM public.card_launch")).toBe(0);
  });

  it("keeps the settings of every function that deals a card", async () => {
    // A replace that leaves these off quietly moves the pack day from New York to UTC.
    const rows = await sql<{ name: string; config: string[] | null; definer: boolean }>(`
      SELECT p.proname AS name, p.proconfig AS config, p.prosecdef AS definer
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.prosrc LIKE '%card_is_out(%' AND p.proname NOT IN ('pack_held_for', 'hold_film')
       ORDER BY 1
    `);
    expect(rows.map((r) => r.name)).toEqual([
      "add_party_guest",
      "award_collection_trophy",
      "buy_bonus_secret_pull",
      "claim_streak_milestone",
      "grant_secret_card",
      "open_pack",
      "pack_status",
      "pull_bonus_secret_card",
    ]);
    for (const row of rows) {
      expect(row.definer, row.name).toBe(true);
      expect(row.config ?? [], row.name).toContain("search_path=public");
    }
  });
});
