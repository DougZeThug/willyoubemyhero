// Streaks against real Postgres: recomputed from pack_opens in the RPC, so a phone cannot lengthen
// one, and a milestone pays once per run whatever is tapped, lost or merged.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, count, isDenied, IDS, one, seedEvent, sql, together } from "./helpers";
import {
  STREAK_MILESTONES,
  standing,
  waitingRewards,
  walkStreak,
  type PastClaim,
} from "../../src/lib/streaks";
import { secretTierRank } from "../../src/lib/secret-rarity";
import { leagueDay, LEAGUE_TIME_ZONE } from "../../src/lib/league-day";

afterAll(closeDb);
beforeEach(seedEvent);

const CARD_A = "00000000-0000-4000-8000-00000000ce01";
const CARD_B = "00000000-0000-4000-8000-00000000ce02";
const GUEST = "00000000-0000-4000-8000-00000000ce03";

type Reward = { kind: string; pullId: string; cardId: string; tier: string; duplicate: boolean };
type ClaimResult = {
  ok: boolean;
  reason?: string;
  milestone?: number;
  streak?: number;
  floor?: string | null;
  reward?: Reward;
};
type Who = { participantId?: string; guestId?: string };

async function seedSecrets(n = 2) {
  for (const [i, id] of [CARD_A, CARD_B].slice(0, n).entries()) {
    await sql(
      `INSERT INTO public.secret_cards (id, name, art_path, active, weight)
       VALUES ($1, $2, $3, true, 100)`,
      [id, `Secret ${i}`, `secrets/${id}/art.png`],
    );
  }
}

/** An account for this identity, which is what the claim gate looks for. */
async function seedAccount({ participantId, guestId }: Who) {
  await sql(
    `INSERT INTO public.account_identities (user_id, participant_id, guest_id)
     VALUES (gen_random_uuid(), $1, $2)`,
    [participantId ?? null, guestId ?? null],
  );
}

/** A run of `n` league days ending today, laid out behind one real open: the RPC's New York date is
 * the only safe "today", since this session is UTC. */
async function openDays(n: number, { participantId = IDS.alice, guestId }: Who = {}) {
  const member = guestId ? null : participantId;
  await sql("SELECT public.record_pack_open($1, $2, 3, $3)", [member, IDS.event, guestId ?? null]);
  await sql(
    `INSERT INTO public.pack_opens (participant_id, guest_id, opened_on, event_id, card_count)
     SELECT $1, $2, (SELECT max(opened_on) FROM public.pack_opens
                      WHERE ($1::uuid IS NOT NULL AND participant_id = $1)
                         OR ($2::uuid IS NOT NULL AND guest_id = $2)) - g, $3, 3
       FROM generate_series(1, $4::int) g`,
    [member, guestId ?? null, IDS.event, n - 1],
  );
}

/** Two secrets in the catalogue (or `secrets`), an account for Alice, and `days` of streak. */
async function ready(days: number, secrets = 2) {
  await seedSecrets(secrets);
  await seedAccount({ participantId: IDS.alice });
  await openDays(days);
}

const CLAIM = "SELECT public.claim_streak_milestone($1, $2, $3, $4) AS r";
const claim = (milestone: number, { participantId, guestId }: Who = {}) =>
  one<ClaimResult>(CLAIM, [
    participantId ?? (guestId ? null : IDS.alice),
    guestId ?? null,
    milestone,
    IDS.event,
  ]);

/** The reward a claim has to have paid for the test to mean anything. */
async function paid(milestone: number, who: Who = {}): Promise<Reward> {
  const res = await claim(milestone, who);
  if (!res.reward) throw new Error(`Milestone ${milestone} paid nothing: ${res.reason ?? "?"}`);
  return res.reward;
}

/** Shift every pack day back by `days`, in two hops via an empty range: the unique index is not
 * deferrable, so a one-step shift collides row by row. */
