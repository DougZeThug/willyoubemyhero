// Reconciling a member's collection. The local store is distrusted (collect-on-sight inflated it),
// so this pins when it may show and what happens to a card the server has not heard of.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createQueryWrapper } from "@/test/query";
import type { CollectedCard } from "@/lib/card-collection";
import type { Edition } from "@/lib/card-edition";

const getMyCardStats = vi.fn();
const loadCollection = vi.fn();
const forgetCards = vi.fn();
const loadUnrecorded = vi.fn();
const useMemberSession = vi.fn();

vi.mock("@/lib/card-pulls.functions", () => ({
  getMyCardStats: (...args: unknown[]) => getMyCardStats(...args),
}));
vi.mock("@/lib/card-collection", () => ({
  loadCollection: () => loadCollection(),
  forgetCards: (...args: unknown[]) => forgetCards(...args),
  loadUnrecorded: () => loadUnrecorded(),
  PACK_STATE_CHANGED: "wwbh:pack-state-changed",
}));
vi.mock("@/lib/member-token", () => ({
  useMemberSession: () => useMemberSession(),
}));
vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});

const EVENT = "00000000-0000-4000-8000-0000000000ff";
const ME = { participantId: "p-me", expiresAt: Date.now() + 1000, token: "t", name: "Me" };
const ROSTER = Array.from({ length: 18 }, (_, i) => `ep-${i}`);

/** A device that browsed the whole vault before collect-on-sight was removed. */
const inflatedLocal = (): Record<string, CollectedCard> =>
  Object.fromEntries(
    ROSTER.map((id) => [id, { eventParticipantId: id, pulledAt: 1, count: 1, tier: "base" }]),
  );

const serverHas = (ids: string[], pullCount = 1) => ({
  packsOpened: 1,
  firstPackOn: "2026-07-31",
  lastPackOn: "2026-07-31",
  cards: ids.map((id) => ({
    eventParticipantId: id,
    pullCount,
    firstPulledAt: "2026-07-31T18:16:03.777Z",
  })),
});

async function mount(eventId: string | null = EVENT, noEventComing = false) {
  const { useMyCollection } = await import("./use-my-collection");
  const { wrapper, client } = createQueryWrapper();
  return {
    ...renderHook(() => useMyCollection(eventId, ROSTER, noEventComing), { wrapper }),
    client,
  };
}

/** Mounted, with the server's first answer reconciled. */
async function settled(eventId: string | null = EVENT, noEventComing = false) {
  const mounted = await mount(eventId, noEventComing);
  await waitFor(() => expect(mounted.result.current.ready).toBe(true));
  return mounted;
}

/** Every id handed to the irreversible local delete so far. */
const deletedIds = () => forgetCards.mock.calls.flatMap((call) => call[0] as string[]);

/** Mounted against a server that lists exactly these cards, then waited until the prune ran. */
async function pruned(listed = ["ep-0"]) {
  getMyCardStats.mockResolvedValue(serverHas(listed));
  const mounted = await settled();
  await waitFor(() => expect(forgetCards).toHaveBeenCalled());
  return mounted;
}

beforeEach(() => {
  vi.resetModules();
  getMyCardStats.mockReset();
  forgetCards.mockReset().mockResolvedValue(undefined);
  loadCollection.mockReset().mockResolvedValue(inflatedLocal());
  // No unrecorded row is the ordinary case: every pack this device ever tore
  // reached the server.
  loadUnrecorded.mockReset().mockResolvedValue(null);
  useMemberSession.mockReset().mockReturnValue(ME);
});

