// Cashing a milestone, shared by home and pack so one ladder never pays twice. Kept: both latches,
// the order rewards are offered in, and a reveal for whoever held the phone.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createQueryWrapper } from "@/test/query";
import { leagueDay } from "@/lib/league-day";
import { previousDay, STREAK_MILESTONES } from "@/lib/streaks";
import type { StreakStatus } from "@/lib/streaks.functions";

const claimFn = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: () => claimFn,
}));

vi.mock("@/lib/card-sfx", () => ({ cardAudio: vi.fn() }));
import { cardAudio } from "@/lib/card-sfx";
import { useMilestoneClaim } from "./use-milestone-claim";

const CARD = { id: "s-1", name: "The Gazebo", tier: "rare" } as never;

/** The run every fixture below is standing on, and what the server files against. */
const RUN = "2026-08-21";

function streak(over: Partial<StreakStatus> = {}): StreakStatus {
  const current = over.current ?? 14;
  return {
    kind: "member",
    current,
    startedOn: "2026-08-21",
    lastOpenedOn: "2026-09-04",
    openedToday: true,
    today: "2026-09-04",
    canClaim: true,
    milestones: STREAK_MILESTONES.map((rung) => ({
      days: rung.days,
      label: rung.label,
      blurb: rung.blurb,
      tierFloor: rung.tierFloor,
      earned: current >= rung.days,
      claimed: false,
    })),
    ...over,
  };
}

/** The same streak with one rung already banked. */
function banked(status: StreakStatus, days: number): StreakStatus {
  return {
    ...status,
    milestones: status.milestones.map((rung) =>
      rung.days === days ? { ...rung, claimed: true } : rung,
    ),
  };
}

/** The server paying a rung, filed against `startedOn` when it says so. */
const paid = (milestone: number, startedOn?: string) => ({
  ok: true,
  milestone,
  streak: milestone,
  ...(startedOn ? { startedOn } : {}),
  duplicate: false,
  card: CARD,
});

function mount(actor: string | null, status: StreakStatus | null) {
  const { wrapper, client } = createQueryWrapper();
  return {
    ...renderHook(({ a, s }) => useMilestoneClaim(a, s), {
      wrapper,
      initialProps: { a: actor, s: status },
    }),
    client,
  };
}

/** Alice, on a run of `current` days, tapping `rung` and getting `answer` back. */
async function claimed(
  current: number,
  answer: object,
  rung = current,
  status = streak({ current }),
) {
  claimFn.mockResolvedValue(answer);
  const mounted = mount("m:alice", status);
  const invalidate = vi.spyOn(mounted.client, "invalidateQueries");
  await act(async () => {
    await mounted.result.current.claim(rung);
  });
  return { ...mounted, invalidate, status };
}

const EVERY_CACHE = [
  ["pack-streak", "m:alice"],
  ["my-secrets", "m:alice"],
  ["pack-status", "m:alice"],
  ["streak-history", "m:alice"],
];
const asked = (invalidate: { mock: { calls: unknown[][] } }) =>
  invalidate.mock.calls.map((call) => (call[0] as { queryKey?: unknown } | undefined)?.queryKey);

beforeEach(() => {
  claimFn.mockReset();
});

describe("which rung is offered", () => {
  it.each([
    ["nothing before a streak has been answered for", null, null],
    // Highest first, so a late 14-day claim collects the big one without climbing.
    ["the HIGHEST rung earned and not yet taken", streak({ current: 14 }), 14],
    [
      "the next rung down when the top one is already claimed",
      banked(streak({ current: 14 }), 14),
      7,
    ],
    ["nothing on a run that has reached no rung", streak({ current: 2 }), null],
    // Cashing 60 ends the run, and every reward still waiting on it went with it.
    ["the reward that restarts the run LAST", streak({ current: 60 }), 30],
    [
      "that one once it is all that is left",
      [3, 7, 14, 30].reduce(banked, streak({ current: 61 })),
      60,
    ],
  ] satisfies [string, StreakStatus | null, number | null][])("offers %s", (_, status, days) => {
    const { result } = mount("m:alice", status);
    expect(result.current.claimable?.days ?? null).toBe(days);
  });
});

