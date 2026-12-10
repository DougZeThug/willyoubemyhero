// Cashing a streak milestone.
//
// This moved out of players.pack.tsx because the reward is now claimable from
// home as well, and two copies of it would be two ladders — one of which would
// quietly start paying twice. Everything here was already load-bearing there:
// the two latches, the highest-rung-first rule, and a reveal that belongs to
// whoever was holding the phone when it was claimed.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createQueryWrapper } from "@/test/query";
import { STREAK_MILESTONES } from "@/lib/streaks";
import type { StreakStatus } from "@/lib/streaks.functions";

const claimFn = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: () => claimFn,
}));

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
async function claimed(current: number, answer: object, rung = current) {
  claimFn.mockResolvedValue(answer);
  const status = streak({ current });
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
    // Highest rather than lowest, so a 14-day streak claiming late collects the
    // big one first and the rest follow on the next taps, instead of making
    // somebody work up the ladder.
    ["the HIGHEST rung earned and not yet taken", streak({ current: 14 }), 14],
    [
      "the next rung down when the top one is already claimed",
      banked(streak({ current: 14 }), 14),
      7,
    ],
    ["nothing on a run that has reached no rung", streak({ current: 2 }), null],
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
    // The real shape of the race: the claim lands, the status refetches on focus
    // BEFORE the server's write is reflected in it, and the rung comes back
    // earned-and-unclaimed. `claimedRef` is what stops the button re-arming and
    // the ceremony firing a second time over the top of the first.
    const { result, rerender } = await claimed(3, paid(3, RUN));
    act(() => result.current.dismiss());

    // The refetch: a NEW object, same run, rung still reading unclaimed.
    rerender({ a: "m:alice", s: streak({ current: 3 }) });
    expect(result.current.claimable).toBeNull();
    expect(result.current.milestoneReveal).toBeNull();
  });

  it("offers the rung again once the run has been broken and rebuilt", async () => {
    // A rebuilt run is a NEW run and every rung is earnable on it again — the
    // claim is keyed on the day the run started, which is what keeps the ladder
    // re-earnable. A latch keyed on days alone remembered the old run and
    // suppressed a button the server was correctly offering.
    const { result, rerender } = await claimed(3, paid(3, RUN));
    expect(result.current.claimable).toBeNull();

    rerender({ a: "m:alice", s: streak({ current: 3, startedOn: "2026-09-20" }) });
    await waitFor(() => expect(result.current.claimable?.days).toBe(3));
  });

  it("latches on the run the SERVER filed the claim against", async () => {
    // The run turned over while the request was in the air. The server's answer
    // is the one the claim is actually recorded under, so that is what the latch
    // has to be keyed on — keyed on the render's run it would belong to a run
    // nobody is standing on, and the rung would come straight back.
    const { result, rerender } = await claimed(3, paid(3, "2026-09-01"));
    // Before the status has caught up to the run the claim landed on — the
    // refetch is still in the air, or has failed. The render is still standing on
    // the old run, and the rung it just paid must not be offered again.
    expect(result.current.claimable).toBeNull();
    // The status catches up to the run the claim landed on.
    rerender({ a: "m:alice", s: streak({ current: 3, startedOn: "2026-09-01" }) });
    expect(result.current.claimable).toBeNull();
  });

  it("still latches when the response carries no run at all", async () => {
    // An older server answering. Keyed on `res.startedOn` alone this would key
    // the latch to `undefined`, which matches no run — so the latch would stop
    // latching entirely and the ceremony would replay on the next refetch, which
    // is the one thing it exists to prevent.
    const { result, rerender } = await claimed(3, paid(3));
    rerender({ a: "m:alice", s: streak({ current: 3 }) });
    expect(result.current.claimable).toBeNull();
  });

  it("does not carry a refused rung's error onto the next rung the refetch offers", async () => {
    // "Already collected" refetches the ladder, and on a long streak that moves
    // the button down a rung. The error belonged to the rung that was refused;
    // left standing it sat under "Claim" for a rung nobody had collected, telling
    // somebody to skip a card they had actually earned.
    const { result, rerender } = await claimed(14, { ok: false, reason: "claimed" });
    expect(result.current.claimError).toMatch(/already collected/i);

    // The refetch lands: 14 is banked, so 7 is what is on offer now.
    rerender({ a: "m:alice", s: banked(streak({ current: 14 }), 14) });
    expect(result.current.claimable?.days).toBe(7);
    expect(result.current.claimError).toBeNull();
  });

  it("does not carry a refusal onto the same rung of a rebuilt run", async () => {
    // A broken-and-rebuilt run offers every rung again, and the button showing
    // "3 days" on the new run is a different rung from the one refused on the
    // old run — the same number, a different claim. Keyed on the number alone,
    // the old refusal came back under a Claim button that would now succeed.
    const { result, rerender } = await claimed(3, { ok: false, reason: "not_earned" });
    expect(result.current.claimError).toMatch(/isn't there yet/i);

    rerender({ a: "m:alice", s: streak({ current: 3, startedOn: "2026-09-20" }) });
    expect(result.current.claimable?.days).toBe(3);
    expect(result.current.claimError).toBeNull();
  });

  // Every refusal is said on the button and never as a toast: a toast announces
  // the reward to whoever is glancing at the phone over your shoulder.
  //
  // Whether it re-reads the caches is the other half. `claimed` is somebody else
  // having banked it — another device took it, or the first attempt's response
  // was lost. `unavailable` is overloaded: the server sends it for a paid claim
  // whose card could not be read back, and as the fallback for an answer
  // carrying no reason at all. Neither is a state this screen can trust what it
  // is holding in, and the cost of asking is one refetch. The other two moved
  // nothing, so nothing needs re-reading.
  it.each([
    ["claimed", /already collected/i, true],
    ["account_required", /sign in first/i, false],
    ["not_earned", /isn't there yet/i, false],
    ["unavailable", /nothing to give out/i, true],
  ] satisfies [string, RegExp, boolean][])(
    "says %s on the button, and re-reads the caches only if it means the screen is behind",
    async (reason, message, behind) => {
      const { result, invalidate } = await claimed(3, { ok: false, reason });
      expect(result.current.claimError).toMatch(message);
      expect(result.current.milestoneReveal).toBeNull();
      if (behind) expect(asked(invalidate)).toEqual(expect.arrayContaining(EVERY_CACHE));
      else expect(invalidate).not.toHaveBeenCalled();
    },
  );

  it("says so when the tap never left the phone", async () => {
    claimFn.mockRejectedValue(new Error("offline"));
    const { result } = mount("m:alice", streak({ current: 3 }));
    await act(async () => {
      await result.current.claim(3);
    });
    expect(result.current.claimError).toMatch(/no signal/i);
  });

  it("asks again for every cache the claim moved, the history list included", async () => {
    // The row this wrote is the newest one /you's history selects, and nothing
    // else refreshes it — streak_milestone_claims is deliberately off the
    // realtime publication. Miss it and StreakLadder contradicts itself: the rung
    // reads "Claimed" while the list of what you claimed omits the card it paid.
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
