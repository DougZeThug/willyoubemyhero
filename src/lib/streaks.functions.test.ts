// Streaks, above the database.
//
// The db suite proves the payout is atomic and happens once. What is checked
// here is everything the guards decide: that the identity a claim is filed
// against comes off a verified token and never off the payload, that a guest is
// read but not silently paid, and that a read with no token is an empty streak
// rather than a broken screen.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, guestHeaders, memberHeaders } from "@/test/server-fn";
import { signAdminToken, signGuestToken, signMemberToken } from "./session.server";
import type { StreakStatus } from "./streaks.functions";
import { previousDay, STREAK_MILESTONES } from "./streaks";
import { leagueDay } from "./league-day";
import { nth } from "./utils";

let mock = createSupabaseMock();

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const ME = "00000000-0000-4000-8000-0000000000aa";
const GUEST = "00000000-0000-4000-8000-0000000000bb";
const CARD = "00000000-0000-4000-8000-00000000ce01";
const PULL = "00000000-0000-4000-8000-00000000ce02";

const activeEvent = { "events.select": { data: { id: EVENT_ID } } };

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock({ ...activeEvent, ...responses });
}

const asMe = () => memberHeaders(signMemberToken(ME).token);
const asGuest = () => guestHeaders(signGuestToken(GUEST).token);

/**
 * N consecutive league days ending today, as the rows pack_opens would hand back.
 *
 * Anchored on `leagueDay()` rather than the UTC date: between 00:00 and 05:00 UTC
 * New York is still on yesterday, so a UTC-built ladder ended a day in the future
 * and the streak read as broken — a real failure every night, only in CI.
 */
/** The first day of a fixture run, without asserting the array is non-empty. */
function firstDay(days: { opened_on: string }[]): string {
  const first = days[0];
  if (!first) throw new Error("the fixture built no days");
  return first.opened_on;
}

function daysEndingToday(n: number) {
  const out: { opened_on: string }[] = [];
  const [y, m, d] = leagueDay().split("-").map(Number);
  for (let i = n - 1; i >= 0; i--) {
    const day = new Date(Date.UTC(y!, m! - 1, d! - i));
    out.push({ opened_on: day.toISOString().slice(0, 10) });
  }
  return out;
}

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  withDb();
});

type Headers = Record<string, string>;
type Mod = typeof import("./streaks.functions");

async function call<T = unknown>(name: keyof Mod, data?: unknown, headers: Headers = asMe()) {
  const mod = await import("./streaks.functions");
  return callServerFn<T>(mod[name] as Parameters<typeof callServerFn>[0], { data, headers });
}

