// The secret catalogue and guest merge against real Postgres (the pull is in open-pack.test.ts):
// the catalogue's rules, no function executable by `anon`, and claim_guest_secrets.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, isDenied, IDS, seedEvent, sql, withSecretRoll } from "./helpers";

afterAll(closeDb);
beforeEach(seedEvent);

/** One secret slot out of a dealt pack, in the shape the old daily pull had. */
type Pull = {
  pullId: string;
  cardId: string;
  day: string;
  duplicate: boolean;
  fresh: boolean;
} | null;

type Pack = {
  day: string;
  fresh: boolean;
  cards: { kind: string; id: string; pullId?: string; duplicate?: boolean }[];
} | null;

/** Open a secrets-only pack and return its first secret slot: the one card every test seeds. */
function firstSecret(pack: Pack): Pull {
  const slot = pack?.cards.find((c) => c.kind === "secret");
  if (!pack || !slot) return null;
  return { pullId: slot.pullId!, cardId: slot.id, day: pack.day, duplicate: !!slot.duplicate, fresh: pack.fresh }; // prettier-ignore
}

async function addCard(name: string, over: { active?: boolean; artPath?: string | null } = {}) {
  const [row] = await sql<{ id: string }>(
    `INSERT INTO public.secret_cards (name, art_path, active)
     VALUES ($1, $2, $3) RETURNING id`,
    [name, over.artPath === undefined ? `secrets/${name}/art-1.webp` : over.artPath, over.active ?? true], // prettier-ignore
  );
  return row.id;
}

async function open(participantId: string | null, guestId: string | null): Promise<Pull> {
  const [row] = await sql<{ open_pack: Pack }>("SELECT public.open_pack($1, $2, $3)", [
    participantId,
    guestId,
    null,
  ]);
  return firstSecret(row.open_pack);
}

const GUEST_A = "00000000-0000-4000-8000-0000000000e1";
const GUEST_B = "00000000-0000-4000-8000-0000000000e2";

const pull = (participantId = IDS.alice) => open(participantId, null);
/** The same pull, as a guest. Guests carry a server-minted id, not a participant. */
const pullAsGuest = (guestId = GUEST_A) => open(null, guestId);

/** Claims a guest's pulls for a player and hands back how many came across. */
async function claimGuest(participantId = IDS.alice, guestId = GUEST_A) {
  const [row] = await sql<{ claim_guest_secrets: number }>(
    "SELECT public.claim_guest_secrets($1, $2)",
    [participantId, guestId],
  );
  return row.claim_guest_secrets;
}

/** Moves the guest's rows off the member's day, so only the ownership rule bites. */
const offTheMembersDay = () =>
  sql("UPDATE public.secret_card_pulls SET pulled_on = pulled_on - 1 WHERE guest_id = $1", [
    GUEST_A,
  ]);

const look = async (id: string) =>
  (
    await sql<{ foil: string; border_fx: string }>(
      "SELECT foil, border_fx FROM public.secret_cards WHERE id = $1",
      [id],
    )
  )[0];

async function status(participantId: string | null = IDS.alice, guestId: string | null = null) {
  const [row] = await sql<{
    pack_status: { day: string; openedToday: boolean; secretsOwned: number; resetsAt: string };
  }>("SELECT public.pack_status($1, $2)", [participantId, guestId]);
  return row.pack_status;
}

const ledger = () =>
  sql<{ secret_card_id: string; pulled_on: string; is_duplicate: boolean }>(
    "SELECT secret_card_id, pulled_on, is_duplicate FROM public.secret_card_pulls ORDER BY pulled_on",
  );

describe("the RPCs are unreachable with the publishable key", () => {
  it.each(["anon", "authenticated"] as const)(
    "%s cannot execute claim_guest_secrets",
    async (role) => {
      // Reachable, it would let anyone graft a guest's cards onto any player.
      expect(
        await isDenied(role, "SELECT public.claim_guest_secrets($1, $2)", [IDS.alice, GUEST_A]),
      ).toBe(true);
    },
  );

  it("grants anon EXECUTE on none of the functions this app wrote", async () => {
    // A general guard, catching new RPCs and stray overloads; extension and trigger functions are
    // unreachable.
    const rows = await sql<{ sig: string }>(`
      SELECT p.oid::regprocedure::text AS sig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.prorettype <> 'pg_catalog.trigger'::regtype
         AND NOT EXISTS (
           SELECT 1 FROM pg_depend d
            WHERE d.objid = p.oid AND d.classid = 'pg_proc'::regclass AND d.deptype = 'e')
         AND (has_function_privilege('anon', p.oid, 'EXECUTE')
           OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
       ORDER BY sig
    `);
    expect(rows.map((r) => r.sig)).toEqual([]);
  });
});