describe("useMyCollection, for a member", () => {
  it("shows nothing at all until the server has answered", async () => {
    // The local store here would flash old ticks while the query runs; the collection gates itself.
    let resolve!: (v: unknown) => void;
    getMyCardStats.mockReturnValue(new Promise((r) => (resolve = r)));

    const { result } = await mount();
    await waitFor(() => expect(getMyCardStats).toHaveBeenCalled());
    expect(result.current.ready).toBe(false);
    expect(result.current.collection).toEqual({});
    expect(result.current.collectedCount).toBe(0);

    await act(async () => resolve(serverHas(["ep-0", "ep-1", "ep-2"])));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(Object.keys(result.current.collection).sort()).toEqual(["ep-0", "ep-1", "ep-2"]);
  });

  it("takes eighteen browsed cards down to the three that were pulled", async () => {
    getMyCardStats.mockResolvedValue(serverHas(["ep-0", "ep-1", "ep-2"]));
    const { result } = await settled();
    expect(result.current.statsKnown).toBe(true);
    expect(result.current.collectedCount).toBe(3);
    await waitFor(() => expect(forgetCards).toHaveBeenCalled());
    expect(forgetCards.mock.calls[0][0]).toHaveLength(15);
  });

  it("keeps the local collection, and deletes none of it, when the query fails", async () => {
    // A token that just expired or a dropped connection is not evidence that
    // somebody's cards are not theirs.
    getMyCardStats.mockRejectedValue(new Error("Claim your player first"));
    const { result } = await settled();
    expect(Object.keys(result.current.collection)).toHaveLength(18);
    expect(forgetCards).not.toHaveBeenCalled();
    // Ready, yet the pack count of 0 is unknown rather than zero.
    expect(result.current.statsKnown).toBe(false);
  });

  it("does not put a number on a member's cards while the server has not counted them", async () => {
    getMyCardStats.mockRejectedValueOnce(new Error("offline"));
    const { result } = await settled();
    // The eighteen are whatever this handset was carrying.
    expect(result.current.countKnown).toBe(false);

    getMyCardStats.mockResolvedValue(serverHas(["ep-0", "ep-1"]));
    act(() => result.current.recount());
    await waitFor(() => expect(result.current.countKnown).toBe(true));
    expect(result.current.collectedCount).toBe(2);
  });

  it("keeps the last count through a refresh that fails", async () => {
    getMyCardStats.mockResolvedValueOnce(serverHas(["ep-0", "ep-1"]));
    const { result } = await settled();
    getMyCardStats.mockRejectedValue(new Error("offline"));
    await act(async () => result.current.recount());
    await waitFor(() => expect(getMyCardStats).toHaveBeenCalledTimes(3));
    expect(result.current.countKnown).toBe(true);
    expect(result.current.collectedCount).toBe(2);
  });
});

describe("useMyCollection, revealing a card", () => {
  it("keeps a revealed card visible while the server still knows nothing about it", async () => {
    getMyCardStats.mockResolvedValue(serverHas(["ep-0"]));
    const { result } = await settled();

    act(() => result.current.markCollected("ep-5", "champion", "standard", 1));
    expect(result.current.collection["ep-5"]).toMatchObject({ count: 1, tier: "champion" });

    // Nothing deleted after the reveal; ep-5's stale row was a collect-on-sight artefact pruned
    // before it.
    const deletedAfter = forgetCards.mock.calls.length;
    act(() => result.current.markCollected("ep-6", "base", "standard", 1));
    expect(forgetCards.mock.calls.length).toBe(deletedAfter);
  });

  it("does not count a revealed card twice once the server confirms it", async () => {
    // The floor is "at least one pull", not "one more pull" — so when the server
    // comes back also saying one, the answer is one.
    getMyCardStats.mockResolvedValue(serverHas(["ep-0"]));
    const { result, client } = await settled();

    act(() => result.current.markCollected("ep-5", "base", "standard", 1));
    expect(result.current.collection["ep-5"]?.count).toBe(1);

    // The tear told the server about this card before it was turned over, so the
    // next answer contains it. A delta would have added itself on top.
    getMyCardStats.mockResolvedValue(serverHas(["ep-0", "ep-5"]));
    await act(async () => {
      await client.invalidateQueries();
    });
    await waitFor(() => expect(result.current.collection["ep-5"]?.count).toBe(1));
  });

  type Mark = [id: string, edition: Edition, floor: number];
  // prettier-ignore
  it.each([
    // Three because the pack was dealt against a collection holding two, not
    // because the caller asked for "one more than whatever you have now".
    ["raises the floor above a card already owned rather than restarting at one", 2, [["ep-0", "standard", 3]], "ep-0", 3, "standard"],
    // The tear may already be counted by the time of the tap, so the floor comes from the dealt
    // snapshot (two), not the current number, which read four.
    ["does not add a pull the server has already counted", 3, [["ep-0", "standard", 3]], "ep-0", 3, "standard"],
    ["holds a floor once, however many times the same card is marked", 1, [["ep-5", "standard", 1], ["ep-5", "standard", 1]], "ep-5", 1, "standard"],
    ["shows the finish a card was revealed in", 1, [["ep-5", "platinum", 1]], "ep-5", 1, "platinum"],
    // Unlike `tier` beside it, which keeps the first. Two reveals of one card in
    // a session should leave the better copy showing.
    ["keeps the better finish when one card is marked twice", 1, [["ep-5", "bronze", 1], ["ep-5", "gold", 1], ["ep-5", "standard", 1]], "ep-5", 1, "gold"],
  ] satisfies [string, number, Mark[], string, number, Edition][])("%s", async (_, serverCount, marks, id, count, edition) => {
    getMyCardStats.mockResolvedValue(serverHas(["ep-0"], serverCount));
    const { result } = await settled();
    for (const [card, finish, floor] of marks) {
      act(() => result.current.markCollected(card, "base", finish, floor));
    }
    expect(result.current.collection[id]).toMatchObject({ count, edition });
  });

  it("does not let a reveal downgrade what the server already vouches for", async () => {
    getMyCardStats.mockResolvedValue({
      ...serverHas(["ep-0"]),
      cards: [
        {
          eventParticipantId: "ep-0",
          pullCount: 1,
          edition: "platinum",
          firstPulledAt: "2026-07-31T18:16:03.777Z",
        },
      ],
    });
    const { result } = await settled();

    act(() => result.current.markCollected("ep-0", "base", "standard", 2));
    expect(result.current.collection["ep-0"]?.edition).toBe("platinum");
  });
});