async function shiftDays(days: number, participantId = IDS.alice) {
  await sql("UPDATE public.pack_opens SET opened_on = opened_on - 1000 WHERE participant_id = $1", [
    participantId,
  ]);
  await sql(
    "UPDATE public.pack_opens SET opened_on = opened_on + $1::int WHERE participant_id = $2",
    [1000 - days, participantId],
  );
}

/** And what was collected on them with it. */
const shiftClaims = (days: number) =>
  sql(
    `UPDATE public.streak_milestone_claims
        SET streak_started_on = streak_started_on - $1::int, claimed_on = claimed_on - $1::int`,
    [days],
  );

const claimRows = () => count("FROM public.streak_milestone_claims");
const pullRows = () => count("FROM public.secret_card_pulls");
const pullRow = (id: string) =>
  one<{ tier: string; is_duplicate: boolean; granted: boolean; participant_id: string | null; guest_id: string | null }> // prettier-ignore
  ("SELECT to_jsonb(s) AS r FROM public.secret_card_pulls s WHERE id = $1", [id]);
const owningTier = () =>
  one<string>(
    "SELECT tier AS r FROM public.secret_card_pulls WHERE participant_id = $1 AND NOT is_duplicate",
    [IDS.alice],
  );

/** Alice's pack days and the league's today, as walkStreak takes them. */
async function walked(cut?: string) {
  const days = await sql<{ d: string }>(
    "SELECT opened_on::text AS d FROM public.pack_opens WHERE participant_id = $1",
    [IDS.alice],
  );
  return walkStreak(
    days.map((r) => r.d),
    leagueDay(),
    cut,
  ).current;
}

/** The rewards the app would offer this person right now, off the rows Postgres holds. */
async function offered({ participantId, guestId }: Who) {
  const whose = participantId ? "participant_id = $1" : "guest_id = $1";
  const id = [participantId ?? guestId];
  const days = await sql<{ d: string }>(
    `SELECT opened_on::text AS d FROM public.pack_opens WHERE ${whose}`,
    id,
  );
  const claims = await sql<PastClaim>(
    `SELECT milestone, streak_started_on::text, claimed_on::text
       FROM public.streak_milestone_claims WHERE ${whose}`,
    id,
  );
  const { streak, milestones } = standing(
    days.map((r) => r.d),
    claims,
    leagueDay(),
  );
  return { day: streak.current, waiting: waitingRewards(milestones).map((m) => m.days) };
}

/** Take whatever the app offers next until it offers nothing, tapping every reward twice: the
 * second tap is the retry of somebody whose first answer never came back. */
async function collectAll(who: Who) {
  const order: number[] = [];
  for (;;) {
    const [next] = (await offered(who)).waiting;
    if (next === undefined || order.length > 9) return order;
    expect((await claim(next, who)).ok).toBe(true);
    expect((await claim(next, who)).ok).toBe(false);
    order.push(next);
  }
}

describe("grants", () => {
  it("keeps the claims table and every function out of the publishable key's reach", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      for (const [text, params] of [
        ["SELECT * FROM public.streak_milestone_claims", []],
        [
          `INSERT INTO public.streak_milestone_claims
             (participant_id, streak_started_on, milestone, claimed_on)
           VALUES ($1, current_date, 3, current_date)`,
          [IDS.alice],
        ],
        ["SELECT public.claim_streak_milestone($1, NULL, 3, NULL)", [IDS.alice]],
        ["SELECT public.pull_bonus_secret_card($1, NULL, NULL, NULL)", [IDS.alice]],
        ["SELECT public.roll_secret_tier_at_least('rare')", []],
        ["SELECT * FROM public.streak_runs($1, NULL)", [IDS.alice]],
        ["SELECT public.claim_guest_streak_milestones($1, $2)", [IDS.alice, GUEST]],
        ["SELECT public.merge_guest_streak_milestones($1, $2)", [GUEST, GUEST]],
      ] satisfies [string, unknown[]][]) {
        expect(await isDenied(role, text, params), text).toBe(true);
      }
    }
  });
});

