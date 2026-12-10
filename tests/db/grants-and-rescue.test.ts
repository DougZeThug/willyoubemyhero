// The commissioner's repair tools: handing somebody a card, and pulling a
// device's collection onto a player.
//
// Both used to be sequences with nothing tying them together. A grant inserted
// unconditionally, so a request that timed out after committing handed out a
// real second copy on the next tap — in a game whose whole economy is scarcity.
// A rescue was three RPCs plus an account repair, and the half where packs moved
// but their milestone claims did not is the one that pays a milestone twice.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, count, IDS, one, rpc, seedEvent, sql, withSecretRoll } from "./helpers";

const GUEST = "00000000-0000-4000-8000-00000000de01";
const CARD = "00000000-0000-4000-8000-00000000ca11";
const NOBODY = "00000000-0000-4000-8000-00000000dead";
const USER = "00000000-0000-4000-8000-00000000ac02";

afterAll(closeDb);
beforeEach(seedEvent);

const epFor = (participant: string) =>
  one<string>(
    "SELECT id::text AS r FROM public.event_participants WHERE event_id = $1 AND participant_id = $2",
    [IDS.event, participant],
  );

const copies = (participant: string) =>
  count("FROM public.card_copies WHERE participant_id = $1", [participant]);

const grantCopy = (key: string, participant: string, ep: string) =>
  rpc<{ copies: number; repeat: boolean }>("grant_card_copy_once", [
    key,
    participant,
    ep,
    "standard",
    IDS.event,
  ]);

/** Files an account row for USER, as a member or as a guest. */
const account = (link: { participant?: string; guest?: string }) =>
  sql(
    "INSERT INTO public.account_identities (user_id, participant_id, guest_id) VALUES ($1, $2, $3)",
    [USER, link.participant ?? null, link.guest ?? null],
  );

const accountRow = (user = USER) =>
  sql<{ participant_id: string | null; guest_id: string | null }>(
    "SELECT participant_id::text, guest_id::text FROM public.account_identities WHERE user_id = $1",
    [user],
  ).then(([row]) => row);

describe("grant_card_copy_once", () => {
  it("hands over exactly one copy however many times the key arrives", async () => {
    const ep = await epFor(IDS.alice);
    expect(await grantCopy("key-1", IDS.alice, ep)).toMatchObject({ copies: 1, repeat: false });
    expect(await grantCopy("key-1", IDS.alice, ep)).toMatchObject({ copies: 1, repeat: true });
    expect(await copies(IDS.alice)).toBe(1);
  });

  it("still lets a commissioner deliberately give a second copy", async () => {
    // Two grants are two keys. Idempotency is about the retry, not the intent.
    const ep = await epFor(IDS.alice);
    await grantCopy("key-1", IDS.alice, ep);
    await grantCopy("key-2", IDS.alice, ep);
    expect(await copies(IDS.alice)).toBe(2);
  });
});