describe("who is on a card, and what it says", () => {
  it("starts out empty on every card, old and new", async () => {
    await addCard("plain");
    expect(await sql("SELECT people, aliases, card_text FROM public.secret_cards")).toEqual([
      { people: [], aliases: [], card_text: null },
    ]);
  });

  it.each([
    ["more people than fit on one", "people = array_fill('Kit'::text, ARRAY[13])"],
    ["more words than fit on one", "card_text = repeat('x', 2001)"],
    ["no answer at all for the people", "people = NULL"],
    ["more other names than anybody needs", "aliases = array_fill('Kit'::text, ARRAY[13])"],
    ["no answer at all for the other names", "aliases = NULL"],
  ])("refuses %s", async (_what, set) => {
    await addCard("full");
    await expect(sql(`UPDATE public.secret_cards SET ${set}`)).rejects.toThrow();
  });

  it("keeps all of it from the publishable key, like everything else about a card", async () => {
    for (const role of ["anon", "authenticated"] as const)
      for (const column of ["people", "aliases", "card_text"])
        expect(await isDenied(role, `SELECT ${column} FROM public.secret_cards`)).toBe(true);
  });
});

describe("the look columns", () => {
  it("defaults a bare insert to the rosette spinner", async () => {
    const id = await addCard("Gary the Grill");
    expect(await look(id)).toEqual({ foil: "rosette", border_fx: "spin" });
  });

  it("rejects NULL, which no fallback in TS would catch", async () => {
    const id = await addCard("Gary the Grill");
    await expect(
      sql("UPDATE public.secret_cards SET border_fx = NULL WHERE id = $1", [id]),
    ).rejects.toThrow(/not-null/);
  });

  it("accepts an arbitrary string — the vocabulary lives in TS, not a CHECK", async () => {
    // Unknown values fall back in secretFoil, like card_rarity, so vocabulary changes need no
    // migration.
    const id = await addCard("Gary the Grill");
    await sql("UPDATE public.secret_cards SET foil = 'from-the-future', border_fx = 'wobble' WHERE id = $1", [id]); // prettier-ignore
    expect(await look(id)).toEqual({ foil: "from-the-future", border_fx: "wobble" });
  });
});

describe("claim_guest_secrets", () => {
  it("carries a guest's cards onto the player they claim", async () => {
    await addCard("Gary the Grill");
    await pullAsGuest(GUEST_A);
    expect(await claimGuest()).toBe(1);
    const rows = await sql<{ participant_id: string | null; guest_id: string | null }>(
      "SELECT participant_id, guest_id FROM public.secret_card_pulls",
    );
    expect(rows).toEqual([{ participant_id: IDS.alice, guest_id: null }]);
    expect(await status(IDS.alice)).toMatchObject({ secretsOwned: 1 });
  });

  describe("who owns the card afterwards, decided once", () => {
    // promote_best_secret_copy is the one decider since 20261007120000; the
    // inline DISTINCT ON fill that used to run first is gone.
    async function row(over: {
      participant?: string;
      guest?: string;
      card: string;
      tier: string;
      duplicate: boolean;
    }) {
      const [r] = await sql<{ id: string }>(
        `INSERT INTO public.secret_card_pulls
           (participant_id, guest_id, secret_card_id, pulled_on, is_duplicate, granted, tier)
         VALUES ($1, $2, $3, '2026-01-01', $4, true, $5) RETURNING id`,
        [over.participant ?? null, over.guest ?? null, over.card, over.duplicate, over.tier],
      );
      return r.id;
    }
    const owner = async (card: string) =>
      (
        await sql<{ id: string }>(
          `SELECT id FROM public.secret_card_pulls
            WHERE participant_id = $1 AND secret_card_id = $2 AND NOT is_duplicate`,
          [IDS.alice, card],
        )
      ).map((r) => r.id);

    // prettier-ignore
    it.each([
      ["keeps the member's own row on a tie of level and day", ["rare", false], ["rare", false], "mine"],
      ["hands ownership to a better guest copy", ["common", false], ["epic", false], "theirs"],
      ["gives an owner to a card the member held only as duplicates", ["epic", true], ["common", false], "mine"],
    ] as const)("%s", async (_, [myTier, myDuplicate], [theirTier, theirDuplicate], winner) => {
      const card = await addCard("Gary the Grill");
      const mine = await row({ participant: IDS.alice, card, tier: myTier, duplicate: myDuplicate });
      const theirs = await row({ guest: GUEST_A, card, tier: theirTier, duplicate: theirDuplicate });
      await claimGuest();
      expect(await owner(card)).toEqual([winner === "mine" ? mine : theirs]);
    });
  });

  it("keeps the member's own row when both spent the same day", async () => {
    // Their own pull is the one attached to the name the cards live on. Both
    // packs are dealt from a one-card catalogue, so both hold exactly Gary.
    await addCard("Gary the Grill");
    await pull(IDS.alice);
    await pullAsGuest(GUEST_A);
    await claimGuest();
    const rows = await ledger();
    expect(rows).toHaveLength(1);
    expect(await status(IDS.alice)).toMatchObject({ secretsOwned: 1 });
  });

  it("arrives as a duplicate when the member already owns the card", async () => {
    await addCard("Gary the Grill");
    await pull(IDS.alice);
    await pullAsGuest(GUEST_A);
    await offTheMembersDay();
    await claimGuest();
    const rows = await ledger();
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => !r.is_duplicate)).toHaveLength(1);
    expect(await status(IDS.alice)).toMatchObject({ secretsOwned: 1 });
  });

  it("hands ownership to a better guest copy, and rewrites no level", async () => {
    // The member's own copy used to be raised to the guest's level before the
    // guest's was demoted, leaving two rows at the better level.
    const id = await addCard("Gary the Grill");
    const mine = await withSecretRoll("rare", () => pull(IDS.alice));
    const theirs = await withSecretRoll("legendary", () => pullAsGuest(GUEST_A));
    await offTheMembersDay();

    await claimGuest();
    const rows = await sql<{ id: string; tier: string; is_duplicate: boolean }>(
      `SELECT id, tier, is_duplicate FROM public.secret_card_pulls
        WHERE participant_id = $1 AND secret_card_id = $2 ORDER BY created_at`,
      [IDS.alice, id],
    );
    expect(rows).toEqual([
      { id: mine?.pullId, tier: "rare", is_duplicate: true },
      { id: theirs?.pullId, tier: "legendary", is_duplicate: false },
    ]);
    expect(await status(IDS.alice)).toMatchObject({ secretsOwned: 1 });
  });

  it("keeps the member's own copy when the guest's only ties it", async () => {
    await addCard("Gary the Grill");
    const mine = await withSecretRoll("epic", () => pull(IDS.alice));
    await withSecretRoll("epic", () => pullAsGuest(GUEST_A));
    await offTheMembersDay();

    await claimGuest();
    const [owner] = await sql<{ id: string }>(
      "SELECT id FROM public.secret_card_pulls WHERE participant_id = $1 AND NOT is_duplicate",
      [IDS.alice],
    );
    expect(owner.id).toBe(mine?.pullId);
  });

  it("does nothing, and does not raise, for a participant who no longer exists or a guest with no cards", async () => {
    await addCard("Gary the Grill");
    await pullAsGuest(GUEST_A);
    expect(await claimGuest("00000000-0000-4000-8000-0000000000ee", GUEST_A)).toBe(0);
    expect(await claimGuest(IDS.alice, GUEST_B)).toBe(0);
  });
});