describe("streak_runs", () => {
  const runLengths = async () =>
    (
      await sql<{ len: number }>(
        "SELECT len FROM public.streak_runs($1, NULL) ORDER BY started_on",
        [IDS.alice],
      )
    ).map((r) => r.len);

  it("collapses consecutive days into one run, splits on a gap, and agrees with walkStreak", async () => {
    // TS decides if the button shows, SQL if the claim is allowed; disagreeing, the button does
    // nothing.
    await openDays(4);
    await sql(
      `INSERT INTO public.pack_opens (participant_id, opened_on, event_id, card_count)
       SELECT $1, min(opened_on) - 5, $2, 3 FROM public.pack_opens WHERE participant_id = $1`,
      [IDS.alice, IDS.event],
    );
    expect(await runLengths()).toEqual([1, 4]);
    expect(await walked()).toBe(4);
  });

  it("restarts the run at the day the capstone was cashed, and the ladder can be climbed again", async () => {
    // A cut-off, not a wipe: the days remain and the claim day starts the new run.
    await ready(60);
    expect((await claim(60)).ok).toBe(true);
    expect((await runLengths()).at(-1)).toBe(1);
    // And the TypeScript walk cuts on the same day, so the pill and the payout
    // agree about where the new run begins.
    const cut = await one<string>(
      "SELECT max(claimed_on)::text AS r FROM public.streak_milestone_claims WHERE milestone = 60",
    );
    expect(await walked(cut)).toBe(1);
    // One day of the new run is not three, so the bottom rung is out of reach
    // again rather than instantly re-payable.
    expect((await claim(3)).reason).toBe("not_earned");
  });
});