describe("useMyCollection, holding a pull the server has not been told about", () => {
  // `recordCardPulls` is fire-and-forget, so a dead spot at tear time used to get cards deleted on
  // the next answer; the in-memory floor only covered that session.
  const unrecorded = (ids: string[]) => ({ dayKey: "2026-07-31", identity: "m:p-me", ids });

  it("keeps them through a server answer that does not list them", async () => {
    loadUnrecorded.mockResolvedValue(unrecorded(["ep-5", "ep-6", "ep-7"]));
    getMyCardStats.mockResolvedValue(serverHas(["ep-0"]));

    const { result } = await settled();
    await waitFor(() => expect(result.current.collection["ep-5"]).toBeDefined());
    expect(Object.keys(result.current.collection).sort()).toEqual(["ep-0", "ep-5", "ep-6", "ep-7"]);
  });

  it("never hands them to forgetCards, whatever else is pruned", async () => {
    loadUnrecorded.mockResolvedValue(unrecorded(["ep-5"]));
    await pruned(["ep-0"]);
    // Sixteen of the eighteen browsed rows still go: the server's own ep-0, and
    // the protected ep-5, are the two that stay.
    expect(deletedIds()).not.toContain("ep-5");
    expect(deletedIds()).toHaveLength(16);
  });

  it("waits for the row before reconciling, however fast the server is", async () => {
    // Two IndexedDB reads back this; settling on the first merges with no protection and deletes
    // the cards it saves. A warm cache makes this ordinary.
    let land!: (v: unknown) => void;
    loadUnrecorded.mockReturnValue(new Promise((r) => (land = r)));
    getMyCardStats.mockResolvedValue(serverHas(["ep-0"]));

    const { result } = await mount();
    await waitFor(() => expect(getMyCardStats).toHaveBeenCalled());
    expect(result.current.ready).toBe(false);
    expect(forgetCards).not.toHaveBeenCalled();

    await act(async () => land(unrecorded(["ep-5"])));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(deletedIds()).not.toContain("ep-5");
  });

  it("does not hold the previous member's cards back for the next one", async () => {
    // A handset can change hands; showing the last person's unreported cards would unlock cards
    // nobody pulled.
    loadUnrecorded.mockResolvedValue({
      dayKey: "2026-07-31",
      identity: "m:p-someone-else",
      ids: ["ep-5"],
    });
    getMyCardStats.mockResolvedValue(serverHas(["ep-0"]));

    const { result } = await settled();
    expect(result.current.collection["ep-5"]).toBeUndefined();
    await waitFor(() => expect(deletedIds()).toContain("ep-5"));
  });

  it("does not adopt a row it cannot attribute", async () => {
    // No path writes an identity-less row; if one appears, unattributable is not universal.
    loadUnrecorded.mockResolvedValue({ dayKey: "2026-07-31", ids: ["ep-5"] });
    getMyCardStats.mockResolvedValue(serverHas(["ep-0"]));

    const { result } = await settled();
    expect(result.current.collection["ep-5"]).toBeUndefined();
  });

  it("takes the server's row for one the server does list", async () => {
    // The record landed after all, or another phone pulled it. Protection buys a
    // card the benefit of the doubt, never a better number than the league's.
    loadUnrecorded.mockResolvedValue(unrecorded(["ep-5"]));
    getMyCardStats.mockResolvedValue(serverHas(["ep-5"], 4));

    const { result } = await settled();
    await waitFor(() => expect(result.current.collection["ep-5"]?.count).toBe(4));
  });

  it("disowns them once the record lands and the row is cleared", async () => {
    // Re-read on `clearUnrecorded`'s event, or another tab keeps protecting adjudicated ids.
    loadUnrecorded.mockResolvedValue(unrecorded(["ep-5"]));
    getMyCardStats.mockResolvedValue(serverHas(["ep-0"]));

    const { result } = await mount();
    await waitFor(() => expect(result.current.collection["ep-5"]).toBeDefined());

    loadUnrecorded.mockResolvedValue(null);
    await act(async () => {
      window.dispatchEvent(new Event("wwbh:pack-state-changed"));
    });

    await waitFor(() => expect(result.current.collection["ep-5"]).toBeUndefined());
    expect(deletedIds()).toContain("ep-5");
  });
});

