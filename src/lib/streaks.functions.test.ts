// Streaks above the database (the db suite proves the payout is atomic): claims file against the
// verified token, guests are read but not silently paid, and no token reads as an empty streak.
import { artTarget, artTargets } from "@/test/art-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, guestHeaders, memberHeaders } from "@/test/server-fn";
import { bucketWith, extraFiles, layerFiles } from "@/test/layer-bucket";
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

/** N consecutive league days ending today, as pack_opens returns them, on `leagueDay()`: a UTC
 * ladder ran a day ahead each night. */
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
    // Sent even with no identity, so the pill can show what a rung pays; the SQL side is pinned in
    // tests/db.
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
    // The schema allows two identities per player (shared handset, two emails). maybeSingle()
    // errored on that, hiding a claim the RPC would have allowed.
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
    // Pinned on the query shape too: this double does not emulate maybeSingle()'s multi-row error.
    const [read] = mock.callsFor("account_identities", "select");
    expect(read.terminal).toBe("await");
    expect(read.filters.map((f) => f.method)).toContain("limit");
  });

  it.each([
    // The window, not the exact start: a merged guest history moves the start back, and must not
    // re-arm.
    ["counts a claim inside the run, however far back the run now starts", 2, true],
    ["ignores a claim from a run that has since died", null, false],
  ])("%s", async (_, startIndex, claimed) => {
    const days = daysEndingToday(5);
    const started = startIndex === null ? "2020-01-01" : nth(days, startIndex).opened_on;
    statusDb(days, [{ milestone: 3, streak_started_on: started }]);
    expect(rung(await status(), 3)?.claimed).toBe(claimed);
  });

  it("keeps the run alive on the day the capstone was cashed at risk", async () => {
    // The run ended yesterday and the claim stamps today; read as dead, the strip vanished along
    // with its nudge to open today's pack.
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
    // That anchor is today's nudge; once it is yesterday, the gap is real. Uses the walk's own
    // step-back.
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

  describe("the reward that restarts the run", () => {
    const days = daysEndingToday(60);
    const start = nth(days, 0).opened_on;
    const taken = (...rungs: number[]) =>
      rungs.map((milestone) => ({ milestone, streak_started_on: start, claimed_on: start }));
    const onDay60 = (claims: object[]) =>
      withDb({
        "pack_opens.select": { data: days },
        "streak_milestone_claims.select": { data: claims },
        "rpc.claim_streak_milestone": paid(60, 60, start, "mythic"),
        "secret_cards.select": { data: { id: CARD, name: "Ghost", art_path: null, back_path: null } }, // prettier-ignore
      });

    it("is refused while one other is still waiting, whatever the phone believes", async () => {
      onDay60(taken(3, 7, 30));
      expect(await claim(60)).toEqual({ ok: false, reason: "earlier_waiting" });
      expect(mock.client.rpc).not.toHaveBeenCalled();
    });

    it("is paid once every other one is collected", async () => {
      onDay60(taken(3, 7, 14, 30));
      expect(await claim(60)).toMatchObject({ ok: true, milestone: 60 });
    });

    it("spends nothing when the run cannot be read", async () => {
      onDay60(taken(3, 7, 14, 30));
      withDb({ "pack_opens.select": { data: null, error: { message: "down" } } });
      await expect(claim(60)).rejects.toBeTruthy();
      expect(mock.client.rpc).not.toHaveBeenCalled();
    });

    it("holds back no other reward", async () => {
      withDb({ "rpc.claim_streak_milestone": { data: { ok: false, reason: "claimed" } } });
      await claim(30);
      expect(mock.callsFor("pack_opens", "select")).toHaveLength(0);
    });
  });

  it("reports a paid claim whose card cannot be read back as already collected", async () => {
    // Not `unavailable`, which means an empty catalogue before payment: the rung is spent, only the
    // picture is missing.
    withDb({
      "rpc.claim_streak_milestone": paid(7, 7, "2026-08-18", "epic"),
      "secret_cards.select": { data: null },
    });
    expect(await claim(7)).toEqual({ ok: false, reason: "claimed" });
  });

  describe("the card it pays", () => {
    type Paid = { card: { artUrl: string; layers?: object } };
    async function paidCard(art_path: string, storage: SupabaseResponses) {
      withDb({
        "rpc.claim_streak_milestone": paid(3, 4, "2026-08-21", "rare"),
        "secret_cards.select": { data: { id: CARD, name: "Ghost", art_path, back_path: null } },
        ...storage,
      });
      return ((await claim(3)) as Paid).card;
    }

    it("has its depth when both files are there", async () => {
      const path = "secrets/claim-deep/art-1.webp";
      const card = await paidCard(path, bucketWith(...layerFiles(path)));
      expect(artTargets(card.layers)).toEqual(layerFiles(path));
      expect(mock.storageBucket.createSignedUrls).toHaveBeenCalledTimes(1);
    });

    it("never comes with its introduction, nor asks for one", async () => {
      const path = "secrets/claim-film/art-1.webp";
      const json = JSON.stringify(await paidCard(path, bucketWith(...extraFiles(path))));
      expect(artTargets(json)).toContain(`${path}.maps.webp`);
      expect(json).not.toContain(".intro.webp");
      expect(mock.storageBucket.createSignedUrls.mock.calls[0][0]).toEqual(layerFiles(path));
    });

    it("has no such key with only one of them", async () => {
      const path = "secrets/claim-half/art-1.webp";
      const card = await paidCard(path, bucketWith(layerFiles(path)[1]));
      expect(card).not.toHaveProperty("layers");
    });

    it.each([
      ["fails", () => ({ error: { message: "storage down" } })],
      [
        "throws",
        () => {
          throw new Error("network");
        },
      ],
    ])("is still paid when signing the depth %s", async (label, bulk) => {
      const path = `secrets/claim-${label}/art-1.webp`;
      const storage = { ...bucketWith(), "storage.createSignedUrls": bulk };
      const card = await paidCard(path, storage);
      expect(artTarget(card.artUrl)).toBe(path);
      expect(card).not.toHaveProperty("layers");
    });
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
    // The silence rule by exact keys: a set size added here would reach the profile screen.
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

  it("asks storage nothing about depth, because this list never draws the art", async () => {
    const path = "secrets/history/art-1.webp";
    withHistory(
      [claimRow(3, "2026-08-03", PULL)],
      [{ id: PULL, secret_card_id: CARD, tier: "rare" }],
      [{ ...GHOST, art_path: path }],
    );
    const [entry] = await history();
    expect(entry.card?.name).toBe("Ghost");
    expect(entry.card).not.toHaveProperty("layers");
    expect(mock.storageBucket.createSignedUrls).not.toHaveBeenCalled();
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
    // reward_ref has no foreign key, since pulls move between identities; the rung still reads
    // cashed.
    withHistory([claimRow(7, "2026-08-07", OTHER_PULL)]);
    const res = await history();
    expect(res).toHaveLength(1);
    expect(res[0]?.card).toBeNull();
  });

  it("keeps each rung's own level when one card paid two of them", async () => {
    // Each copy rolls its own level, so the signed-view cache must key on the pull, not the card.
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
    // Until 20261007120000 a better duplicate raised the owning row in place, rewriting what a rung
    // paid; rows raised before then keep the raised tier.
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