describe("claim_streak_milestone", () => {
  it("pays a bonus secret, files exactly one claim, and records the payout on it", async () => {
    await ready(3);
    const res = await claim(3);
    expect(res).toMatchObject({ ok: true, milestone: 3, streak: 3, reward: { kind: "secret" } });
    const pullId = res.reward?.pullId ?? "";
    expect(await pullRow(pullId)).toMatchObject({ granted: true, participant_id: IDS.alice });
    expect(
      await sql("SELECT reward_ref::text, reward_kind FROM public.streak_milestone_claims"),
    ).toEqual([{ reward_ref: pullId, reward_kind: "secret" }]);
  });

  it.each([
    ["an identity with no account behind it", "account_required", 3, () => seedSecrets().then(() => openDays(3))], // prettier-ignore
    ["a streak that is not there yet", "not_earned", 3, () => ready(2)],
    ["a milestone that is not on the ladder", "unknown_milestone", 5, () => ready(30)],
    ["a milestone below the ladder", "unknown_milestone", 1, () => ready(30)],
    ["an unknown participant", "not_found", 3, () => Promise.resolve(), "00000000-0000-4000-8000-0000000000de"], // prettier-ignore
    // Said softly: an empty catalogue is nobody's mistake.
    ["a claim when the catalogue is empty", "unavailable", 3, () => seedAccount({ participantId: IDS.alice }).then(() => openDays(3))], // prettier-ignore
  ] satisfies [string, string, number, () => Promise<unknown>, string?][])(
    "refuses %s, and writes nothing",
    async (_, reason, milestone, setup, participantId = IDS.alice) => {
      await setup();
      expect((await claim(milestone, { participantId })).reason).toBe(reason);
      expect(await claimRows()).toBe(0);
      expect(await pullRows()).toBe(0);
    },
  );

  it("is idempotent however many times it is tapped", async () => {
    await ready(3);
    expect((await claim(3)).ok).toBe(true);
    for (let i = 0; i < 25; i++) expect((await claim(3)).reason).toBe("claimed");
    expect(await claimRows()).toBe(1);
    expect(await pullRows()).toBe(1);
  });

  it("pays once when two connections race the same milestone", async () => {
    await ready(3);
    const args = [IDS.alice, null, 3, IDS.event];
    const answers = await together<ClaimResult>([CLAIM, args], [CLAIM, args]);
    expect(answers.filter((r) => r.ok)).toHaveLength(1);
    expect(await claimRows()).toBe(1);
    expect(await pullRows()).toBe(1);
  });

  it.each([
    ["still counts a run that ended yesterday, alive but at risk", 1, { ok: true }],
    ["forgets a run that ended two days ago", 2, { reason: "not_earned" }],
  ])("%s", async (_, back, outcome) => {
    await ready(3);
    await shiftDays(back);
    expect(await claim(3)).toMatchObject(outcome);
  });

  it("lets a rebuilt streak earn the same milestone again", async () => {
    await ready(3);
    expect((await claim(3)).ok).toBe(true);

    // Move the claim with the days, or the new run reoccupies the same dates and proves nothing.
    await shiftDays(60);
    await shiftClaims(60);
    await openDays(3);
    expect((await claim(3)).ok).toBe(true);
    expect(await claimRows()).toBe(2);
  });

  it("does not re-arm a paid milestone when older days are merged in behind it", async () => {
    // A merged guest history can move the run's start back, so claims match the window, not the
    // start.
    await ready(3);
    expect((await claim(3)).ok).toBe(true);

    await sql(
      `INSERT INTO public.pack_opens (participant_id, opened_on, event_id, card_count)
       SELECT $1, min(opened_on) - g, $2, 3
         FROM public.pack_opens, generate_series(1, 2) g
        WHERE participant_id = $1
        GROUP BY g`,
      [IDS.alice, IDS.event],
    );
    expect((await claim(3)).reason).toBe("claimed");
    expect(await claimRows()).toBe(1);
    expect(await pullRows()).toBe(1);
  });

  it("keeps two people's streaks apart", async () => {
    await ready(3);
    await seedAccount({ participantId: IDS.bob });
    await openDays(1, { participantId: IDS.bob });

    expect((await claim(3)).ok).toBe(true);
    expect((await claim(3, { participantId: IDS.bob })).reason).toBe("not_earned");
  });

  it("pays a guest with an account, against their guest id", async () => {
    await seedSecrets();
    await seedAccount({ guestId: GUEST });
    await openDays(3, { guestId: GUEST });

    const { pullId } = await paid(3, { guestId: GUEST });
    expect(await pullRow(pullId)).toMatchObject({ guest_id: GUEST, granted: true });
  });

  it("collects two rungs of one long streak without colliding", async () => {
    await ready(7);
    expect((await claim(3)).ok).toBe(true);
    expect((await claim(7)).ok).toBe(true);
    expect(await claimRows()).toBe(2);
    expect(await pullRows()).toBe(2);
  });
});