describe("getStreakStatus", () => {
  const status = (headers: Headers = asMe()) =>
    call<StreakStatus>("getStreakStatus", undefined, headers);
  /** The three reads behind a status: the days, the claims, and whether an account exists. */
  const statusDb = (
    days: object[],
    claims: object[] = [],
    accounts: object[] = [{ user_id: "u" }],
  ) =>
    withDb({
      "pack_opens.select": { data: days },
      "streak_milestone_claims.select": { data: claims },
      "account_identities.select": { data: accounts },
    });
  const rung = (res: StreakStatus, days: number) => res.milestones.find((m) => m.days === days);

  it("answers a device with no identity with an empty streak, not an error", async () => {
    // Mirrors getSecretStatus. Throwing here puts the hook on its error path and
    // blanks the pill on the very first paint, before either token has hydrated.
    const res = await status({});
    expect(res.kind).toBeNull();
    expect(res.current).toBe(0);
    expect(res.canClaim).toBe(false);
    expect(res.milestones.every((m) => !m.earned && !m.claimed)).toBe(true);
    // Carried out to the phone even with no identity behind the request, so the
    // pill can say what a rung pays before anybody has a streak. Compared against
    // the ladder rather than restated: what the server actually PAYS at is pinned
    // against the SQL CASE over in tests/db/streaks.test.ts.
    expect(res.milestones.map((m) => m.tierFloor)).toEqual(
      STREAK_MILESTONES.map((m) => m.tierFloor),
    );
  });

  it("reads a member's days off their participant id", async () => {
    statusDb(daysEndingToday(3), [], []);
    const res = await status();
    expect(res.kind).toBe("member");
    expect(res.current).toBe(3);
    expect(mock.eqValue(mock.callsFor("pack_opens", "select")[0], "participant_id")).toBe(ME);
  });

  it("reads a guest's days off their guest id instead", async () => {
    statusDb(daysEndingToday(2), [], []);
    const res = await status(asGuest());
    expect(res.kind).toBe("guest");
    expect(res.current).toBe(2);
    const [read] = mock.callsFor("pack_opens", "select");
    expect(mock.eqValue(read, "guest_id")).toBe(GUEST);
    expect(mock.eqValue(read, "participant_id")).toBeUndefined();
  });

  it.each([
    ["withholds the claim button until there is an account behind the actor", asGuest, [], false],
    ["hands the button over once one exists", asGuest, [{ user_id: "u" }], true],
    // account_identities indexes participant_id and guest_id non-uniquely, so
    // this is a state the schema permits — two people signing in on a shared
    // handset, or one person with two emails. It used to read through
    // maybeSingle(), which answers more than one row with an error and a null
    // row, so canClaim went false and the button never appeared for someone
    // claim_streak_milestone would have authorised.
    [
      "still hands it over when two accounts have adopted the same identity",
      asMe,
      [{ user_id: "u1" }, { user_id: "u2" }],
      true,
    ],
  ])("%s", async (_, headers, accounts, canClaim) => {
    statusDb(daysEndingToday(3), [], accounts);
    const res = await status(headers());
    expect(res.canClaim).toBe(canClaim);
    expect(rung(res, 3)?.earned).toBe(true);
    // Pinned on the query shape, not just the answer: this double returns
    // whatever `data` is declared as and does not emulate maybeSingle()'s
    // multi-row error, so the assertion above alone would still pass against the
    // bug. A bounded existence read is what makes the duplicate harmless.
    const [read] = mock.callsFor("account_identities", "select");
    expect(read.terminal).toBe("await");
    expect(read.filters.map((f) => f.method)).toContain("limit");
  });

  it.each([
    // The window, not the exact start date. A guest history merging in moves the
    // run's first day backwards, and matching on equality would re-arm a
    // milestone that has already been paid.
    ["counts a claim inside the run, however far back the run now starts", 2, true],
    ["ignores a claim from a run that has since died", null, false],
  ])("%s", async (_, startIndex, claimed) => {
    const days = daysEndingToday(5);
    const started = startIndex === null ? "2020-01-01" : nth(days, startIndex).opened_on;
    statusDb(days, [{ milestone: 3, streak_started_on: started }]);
    expect(rung(await status(), 3)?.claimed).toBe(claimed);
  });

  it("keeps the run alive on the day the capstone was cashed at risk", async () => {
    // claim_streak_milestone takes a run that ended YESTERDAY and stamps the
    // claim today, so on a phone whose pack is still sealed the reset cut leaves
    // nothing behind it. Read as a dead streak, that took the whole strip off
    // the screen — flame, day line, ladder — and with it the one line asking
    // them to open today's pack.
    const today = leagueDay();
    // Sixty days ending yesterday: the run that bought the capstone.
    const days = daysEndingToday(61).slice(0, 60);
    statusDb(days, [{ milestone: 60, streak_started_on: firstDay(days), claimed_on: today }]);
    const res = await status();
    expect(res.current).toBe(1);
    expect(res.startedOn).toBe(today);
    expect(res.openedToday).toBe(false);
    // A one-day run owes nothing, so the screen and the payout still agree.
    expect(res.milestones.every((m) => !m.earned)).toBe(true);
  });

  it("is dead the day after a capstone claim nobody followed with a pack", async () => {
    // The anchor above is today's nudge, not a day nobody opened. Once it is
    // yesterday, the gap is a gap like any other.
    // The walk's own step-back, rather than hand-rolled Date maths beside it.
    const yesterday = previousDay(leagueDay());
    const days = daysEndingToday(61).slice(0, 59);
    statusDb(days, [{ milestone: 60, streak_started_on: firstDay(days), claimed_on: yesterday }]);
    const res = await status();
    expect(res.current).toBe(0);
    expect(res.startedOn).toBeNull();
  });
});