describe("useMyCollection, with the row written from another tab", () => {
  // A claim in tab A, then tab B hears the token via `storage` and asks mid-adoption: nothing
  // listed, and A's event never reaches B.
  const unrecorded = (ids: string[]) => ({ dayKey: "2026-07-31", identity: "m:p-me", ids });

  function otherTabWrote(key: string | null = "wwbh:pack-unrecorded") {
    window.dispatchEvent(new StorageEvent("storage", { key }));
  }

  it("re-reads the row when another tab says it changed", async () => {
    // A real claim's order: mount, the other tab writes the row, then the server answers empty.
    let resolve!: (v: unknown) => void;
    getMyCardStats.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = await mount();
    await waitFor(() => expect(getMyCardStats).toHaveBeenCalled());

    loadUnrecorded.mockResolvedValue(unrecorded(["ep-5"]));
    const reads = loadUnrecorded.mock.calls.length;
    act(() => otherTabWrote());
    await waitFor(() => expect(loadUnrecorded.mock.calls.length).toBeGreaterThan(reads));

    await act(async () => resolve(serverHas(["ep-0"])));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await waitFor(() => expect(forgetCards).toHaveBeenCalled());
    // Held by the row it heard about, shown, and never handed to the delete.
    expect(result.current.collection["ep-5"]).toBeDefined();
    expect(deletedIds()).not.toContain("ep-5");
  });

  it("ignores another tab's write to some other key", async () => {
    getMyCardStats.mockResolvedValue(serverHas(["ep-0"]));
    await settled();
    const reads = loadUnrecorded.mock.calls.length;

    act(() => otherTabWrote("wwbh:something-else"));
    expect(loadUnrecorded.mock.calls.length).toBe(reads);
  });

  it("checks the row again at the moment of the delete, not just at mount", async () => {
    // The row landed between the mount read and the flush; a delete is irreversible, so it asks
    // again.
    loadUnrecorded.mockResolvedValueOnce(null).mockResolvedValue(unrecorded(["ep-5"]));
    await pruned(["ep-0"]);

    expect(deletedIds()).not.toContain("ep-5");
    expect(deletedIds()).toHaveLength(16);
  });
});

describe("useMyCollection, deleting only on a fresh server answer", () => {
  // The cached stats are a snapshot too, older than another tab's finished claim.
  it("does not delete a card the server lists when asked again", async () => {
    getMyCardStats
      .mockResolvedValueOnce(serverHas(["ep-0"]))
      .mockResolvedValue(serverHas(["ep-0", "ep-5"]));

    await settled();
    await waitFor(() => expect(forgetCards).toHaveBeenCalled());

    expect(deletedIds()).not.toContain("ep-5");
    // Everything the fresh answer still does not list does go.
    expect(deletedIds()).toHaveLength(16);
  });

  it("deletes nothing when the fresh answer cannot be had", async () => {
    // No answer is not "you own nothing".
    getMyCardStats
      .mockResolvedValueOnce(serverHas(["ep-0"]))
      .mockRejectedValue(new Error("offline"));

    await settled();
    await waitFor(() => expect(getMyCardStats.mock.calls.length).toBeGreaterThan(1));
    // Let the rejected re-ask settle before saying nothing was deleted.
    await act(async () => {
      await Promise.resolve();
    });
    expect(forgetCards).not.toHaveBeenCalled();
  });
});