describe("every reward, in the order the app offers them", () => {
  const alice = { participantId: IDS.alice };

  /** Everything the guest has goes over to Alice, in the order the merge RPCs do it. */
  async function moveOver() {
    await sql("SELECT public.claim_guest_packs($1, $2)", [IDS.alice, GUEST]);
    await sql("SELECT public.claim_guest_streak_milestones($1, $2)", [IDS.alice, GUEST]);
  }

  it("reaches both on day 8, once each", async () => {
    await ready(8);
    expect(await collectAll(alice)).toEqual([7, 3]);
    expect(await offered(alice)).toEqual({ day: 8, waiting: [] });
    expect(await pullRows()).toBe(2);
  });

  it("reaches all five on day 60 once each, and only then starts the run over", async () => {
    await ready(60);
    expect((await offered(alice)).waiting).toEqual([30, 14, 7, 3, 60]);
    expect(await collectAll(alice)).toEqual([30, 14, 7, 3, 60]);
    expect(await offered(alice)).toEqual({ day: 1, waiting: [] });
    expect(await claimRows()).toBe(5);
    expect(await pullRows()).toBe(5);
  });

  it("leaves nothing behind when the last one is all that waits", async () => {
    await ready(60);
    for (const rung of [3, 7, 14, 30]) await paid(rung);
    expect((await offered(alice)).waiting).toEqual([60]);
    expect(await collectAll(alice)).toEqual([60]);
  });

  it("would lose the others if the last one went first, which is what the order is for", async () => {
    await ready(60);
    await paid(60);
    expect(await offered(alice)).toEqual({ day: 1, waiting: [] });
    expect((await claim(30)).reason).toBe("not_earned");
  });

  it("carries a guest's whole run over to the account they make late", async () => {
    // Day 60 with nothing collected, because a guest without an account cannot collect.
    await seedSecrets();
    const guest = { guestId: GUEST };
    await openDays(60, guest);
    expect((await claim(30, guest)).reason).toBe("account_required");

    await moveOver();
    await seedAccount(alice);
    expect(await collectAll(alice)).toEqual([30, 14, 7, 3, 60]);
    expect(await pullRows()).toBe(5);
  });

  it("does not pay again what the guest had collected before", async () => {
    await seedSecrets();
    const guest = { guestId: GUEST };
    await seedAccount(guest);
    await openDays(60, guest);
    await paid(30, guest);
    await paid(3, guest);

    await moveOver();
    await seedAccount(alice);
    expect(await collectAll(alice)).toEqual([14, 7, 60]);
    expect(await claimRows()).toBe(5);
  });

  it("pays the days two phones shared once, whichever phone collected them", async () => {
    await ready(10);
    expect(await collectAll(alice)).toEqual([7, 3]);
    await openDays(45, { guestId: GUEST });
    expect((await offered({ guestId: GUEST })).waiting).toEqual([30, 14, 7, 3]);

    await moveOver();
    expect(await offered(alice)).toEqual({ day: 45, waiting: [30, 14] });
  });

  it("keeps to that when the account's own day 60 fell inside the guest's run", async () => {
    // Five days ago the account collected all five. The guest's run was going the whole time, so
    // every reward it shows as waiting was paid to the same person for the same days already.
    await ready(60);
    expect(await collectAll(alice)).toEqual([30, 14, 7, 3, 60]);
    await shiftDays(5);
    await shiftClaims(5);
    await openDays(5);
    await openDays(45, { guestId: GUEST });
    expect((await offered({ guestId: GUEST })).waiting).toEqual([30, 14, 7, 3]);

    await moveOver();
    // The run since the payout, as one person on one phone would have had it.
    expect(await offered(alice)).toEqual({ day: 6, waiting: [3] });
    expect(await collectAll(alice)).toEqual([3]);
    const paidPerRung = await sql<{ milestone: number; n: number }>(
      `SELECT milestone, count(*)::int AS n FROM public.streak_milestone_claims
        GROUP BY milestone ORDER BY milestone`,
    );
    expect(paidPerRung.map((r) => [r.milestone, r.n])).toEqual([
      [3, 2],
      [7, 1],
      [14, 1],
      [30, 1],
      [60, 1],
    ]);
  });

  it("carries on from the account's day 60 when the guest's run reaches far enough past it", async () => {
    await ready(60);
    await collectAll(alice);
    await shiftDays(40);
    await shiftClaims(40);
    await openDays(62, { guestId: GUEST });

    await moveOver();
    expect(await offered(alice)).toEqual({ day: 41, waiting: [30, 14, 7, 3] });
  });
});

describe("pull_bonus_secret_card", () => {
  it("leaves the day's pack untouched", async () => {
    // The whole reason the bonus inserts granted = true: a milestone is not the
    // pack, and must not cost somebody the one they have not opened yet.
    await ready(3);
    expect((await claim(3)).ok).toBe(true);
    expect(
      await one<{ fresh: boolean } | null>("SELECT public.open_pack($1, NULL, $2) AS r", [
        IDS.alice,
        IDS.event,
      ]),
    ).toMatchObject({ fresh: true });
  });

  it("marks a card they already own as a duplicate rather than failing", async () => {
    await ready(7, 1);
    expect((await claim(3)).ok).toBe(true);
    // Only one card exists, so the second bonus has to come back as a duplicate.
    expect(await claim(7)).toMatchObject({ ok: true, reward: { duplicate: true } });
  });
});