describe("claimStreakMilestone", () => {
  const claim = (milestone: number, headers: Headers = asMe()) =>
    call("claimStreakMilestone", { milestone }, headers);
  const paid = (milestone: number, streak: number, startedOn: string, tier: string) => ({
    data: {
      ok: true,
      milestone,
      streak,
      startedOn,
      reward: { kind: "secret", pullId: PULL, cardId: CARD, day: "2026-08-24", duplicate: false, tier, granted: true }, // prettier-ignore
    },
  });

  it.each([
    ["a device holding no token at all", () => ({})],
    ["an admin token", () => adminHeaders(signAdminToken(EVENT_ID).token)],
  ])("refuses %s", async (_, headers) => {
    await expect(claim(3, headers())).rejects.toThrow("Claim your player first");
  });

  it.each([5, 99, 101])(
    "rejects milestone %i, off the ladder, without reaching the database",
    async (milestone) => {
      await expect(claim(milestone)).rejects.toThrow();
      expect(mock.client.rpc).not.toHaveBeenCalled();
    },
  );

  it("files the claim against the token's id and the event it resolved itself", async () => {
    withDb({
      "rpc.claim_streak_milestone": paid(3, 4, "2026-08-21", "rare"),
      "secret_cards.select": { data: { id: CARD, name: "Ghost", art_path: null, back_path: null } },
    });
    // A participant id in the payload is ignored: there is no field for it.
    expect(await claim(3)).toMatchObject({ ok: true });
    expect(mock.client.rpc).toHaveBeenCalledWith("claim_streak_milestone", {
      _participant_id: ME,
      _guest_id: null,
      _milestone: 3,
      _event_id: EVENT_ID,
    });
  });

  it("files a guest's claim against their guest id", async () => {
    withDb({ "rpc.claim_streak_milestone": { data: { ok: false, reason: "account_required" } } });
    await claim(3, asGuest());
    expect(mock.client.rpc).toHaveBeenCalledWith("claim_streak_milestone", {
      _participant_id: null,
      _guest_id: GUEST,
      _milestone: 3,
      _event_id: EVENT_ID,
    });
  });

  it.each(["account_required", "not_earned", "claimed", "unavailable"])(
    "passes a soft %s refusal straight through rather than throwing it",
    async (reason) => {
      withDb({ "rpc.claim_streak_milestone": { data: { ok: false, reason } } });
      expect(await claim(7)).toEqual({ ok: false, reason });
    },
  );

  it("reports a paid claim whose card cannot be read back as already collected", async () => {
    // Not `unavailable`. The claim row and the bonus pull are committed by the
    // time this read runs, so the rung is spent and the card is in the vault —
    // only the picture is missing. `unavailable` is the RPC's word for an empty
    // catalogue, checked BEFORE the insert, where nothing was paid; reusing it
    // here told the ladder nothing had happened, so it went on offering a rung
    // the next tap could only refuse.
    withDb({
      "rpc.claim_streak_milestone": paid(7, 7, "2026-08-18", "epic"),
      "secret_cards.select": { data: null },
    });
    expect(await claim(7)).toEqual({ ok: false, reason: "claimed" });
  });
});