describe("a grant is scoped to the event it was authorized for", () => {
  // The admin token names one combine. Everything below is what that has to
  // mean at the write: before this, the RPC asked only whether the ids EXISTED,
  // so a valid token for this event minted copies of any other event's cards,
  // to anybody in the league — and resync_card_pull bumped that other event's
  // public "packed by N" count on the way past.
  const OTHER_EVENT = "00000000-0000-4000-8000-0000000000ee";

  /** A second combine with Alice on its roster and nobody else. */
  async function seedOtherEvent(): Promise<string> {
    await sql(
      `INSERT INTO public.events (id, name, year, active)
       VALUES ($1, 'Last Year', 2025, false)
       ON CONFLICT (id) DO NOTHING`,
      [OTHER_EVENT],
    );
    return one<string>(
      `INSERT INTO public.event_participants (event_id, participant_id, running_order)
       VALUES ($1, $2, 1) RETURNING id::text AS r`,
      [OTHER_EVENT, IDS.alice],
    );
  }

  // Every refusal also burns no key: otherwise the honest retry would replay a
  // grant that never happened.
  it.each([
    ["a card from somebody else's combine", IDS.alice, seedOtherEvent, /Card not found/],
    // Outsider is a real participant with a real id and is deliberately off the
    // roster. A copy filed against them is a card in a vault this commissioner
    // has no say over.
    [
      "a recipient who is not on this event's roster",
      IDS.outsider,
      () => epFor(IDS.alice),
      /not in this event/,
    ],
    ["a card that does not exist", IDS.alice, () => Promise.resolve(NOBODY), /./],
  ] satisfies [string, string, () => Promise<string>, RegExp][])(
    "refuses %s, and leaves no key behind",
    async (_, participant, card, error) => {
      await expect(grantCopy("key-1", participant, await card())).rejects.toThrow(error);
      expect(await copies(participant)).toBe(0);
      expect(await count("FROM public.admin_grants")).toBe(0);
    },
  );

  it("leaves the other event's public count exactly where it was", async () => {
    // The half of the breach that is visible to people who are not in this
    // league's admin panel at all.
    const theirs = await seedOtherEvent();
    await expect(grantCopy("key-1", IDS.alice, theirs)).rejects.toThrow();
    expect(await count("FROM public.card_pulls WHERE event_participant_id = $1", [theirs])).toBe(0);
  });

  it("refuses a grant that names no event at all", async () => {
    // The signature defaults `_event_id` so a server still running the old
    // bundle against a migrated database fails loudly here instead of resolving
    // to an unscoped grant. A deploy is the one moment both versions exist.
    const ep = await epFor(IDS.alice);
    await expect(rpc("grant_card_copy", [IDS.alice, ep, "standard"])).rejects.toThrow(
      /needs the event/,
    );
    expect(await copies(IDS.alice)).toBe(0);
  });

  it("still grants freely inside the event the token names", async () => {
    // The honest path, unchanged — including on a combine that is over, which is
    // exactly when a lost collection gets put back. `active` is deliberately not
    // part of the rule.
    await sql("UPDATE public.events SET active = false WHERE id = $1", [IDS.event]);
    await grantCopy("key-1", IDS.alice, await epFor(IDS.bob));
    expect(await copies(IDS.alice)).toBe(1);
  });
});

describe("grant_secret_card_once", () => {
  type Granted = {
    repeat: boolean;
    completedCollection: unknown;
    pullId: string;
    duplicate: boolean;
    tier: string;
  };
  const grant = (key: string) =>
    rpc<Granted>("grant_secret_card_once", [key, IDS.alice, CARD, IDS.event]);

  beforeEach(async () => {
    // A one-card set, so the first grant finishes it and the trophy is in play.
    await sql(
      `INSERT INTO public.secret_collections (id, label, active)
       VALUES ('pets', 'Pets', true)
       ON CONFLICT (id) DO UPDATE SET active = true`,
    );
    await sql(
      `INSERT INTO public.secret_cards (id, name, collection, active, art_path)
       VALUES ($1, 'Ghost', 'pets', true, 'secret/ghost.png')`,
      [CARD],
    );
  });

  it("deals a secret once per key, and does not celebrate the same finished set twice", async () => {
    const first = await grant("key-1");
    const second = await grant("key-1");
    expect(first.repeat).toBe(false);
    expect(second.repeat).toBe(true);
    expect(
      await count("FROM public.secret_card_pulls WHERE participant_id = $1", [IDS.alice]),
    ).toBe(1);
    expect(first.completedCollection).not.toBeNull();
    expect(second.completedCollection).toBeNull();
  });

  it("hands ownership to a better granted copy, and rewrites no level", async () => {
    // grant_secret_card follows the rule every other add-a-copy path does: the
    // better roll owns the card, the old copy becomes the spare at its own level.
    const first = await withSecretRoll("epic", () => grant("key-1"));
    const second = await withSecretRoll("mythic", () => grant("key-2"));
    expect(second).toMatchObject({ duplicate: true, tier: "mythic" });

    const rows = await sql<{ id: string; tier: string; is_duplicate: boolean }>(
      "SELECT id, tier, is_duplicate FROM public.secret_card_pulls ORDER BY created_at",
    );
    expect(rows).toEqual([
      { id: first.pullId, tier: "epic", is_duplicate: true },
      { id: second.pullId, tier: "mythic", is_duplicate: false },
    ]);

    // A worse one after that stays the spare.
    const third = await withSecretRoll("rare", () => grant("key-3"));
    expect(
      await one<string>("SELECT id AS r FROM public.secret_card_pulls WHERE NOT is_duplicate"),
    ).toBe(second.pullId);
    expect(third).toMatchObject({ duplicate: true, tier: "rare" });
  });
});