// reward_ref names a pull whose tier used to be raised in place by a better duplicate; since
// 20261007120000 none is rewritten, and the receipt stays frozen on the claim either way.
describe("what a rung paid", () => {
  const receipt = (milestone: number) =>
    one<{ id: string; reward_ref: string; reward_tier: string | null }>(
      "SELECT jsonb_build_object('id', id, 'reward_ref', reward_ref, 'reward_tier', reward_tier) AS r FROM public.streak_milestone_claims WHERE milestone = $1",
      [milestone],
    );

  it("writes the tier onto the claim, not just a pointer to a row that moves", async () => {
    await ready(60);
    // Day 60's floor is mythic and roll_secret_tier_at_least cannot go above it,
    // so this is the one rung whose payout is knowable from outside.
    expect((await paid(60)).tier).toBe("mythic");
    expect((await receipt(60)).reward_tier).toBe("mythic");
  });

  it("keeps an older rung's tier when a later duplicate takes ownership from the copy it named", async () => {
    // One card in the catalogue, so day 60's mythic has to come back as a
    // duplicate — which is exactly when ownership moves off the copy day 3 named.
    await ready(60, 1);
    const first = await paid(3);
    const three = await receipt(3);
    expect(three.reward_tier).toBe(first.tier);

    // Day 3 has no floor, so both sides are set to common for the hand-over to happen whatever
    // rolled.
    await sql("UPDATE public.secret_card_pulls SET tier = 'common' WHERE id = $1", [three.reward_ref]); // prettier-ignore
    await sql("UPDATE public.streak_milestone_claims SET reward_tier = 'common' WHERE id = $1", [three.id]); // prettier-ignore

    expect((await paid(60)).duplicate).toBe(true);

    // The copy day 3 named keeps the level it was rolled at and becomes the
    // spare; the mythic is the copy in the vault now.
    expect(await pullRow(three.reward_ref)).toMatchObject({ tier: "common", is_duplicate: true });
    expect(await owningTier()).toBe("mythic");
    // And the receipt did not follow either. Before this column, /you showed the
    // rung as having paid a mythic, over a claim toast that had said common.
    expect((await receipt(3)).reward_tier).toBe("common");
  });
});

describe("carrying a guest's claims", () => {
  it("moves them onto the participant so nothing pays twice", async () => {
    await seedSecrets();
    await seedAccount({ guestId: GUEST });
    await openDays(3, { guestId: GUEST });
    expect((await claim(3, { guestId: GUEST })).ok).toBe(true);

    await sql("SELECT public.claim_guest_packs($1, $2)", [IDS.alice, GUEST]);
    await sql("SELECT public.claim_guest_streak_milestones($1, $2)", [IDS.alice, GUEST]);
    expect(
      await sql("SELECT participant_id::text, guest_id::text FROM public.streak_milestone_claims"),
    ).toEqual([{ participant_id: IDS.alice, guest_id: null }]);

    await seedAccount({ participantId: IDS.alice });
    expect((await claim(3)).reason).toBe("claimed");
    expect(await pullRows()).toBe(1);
  });

  const guestClaim = (guest: string, startedOn = "current_date") =>
    sql(
      `INSERT INTO public.streak_milestone_claims
         (guest_id, streak_started_on, milestone, claimed_on, reward_kind)
       VALUES ($1, ${startedOn}, 3, current_date, 'secret')`,
      [guest],
    );

  it("drops a guest claim the member already holds for that run", async () => {
    await ready(3);
    expect((await claim(3)).ok).toBe(true);
    await guestClaim(GUEST, "(SELECT streak_started_on FROM public.streak_milestone_claims)");

    await sql("SELECT public.claim_guest_streak_milestones($1, $2)", [IDS.alice, GUEST]);
    expect(await claimRows()).toBe(1);
  });

  it("merges guest to guest", async () => {
    const other = "00000000-0000-4000-8000-00000000ce09";
    await guestClaim(other);
    await sql("SELECT public.merge_guest_streak_milestones($1, $2)", [GUEST, other]);
    expect(await sql("SELECT guest_id::text FROM public.streak_milestone_claims")).toEqual([
      { guest_id: GUEST },
    ]);
  });
});