describe("useMyCollection, when an adoption hold is released in another tab", () => {
  // Adoption holds the whole collection out of the prune; this tab learns of the release via
  // `storage`.
  const HOLD = { dayKey: "2026-07-28", identity: `m:${ME.participantId}`, ids: ROSTER };
  const releasedElsewhere = () =>
    act(async () => {
      loadUnrecorded.mockResolvedValue(null);
      window.dispatchEvent(new StorageEvent("storage", { key: "wwbh:pack-unrecorded" }));
    });

  it("drops a card traded away since, once the other tab lets go", async () => {
    loadUnrecorded.mockResolvedValue(HOLD);
    // ep-5 was traded away after the hold was filed; the server no longer lists it.
    getMyCardStats.mockResolvedValue(serverHas(["ep-0"]));

    const { result } = await settled();
    // Held: the whole snapshot is passed through and nothing is deleted.
    expect(Object.keys(result.current.collection)).toHaveLength(18);
    expect(forgetCards).not.toHaveBeenCalled();

    await releasedElsewhere();
    await waitFor(() => expect(forgetCards).toHaveBeenCalled());
    expect(deletedIds()).toContain("ep-5");
    expect(deletedIds()).not.toContain("ep-0");
    await waitFor(() => expect(Object.keys(result.current.collection)).toEqual(["ep-0"]));
  });

  it("still deletes nothing the server lists when asked again after the release", async () => {
    // Why waking this tab is safe: its cached answer may predate the adoption, and
    // the delete is only taken on a fresh one.
    loadUnrecorded.mockResolvedValue(HOLD);
    getMyCardStats
      .mockResolvedValueOnce(serverHas(["ep-0"]))
      .mockResolvedValue(serverHas(["ep-0", "ep-5"]));

    await settled();
    await releasedElsewhere();
    await waitFor(() => expect(forgetCards).toHaveBeenCalled());

    expect(deletedIds()).not.toContain("ep-5");
    expect(deletedIds()).not.toContain("ep-0");
  });
});

describe("useMyCollection, when a stats request is already in flight at the delete", () => {
  it("asks again instead of trusting a request that left before the adoption", async () => {
    // fetchQuery joins a request already in the air, so a refetch that left before
    // another tab committed an adoption would hand its empty answer to the delete.
    const hold = { dayKey: "2026-07-28", identity: `m:${ME.participantId}`, ids: ROSTER };
    loadUnrecorded.mockResolvedValue(hold);
    let resolveOld!: (v: unknown) => void;
    getMyCardStats
      .mockResolvedValueOnce(serverHas(["ep-0"]))
      .mockReturnValueOnce(new Promise((r) => (resolveOld = r)))
      .mockResolvedValue(serverHas(["ep-0", "ep-5"]));

    const { client } = await settled();

    // The pre-adoption request, in the air.
    void client.refetchQueries({ queryKey: ["my-card-stats"] });
    await waitFor(() => expect(getMyCardStats).toHaveBeenCalledTimes(2));

    // The hold is released while it is still there.
    await act(async () => {
      loadUnrecorded.mockResolvedValue(null);
      window.dispatchEvent(new StorageEvent("storage", { key: "wwbh:pack-unrecorded" }));
    });
    await waitFor(() => expect(getMyCardStats.mock.calls.length).toBeGreaterThan(2));
    await act(async () => resolveOld(serverHas(["ep-0"])));
    await waitFor(() => expect(forgetCards).toHaveBeenCalled());

    expect(deletedIds()).not.toContain("ep-5");
  });
});

describe("useMyCollection, when no event id is coming", () => {
  // No event (read failed, or no combine) means no stats query, so `settled` stayed false and the
  // vault locked face-down silently.
  it("settles a member on the local collection, and prunes none of it", async () => {
    const { result } = await settled(null, true);
    expect(Object.keys(result.current.collection)).toHaveLength(18);
    expect(getMyCardStats).not.toHaveBeenCalled();
    expect(forgetCards).not.toHaveBeenCalled();
    // The query is disabled, so the 0 packs it would have counted is unknown.
    expect(result.current.statsKnown).toBe(false);
    // There is nobody to ask, so what is on the phone is the answer.
    expect(result.current.countKnown).toBe(true);
  });

  it("hangs, as before, while the read is merely slow", async () => {
    // The flag's point: in flight is not failed, and flashing the local store is the original bug.
    const { result } = await mount(null, false);
    await waitFor(() => expect(result.current.collection).toEqual({}));
    expect(result.current.ready).toBe(false);
  });

  it("changes nothing for a guest, who was never blocked", async () => {
    useMemberSession.mockReturnValue(null);
    const { result } = await settled(null, true);
    expect(result.current.isMember).toBe(false);
    expect(result.current.countKnown).toBe(true);
    expect(Object.keys(result.current.collection)).toHaveLength(18);
    expect(forgetCards).not.toHaveBeenCalled();
  });
});