/** A device's secret pull and pack open, plus a streak rung when `rung` is set. */
async function seedGuestCollection({ rung = true } = {}) {
  await sql(
    `INSERT INTO public.secret_cards (id, name, collection, active)
     VALUES ($1, 'Ghost', 'pets', true) ON CONFLICT (id) DO NOTHING`,
    [CARD],
  );
  await sql(
    `INSERT INTO public.secret_card_pulls (guest_id, secret_card_id, pulled_on, tier)
     VALUES ($1, $2, current_date, 'common')`,
    [GUEST, CARD],
  );
  await sql(
    `INSERT INTO public.pack_opens (guest_id, opened_on, event_id, card_count)
     VALUES ($1, current_date, $2, 3)`,
    [GUEST, IDS.event],
  );
  if (rung) {
    await sql(
      `INSERT INTO public.streak_milestone_claims
         (guest_id, streak_started_on, milestone, claimed_on, event_id)
       VALUES ($1, current_date, 3, current_date, $2)`,
      [GUEST, IDS.event],
    );
  }
}

describe("bind_account_to_player", () => {
  // The claim screen's own path, and the shape attach_device_to_player was
  // written to retire still standing on it: an account row committed as a member
  // and only THEN three separate requests to move the collection that row now
  // claims to own. A failure partway left the account bound with its packs and
  // rungs behind on a guest id nothing reads again — and no rollback, because
  // each of those was its own transaction.
  type Bound = { bound: boolean; name?: string; boundName?: string };
  const bind = (...args: unknown[]) => rpc<Bound>("bind_account_to_player", [USER, ...args]);

  /** What is still filed against the guest, across all three tables. */
  async function stillOnGuest() {
    const on = (table: string) => count(`FROM public.${table} WHERE guest_id = $1`, [GUEST]);
    return {
      secrets: await on("secret_card_pulls"),
      packs: await on("pack_opens"),
      rungs: await on("streak_milestone_claims"),
    };
  }

  it("upgrades a guest account and empties the guest id in one go", async () => {
    await account({ guest: GUEST });
    await seedGuestCollection();

    expect(await bind(IDS.alice)).toMatchObject({ bound: true, name: "Alice" });
    expect(await accountRow()).toEqual({ participant_id: IDS.alice, guest_id: null });
    // All three, which is the property. Two out of three is the state that pays
    // a milestone twice.
    expect(await stillOnGuest()).toEqual({ secrets: 0, packs: 0, rungs: 0 });
  });

  it("creates the row when the account has never had one", async () => {
    expect(await bind(IDS.alice)).toMatchObject({ bound: true });
    expect((await accountRow()).participant_id).toBe(IDS.alice);
  });

  it("treats re-claiming the same player as a no-op", async () => {
    // The phone may simply have lost its token and re-run the paper code.
    await account({ participant: IDS.alice });
    expect(await bind(IDS.alice)).toMatchObject({ bound: true, name: "Alice" });
  });

  it("refuses a second, different player and names the one that stands", async () => {
    // syncAccount treats this row as authoritative, so taking it over would
    // re-mint every other device onto the new player.
    await account({ participant: IDS.alice });
    expect(await bind(IDS.bob)).toMatchObject({ bound: false, boundName: "Alice" });
    expect((await accountRow()).participant_id).toBe(IDS.alice);
  });

  it("files a guest the caller names against whoever actually won the row", async () => {
    // syncAccount read the account's guest identity before calling. If a bind
    // from another device landed in between, the row's own guest_id has already
    // been cleared by the winner — and that collection would be stranded by the
    // very write meant to rescue it.
    await account({ participant: IDS.alice });
    await seedGuestCollection();

    expect(await bind(IDS.bob, GUEST)).toMatchObject({ bound: false });
    expect(await stillOnGuest()).toEqual({ secrets: 0, packs: 0, rungs: 0 });
    expect(await one<string>("SELECT participant_id::text AS r FROM public.pack_opens")).toBe(
      IDS.alice,
    );
  });

  it("refuses a player the league has never heard of, moving nothing", async () => {
    await account({ guest: GUEST });
    await seedGuestCollection();
    await expect(bind(NOBODY)).rejects.toThrow(/No such player/);
    expect(await stillOnGuest()).toEqual({ secrets: 1, packs: 1, rungs: 1 });
    expect((await accountRow()).guest_id).toBe(GUEST);
  });

  it("binds nothing at all when a move partway through fails", async () => {
    // The property the three sequential requests could not have. Breaking the
    // LAST of the three moves is the harshest version: the row has been written
    // and two tables have already moved by the time it raises.
    await account({ guest: GUEST });
    await seedGuestCollection();
    // NOT VALID, so the existing row is left alone and the constraint still
    // fires on the UPDATE that re-parents it — which is the third move.
    await sql(
      "ALTER TABLE public.streak_milestone_claims ADD CONSTRAINT tmp_boom CHECK (false) NOT VALID",
    );
    try {
      await expect(bind(IDS.alice)).rejects.toThrow();
      // Everything, back where it started — including the account row, which the
      // old path had already committed as a member by this point.
      expect(await stillOnGuest()).toEqual({ secrets: 1, packs: 1, rungs: 1 });
      expect(await accountRow()).toEqual({ participant_id: null, guest_id: GUEST });
    } finally {
      await sql("ALTER TABLE public.streak_milestone_claims DROP CONSTRAINT IF EXISTS tmp_boom");
    }
  });
});