describe("roll_secret_tier_at_least", () => {
  /** `n` rolls at one floor, in a single statement. */
  const roll = async (floor: string | null, n = 300) =>
    (
      await sql<{ tier: string }>(
        "SELECT public.roll_secret_tier_at_least($1) AS tier FROM generate_series(1, $2::int)",
        [floor, n],
      )
    ).map((r) => r.tier);

  it("never rolls below the floor it was given", async () => {
    const tiers = await roll("legendary");
    expect(tiers.every((t) => secretTierRank(t) <= secretTierRank("legendary"))).toBe(true);
    expect((await roll("mythic")).every((t) => t === "mythic")).toBe(true);
  });

  it("is a floor and not a pin — a good roll still stands", async () => {
    // A body returning its argument fails only this; at rare, 12% beat it, so a false failure is
    // ~1e-17.
    const tiers = await roll("rare");
    expect(tiers.some((t) => secretTierRank(t) < secretTierRank("rare"))).toBe(true);
  });

  it("degrades a floor it cannot read to the plain roll, rather than raising", async () => {
    // tier has no CHECK, so a bad floor would persist as "Common", and the claim row is filed
    // before the payout, so raising would undo it. Degrade quietly.
    for (const floor of [null, "gold", "__proto__"]) {
      const tiers = await roll(floor);
      expect(tiers.every((t) => secretTierRank(t) < 5)).toBe(true);
      expect(tiers).not.toContain(floor);
      // Not silently floored either: at the base rate 96% of rolls are worse
      // than legendary, so seeing none of them in 300 would be 4e-8.
      expect(tiers.some((t) => secretTierRank(t) > secretTierRank("legendary"))).toBe(true);
    }
  });
});

describe("the TypeScript ladder and the SQL one", () => {
  it("agree on every rung, on what each one pays, and that nothing between them is claimable", async () => {
    await ready(100);
    for (const m of STREAK_MILESTONES) {
      const res = await claim(m.days);
      expect(res.ok).toBe(true);
      // The floor map, pinned the same way the rung list is: this is the reason
      // claim_streak_milestone puts `floor` on the wire at all.
      expect(res.floor ?? null).toBe(m.tierFloor);
      // And it reached the row, rather than only the response.
      const tier = res.reward?.tier ?? "";
      if (m.tierFloor) {
        expect(secretTierRank(tier)).toBeLessThanOrEqual(secretTierRank(m.tierFloor));
      }
      expect((await pullRow(res.reward?.pullId ?? "")).tier).toBe(tier);
    }
    // Rejected even on a run long enough to have earned them, because the ladder
    // gate is the first check after the identity guard.
    for (const notARung of [1, 2, 4, 6, 8, 15, 29, 31, 59, 61, 100]) {
      expect((await claim(notARung)).reason).toBe("unknown_milestone");
    }
  });

  it("pays the capstone a mythic, even when the card is one they already hold", async () => {
    // One card, so the second claim is a duplicate, and a better one becomes the vault copy.
    await ready(100, 1);
    expect((await claim(3)).ok).toBe(true);
    expect(await paid(60)).toMatchObject({ tier: "mythic", duplicate: true });
    expect(await owningTier()).toBe("mythic");
  });

  it("agree on where a day ends", async () => {
    const [row] = await sql<{ zone: string; today: string }>(`
      SELECT (SELECT cfg FROM unnest(p.proconfig) AS cfg
               WHERE cfg LIKE 'TimeZone=%' OR cfg LIKE 'timezone=%') AS zone,
             (now() AT TIME ZONE 'America/New_York')::date::text AS today
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'claim_streak_milestone'
    `);
    expect(row.zone).toBe(`TimeZone=${LEAGUE_TIME_ZONE}`);
    expect(leagueDay()).toBe(row.today);
  });
});