describe("getStreakHistory", () => {
  const OTHER_PULL = "00000000-0000-4000-8000-00000000ce03";
  const GHOST = { id: CARD, name: "Ghost", art_path: null, back_path: null };
  type Entry = {
    milestone: number;
    label: string | null;
    card: { name: string; tier: string } | null;
  };
  const history = (headers: Headers = asMe(), data?: unknown) =>
    call<Entry[]>("getStreakHistory", data, headers);
  const claimRow = (
    milestone: number,
    claimed_on: string,
    reward_ref: string | null,
    extra: object = {},
  ) => ({ milestone, streak_started_on: "2026-08-01", claimed_on, reward_ref, ...extra });

  /** The claims, their pulls and their cards — the whole three-hop path in one bag. */
  function withHistory(claims: unknown[], pulls: unknown[] = [], cards: unknown[] = []) {
    withDb({
      "streak_milestone_claims.select": { data: claims },
      "secret_card_pulls.select": { data: pulls },
      "secret_cards.select": { data: cards },
    });
  }

  it("answers a device with no identity with an empty list, not an error", async () => {
    // Same posture as getStreakStatus above: nothing claimed is a fact, and the
    // profile should render an empty section rather than an error boundary.
    expect(await history({})).toEqual([]);
  });

  it("reads a member's claims off their participant id, with no count but their own", async () => {
    withHistory(
      [claimRow(3, "2026-08-03", PULL)],
      [{ id: PULL, secret_card_id: CARD, tier: "mythic" }],
      [GHOST],
    );
    // There is no field for an id, which is what makes it unabusable rather
    // than merely unused.
    const res = await history(asMe(), { participantId: GUEST });
    expect(res).toHaveLength(1);
    expect(res[0]?.milestone).toBe(3);
    expect(res[0]?.card?.name).toBe("Ghost");
    const [read] = mock.callsFor("streak_milestone_claims", "select");
    expect(mock.eqValue(read, "participant_id")).toBe(ME);
    expect(mock.eqValue(read, "guest_id")).toBeUndefined();
    // The silence rule, asserted by exact keys rather than by reading the
    // markup: a set size added here would reach the profile screen, and every
    // other read in this app is pinned the same way.
    const [first] = res;
    expect(Object.keys(first ?? {}).sort()).toEqual([
      "card",
      "claimedOn",
      "label",
      "milestone",
      "streakStartedOn",
    ]);
    // And the card itself is the view getMySecrets already hands out, which has
    // no denominator on it either.
    expect(Object.keys(first?.card ?? {})).not.toContain("size");
    expect(Object.keys(first?.card ?? {})).not.toContain("total");
  });

  it("reads a guest's off their guest id instead", async () => {
    withHistory([]);
    await history(asGuest());
    const [read] = mock.callsFor("streak_milestone_claims", "select");
    expect(mock.eqValue(read, "guest_id")).toBe(GUEST);
    expect(mock.eqValue(read, "participant_id")).toBeUndefined();
  });

  it("names the rung, and falls back to its number if it has been retired", async () => {
    withHistory([
      claimRow(3, "2026-08-03", null),
      // A rung the ladder no longer lists. The number is the one thing about it
      // that was ever persisted, so the row still renders.
      claimRow(5, "2026-07-05", null, { streak_started_on: "2026-07-01" }),
    ]);
    expect((await history()).map((r) => [r.milestone, r.label])).toEqual([
      [3, STREAK_MILESTONES[0]!.label],
      [5, null],
    ]);
  });

  it("survives a payout whose pull has gone, rather than dropping the claim", async () => {
    // reward_ref carries no foreign key on purpose — a pull moves between
    // identities when a guest claims — so a dangling ref is a shape the schema
    // allows. The rung was still cashed and still has to say so.
    withHistory([claimRow(7, "2026-08-07", OTHER_PULL)]);
    const res = await history();
    expect(res).toHaveLength(1);
    expect(res[0]?.card).toBeNull();
  });

  it("keeps each rung's own level when one card paid two of them", async () => {
    // Every copy of a secret rolls its own level, and a milestone payout is a
    // copy — so two runs can be paid by the same card at two levels. The signed
    // view carries the level, so a cache keyed on the card alone made the second
    // rung wear the first one's word and pips.
    const OTHER = "00000000-0000-4000-8000-00000000ce04";
    withHistory(
      [
        claimRow(3, "2026-08-03", PULL),
        claimRow(3, "2026-06-03", OTHER, { streak_started_on: "2026-06-01" }),
      ],
      [
        { id: PULL, secret_card_id: CARD, tier: "mythic" },
        { id: OTHER, secret_card_id: CARD, tier: "common" },
      ],
      [GHOST],
    );
    const res = await history();
    expect(res.map((r) => r.card?.tier)).toEqual(["mythic", "common"]);
    expect(res.every((r) => r.card?.name === "Ghost")).toBe(true);
  });

  it.each([
    // reward_ref names a pull, and until 20261007120000 a pull's `tier` was a
    // live value: a later duplicate that rolled better raised the owning copy in
    // place. On a first acquisition reward_ref points at that owning row, so a
    // mythic pulled months later rewrote what this rung was shown to have paid,
    // against a claim toast that had said "common" on the day. Rows raised
    // before then still carry the raised tier, which is what this pins.
    [
      "says what the rung paid, not what the copy has since been upgraded to",
      "common",
      "mythic",
      "common",
    ],
    // Rows claimed before 20260911120000 have no reward_tier, and the pull is
    // the only thing that knows — the same value those rows already rendered.
    [
      "falls back to the pull for a claim made before the tier was written down",
      null,
      "epic",
      "epic",
    ],
  ])("%s", async (_, reward_tier, pullTier, shown) => {
    withHistory(
      [claimRow(3, "2026-08-03", PULL, { reward_tier })],
      [{ id: PULL, secret_card_id: CARD, tier: pullTier }],
      [GHOST],
    );
    expect((await history())[0]?.card?.tier).toBe(shown);
  });
});