describe("claiming", () => {
  it("opens the reveal with what the LADDER promised, not what the server said", async () => {
    // So the reveal prints the rung's floor even if an older server is still
    // answering.
    const { result } = await claimed(7, paid(7));
    expect(result.current.milestoneReveal).toMatchObject({
      milestone: 7,
      tierFloor: "rare",
      duplicate: false,
    });
  });

  it("refuses a second tap racing the first to the same rung", async () => {
    let release: (answer: unknown) => void = () => undefined;
    claimFn.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    const { result } = mount("m:alice", streak({ current: 3 }));
    await act(async () => {
      void result.current.claim(3);
      void result.current.claim(3);
    });
    expect(claimFn).toHaveBeenCalledTimes(1);
    await act(async () => {
      release(paid(3));
    });
  });

  it("does not offer the rung again when the query refetches still showing it unclaimed", async () => {
    // The real race: a focus refetch reports the rung unclaimed before the write shows;
    // `claimedRef` stops a second ceremony.
    const { result, rerender } = await claimed(3, paid(3, RUN));
    act(() => result.current.dismiss());

    // The refetch: a NEW object, same run, rung still reading unclaimed.
    rerender({ a: "m:alice", s: streak({ current: 3 }) });
    expect(result.current.claimable).toBeNull();
    expect(result.current.milestoneReveal).toBeNull();
  });

  it("offers the rung again once the run has been broken and rebuilt", async () => {
    // A rebuilt run is new and earnable again; a latch keyed on days alone hid a valid button.
    const { result, rerender } = await claimed(3, paid(3, RUN));
    expect(result.current.claimable).toBeNull();

    rerender({ a: "m:alice", s: streak({ current: 3, startedOn: "2026-09-20" }) });
    await waitFor(() => expect(result.current.claimable?.days).toBe(3));
  });

  it("latches on the run the SERVER filed the claim against", async () => {
    // The run turned over mid-request, so the latch keys on the server's run, not the render's.
    const { result, rerender } = await claimed(3, paid(3, "2026-09-01"));
    // Until the status catches up, the render's old run must not offer the paid rung again.
    expect(result.current.claimable).toBeNull();
    // The status catches up to the run the claim landed on.
    rerender({ a: "m:alice", s: streak({ current: 3, startedOn: "2026-09-01" }) });
    expect(result.current.claimable).toBeNull();
  });

  it("still latches when the response carries no run at all", async () => {
    // An older server sends no startedOn; keying on `undefined` would stop the latch and replay the
    // ceremony.
    const { result, rerender } = await claimed(3, paid(3));
    rerender({ a: "m:alice", s: streak({ current: 3 }) });
    expect(result.current.claimable).toBeNull();
  });

  it("does not carry a refused rung's error onto the next rung the refetch offers", async () => {
    // "Already collected" refetches and may move the button down; the old error would tell them to
    // skip it.
    const { result, rerender } = await claimed(14, { ok: false, reason: "claimed" });
    expect(result.current.claimError).toMatch(/already collected/i);

    // The refetch lands: 14 is banked, so 7 is what is on offer now. The line names the reward
    // it is about, because the button beside it is for another one.
    rerender({ a: "m:alice", s: banked(streak({ current: 14 }), 14) });
    expect(result.current.claimable?.days).toBe(7);
    expect(result.current.claimError).toBe(
      "The day 14 reward was collected. The card is in your vault.",
    );
  });

  it("collects every reward once on a 60-day run, the one that restarts it last", async () => {
    claimFn.mockImplementation(({ data }: { data: { milestone: number } }) =>
      Promise.resolve(paid(data.milestone, RUN)),
    );
    let status = streak({ current: 60 });
    const { result, rerender } = mount("m:alice", status);
    const order: number[] = [];
    while (result.current.claimable && order.length < 9) {
      const { days } = result.current.claimable;
      order.push(days);
      await act(async () => {
        await result.current.claim(days);
      });
      // The label and what the button collects move on together, before the ladder is read again.
      expect(result.current.waiting.map((m) => m.days)).not.toContain(days);
      status = banked(status, days);
      rerender({ a: "m:alice", s: status });
    }
    expect(order).toEqual([30, 14, 7, 3, 60]);
  });

  it("does not carry a refusal onto the same rung of a rebuilt run", async () => {
    // Same number on a rebuilt run is a different rung; keyed on the number, the old refusal came
    // back.
    const { result, rerender } = await claimed(3, { ok: false, reason: "not_earned" });
    expect(result.current.claimError).toMatch(/isn't there yet/i);

    rerender({ a: "m:alice", s: streak({ current: 3, startedOn: "2026-09-20" }) });
    expect(result.current.claimable?.days).toBe(3);
    expect(result.current.claimError).toBeNull();
  });

  // Refusals show on the button, never as a toast an onlooker can read. Each one means this
  // screen offered what the server would not give, so it asks again where the run stands.
  it.each([
    ["claimed", /already collected/i],
    ["account_required", /sign in first/i],
    ["not_earned", /isn't there yet/i],
    ["earlier_waiting", /your other rewards first/i],
    ["unavailable", /nothing to give out/i],
  ])("says %s on the button, and re-reads what it believed", async (reason, message) => {
    const { result, invalidate } = await claimed(3, { ok: false, reason });
    expect(result.current.claimError).toMatch(message);
    expect(result.current.milestoneReveal).toBeNull();
    expect(asked(invalidate)).toEqual(expect.arrayContaining(EVERY_CACHE));
  });

  describe("an answer that got lost on the way back", () => {
    /** Alice, tapping the reward at the end of a `current`-day run with no signal. */
    async function lost(status: StreakStatus, rung: number) {
      claimFn.mockRejectedValue(new Error("offline"));
      const mounted = mount("m:alice", status);
      const invalidate = vi.spyOn(mounted.client, "invalidateQueries");
      // Never answered, which is what asking again looks like with no signal.
      invalidate.mockReturnValue(new Promise<void>(() => undefined));
      await act(async () => {
        await mounted.result.current.claim(rung);
      });
      return { ...mounted, invalidate };
    }

    it("offers the same reward again, and asks where the run stands without waiting for it", async () => {
      const { result, invalidate } = await lost(streak({ current: 14 }), 14);
      expect(result.current.claimError).toMatch(/no signal/i);
      expect(result.current.claimable?.days).toBe(14);
      expect(result.current.claiming).toBe(false);
      expect(asked(invalidate)).toEqual(expect.arrayContaining(EVERY_CACHE));
    });

    it("says it was collected once the run shows it, over the next reward", async () => {
      const status = streak({ current: 14 });
      const { result, rerender } = await lost(status, 14);
      rerender({ a: "m:alice", s: banked(status, 14) });
      expect(result.current.claimable?.days).toBe(7);
      expect(result.current.claimError).toBe(
        "The day 14 reward was collected. The card is in your vault.",
      );
    });

    const only60 = [3, 7, 14, 30].reduce(
      banked,
      streak({ current: 60, lastOpenedOn: previousDay(leagueDay()) }),
    );

    /** What the run reads as after the reward that restarts it, and after any first pack. */
    const fresh = { current: 1, startedOn: leagueDay() };

    it("says it of the one that restarts the run, whose button is gone with the run", async () => {
      const { result, rerender } = await lost(only60, 60);
      rerender({ a: "m:alice", s: streak(fresh) });
      expect(result.current.claimable).toBeNull();
      expect(result.current.claimError).toBe(
        "The day 60 reward was collected. The card is in your vault.",
      );
    });

    it("does not call it collected when the run was over before it was asked for", async () => {
      // Left open past midnight: the screen still offers it, and a pack opened the same day
      // begins a new run just as the reward would have.
      const { result, rerender } = await lost({ ...only60, lastOpenedOn: "2026-09-04" }, 60);
      rerender({ a: "m:alice", s: streak(fresh) });
      expect(result.current.claimError).toBeNull();
    });

    it("still says so when the second tap is refused, because the first one landed", async () => {
      const guest = { ...only60, kind: "guest" as const };
      const { result, rerender } = await lost(guest, 60);
      claimFn.mockResolvedValue({ ok: false, reason: "not_earned" });
      await act(async () => void result.current.claim(60));
      rerender({ a: "m:alice", s: streak({ ...fresh, kind: "guest" }) });
      expect(result.current.claimError).toMatch(/^The day 60 reward was collected/);
    });

    it("does not take a refused claim for a collected one once a guest's cards have moved", async () => {
      // Another phone moved them to an account, the reward still waiting there. This one is
      // told no, and the next pack on it begins a run of its own.
      const { result, rerender } = await claimed(60, { ok: false, reason: "not_earned" }, 60, {
        ...only60,
        kind: "guest",
      });
      rerender({ a: "m:alice", s: streak({ ...fresh, kind: "guest" }) });
      expect(result.current.claimError).toBeNull();
    });

    it("tells a member their other phone collected it", async () => {
      const refused = { ok: false, reason: "not_earned" };
      const { result, rerender } = await claimed(60, refused, 60, only60);
      rerender({ a: "m:alice", s: streak(fresh) });
      expect(result.current.claimError).toMatch(/^The day 60 reward was collected/);
    });

    it("does not call it collected when the run simply ended", async () => {
      const { result, rerender } = await lost(only60, 60);
      rerender({ a: "m:alice", s: streak({ current: 1, startedOn: "2031-01-09" }) });
      expect(result.current.claimError).toBeNull();
    });
  });

  it("wakes the sound in the tap itself, for a reward that comes with a film", () => {
    vi.mocked(cardAudio).mockClear();
    claimFn.mockReset().mockReturnValue(new Promise(() => undefined));
    const { result } = mount("m:alice", streak({ current: 3 }));
    act(() => void result.current.claim(3));
    // Before the server is asked: an iPhone lets no sound begin once the tap is over.
    expect(cardAudio).toHaveBeenCalledBefore(claimFn);
  });

  it("asks again for every cache the claim moved, the history list included", async () => {
    // History is off realtime, so without this the rung reads Claimed while the list omits its
    // card.
    const { invalidate } = await claimed(7, paid(7, RUN));
    expect(asked(invalidate)).toEqual(expect.arrayContaining(EVERY_CACHE));
  });
});

describe("a phone changing hands", () => {
  it("takes the previous person's reveal off the screen", async () => {
    // Real in this league. The next person's milestones are their own, and a
    // reveal left up would be showing them somebody else's card.
    const { result, rerender, status } = await claimed(3, paid(3, RUN));
    expect(result.current.milestoneReveal).not.toBeNull();

    rerender({ a: "m:bob", s: status });
    await waitFor(() => expect(result.current.milestoneReveal).toBeNull());
    // And the latch is re-armed, so Bob's own rung is offered rather than
    // swallowed by Alice's claim.
    expect(result.current.claimable?.days).toBe(3);
  });
});