describe("claim_guest_secrets and a guest's granted rows", () => {
  it("keeps a guest's granted secret on a day the member also pulled", async () => {
    // A milestone grant and a daily pull share a day; the slot rule used to take the reward too.
    const daily = await addCard("Gary the Grill");
    const reward = await addCard("Tucker");
    // Out of the pool, so both daily pulls land on Gary and the reward row below
    // cannot collide with a Tucker the guest happened to draw.
    await sql("UPDATE public.secret_cards SET weight = 0 WHERE id = $1", [reward]);
    await pull(IDS.alice);
    await pullAsGuest(GUEST_A);
    await sql(
      `INSERT INTO public.secret_card_pulls (guest_id, secret_card_id, pulled_on, granted, tier)
       VALUES ($1, $2, current_date, true, 'rare')`,
      [GUEST_A, reward],
    );
    await claimGuest();
    const rows = await sql<{ secret_card_id: string; granted: boolean; guest_id: string | null }>(
      "SELECT secret_card_id, granted, guest_id FROM public.secret_card_pulls ORDER BY granted",
    );
    // The guest's daily pull lost to the member's, as before; the reward came across.
    expect(rows).toEqual([
      { secret_card_id: daily, granted: false, guest_id: null },
      { secret_card_id: reward, granted: true, guest_id: null },
    ]);
    expect(await status(IDS.alice)).toMatchObject({ secretsOwned: 2 });
  });
});

describe("claim_guest_secrets promotes a preserved reward", () => {
  it("leaves the member owning a card the guest now holds only as a reward", async () => {
    // The daily X loses the day but the granted X stays, and must become the owning row.
    const x = await addCard("Gary the Grill");
    const y = await addCard("Tucker");
    await sql("UPDATE public.secret_cards SET weight = 0 WHERE id = $1", [y]);
    await pullAsGuest(GUEST_A); // X, as their daily
    await sql(
      `INSERT INTO public.secret_card_pulls
         (guest_id, secret_card_id, pulled_on, is_duplicate, granted, tier)
       VALUES ($1, $2, current_date, true, true, 'rare')`,
      [GUEST_A, x],
    );
    // The member's daily lands on Y: X is out of the pool for a beat.
    await sql("UPDATE public.secret_cards SET weight = 0 WHERE id = $1", [x]);
    await sql("UPDATE public.secret_cards SET weight = 100 WHERE id = $1", [y]);
    await pull(IDS.alice);

    await claimGuest();
    const rows = await sql<{ secret_card_id: string; is_duplicate: boolean; granted: boolean }>(
      `SELECT secret_card_id, is_duplicate, granted FROM public.secret_card_pulls
        WHERE participant_id = $1 ORDER BY granted`,
      [IDS.alice],
    );
    expect(rows).toEqual([
      { secret_card_id: y, is_duplicate: false, granted: false },
      { secret_card_id: x, is_duplicate: false, granted: true },
    ]);
    expect(await status(IDS.alice)).toMatchObject({ secretsOwned: 2 });
  });
});