describe("attach_device_to_player", () => {
  const attach = (participant: string) =>
    rpc<{ name: string; secrets: number }>("attach_device_to_player", [participant, GUEST]);
  const owners = (table: string) =>
    sql<{ guest_id: string | null; participant_id: string | null }>(
      `SELECT guest_id::text, participant_id::text FROM public.${table}`,
    );

  it("moves the whole device or none of it", async () => {
    await seedGuestCollection({ rung: false });

    expect(await attach(IDS.alice)).toMatchObject({ name: "Alice", secrets: 1 });
    for (const table of ["secret_card_pulls", "pack_opens"]) {
      expect(await owners(table)).toEqual([{ guest_id: null, participant_id: IDS.alice }]);
    }
  });

  it("refuses a player the league has never heard of, moving nothing", async () => {
    await seedGuestCollection({ rung: false });
    await expect(attach(NOBODY)).rejects.toThrow(/No such player/);
    expect(await owners("pack_opens")).toEqual([{ guest_id: GUEST, participant_id: null }]);
  });

  it("binds an account that was still acting as this guest", async () => {
    await account({ guest: GUEST });
    await attach(IDS.alice);
    expect((await accountRow()).participant_id).toBe(IDS.alice);
  });

  it("cannot be handed two accounts to choose between", async () => {
    // This function reads the row for a guest with a singular SELECT INTO and
    // no ORDER BY. plpgsql does not raise on a second match, it takes whichever
    // the scan returns first — so with two rows a code redeemed by one account
    // promoted an arbitrary one of them, possibly the other. The database now
    // refuses to get into that state, which is what lets the read stay singular.
    const first = "00000000-0000-4000-8000-00000000ac01";
    await sql("INSERT INTO public.account_identities (user_id, guest_id) VALUES ($1, $2)", [
      first,
      GUEST,
    ]);
    await expect(account({ guest: GUEST })).rejects.toThrow();

    await attach(IDS.alice);
    const rows = await sql<{ user_id: string; participant_id: string | null }>(
      "SELECT user_id::text, participant_id::text FROM public.account_identities",
    );
    expect(rows).toEqual([{ user_id: first, participant_id: IDS.alice }]);
  });
});
