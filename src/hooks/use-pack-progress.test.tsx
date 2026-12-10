// Reading today's pack from a screen that is not the pack.
//
// Every case here is a way the vault could end up lying about the pack: saying
// sealed over a half-open one, saying torn on somebody else's, or never leaving
// "loading" at all. The state machine itself is pinned in pack.test.ts; this
// covers the wiring — IndexedDB, the identity, the day tick and the two events.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { resetIndexedDB } from "@/test/idb";
import { leagueDay } from "@/lib/league-day";
import { PACK_STATE_CHANGED } from "@/lib/card-collection";
import { STORAGE_KEYS } from "@/lib/storage-keys";

const DEVICE = "test-device";

/**
 * Every fixture names its roster ids; the slots the server dealt are derived
 * from them here so the rows read the way they always did. A row without
 * `cards` is what the OLD client wrote, and the one test about that builds it
 * by hand.
 */
function withCards(row: Record<string, unknown>) {
  if ("cards" in row) {
    const { cards, ...rest } = row;
    return cards === undefined ? rest : row;
  }
  const ids = (row.ids as string[] | undefined) ?? [];
  return { cards: ids.map((id) => ({ kind: "roster", id })), ...row };
}

async function seed(row: Record<string, unknown>) {
  const { savePackState } = await import("@/lib/card-collection");
  await savePackState(withCards(row) as never);
}

/**
 * Write the pack row WITHOUT announcing it.
 *
 * `savePackState` dispatches PACK_STATE_CHANGED, which is a listener this hook
 * registers — so seeding through it wakes the hook by the same-window path and
 * any test using it to stand in for "another tab wrote this" is testing the
 * wrong listener. Raw IndexedDB is the only way to produce the state the other
 * tab actually leaves behind: a row on disk and nothing said about it.
 */
function seedSilently(row: Record<string, unknown>) {
  return new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("wwbh-cards", 2);
    open.onupgradeneeded = () => {
      const db = open.result;
      for (const name of ["collected", "card-meta", "pack-state"]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("pack-state", "readwrite");
      tx.objectStore("pack-state").put(withCards(row), "today");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
  });
}

/** Today's pack on this device, one card turned of three, unless `over` says otherwise. */
const row = (over: Record<string, unknown> = {}) => ({
  dayKey: leagueDay(),
  ids: ["a", "b", "c"],
  revealed: [0],
  cursor: 1,
  identity: `d:${DEVICE}`,
  ...over,
});

const TURNED = { revealed: [0, 1, 2], cursor: 3 };

async function mountHook() {
  const { usePackProgress } = await import("./use-pack-progress");
  return renderHook(() => usePackProgress());
}

beforeEach(() => {
  vi.resetModules();
  resetIndexedDB();
  // A device rather than a member, so the identity is `d:<id>` and settles from
  // localStorage on the hook's first effect.
  window.localStorage.setItem("wwbh:device-id", DEVICE);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("usePackProgress", () => {
  async function settledOn(state: string) {
    const view = await mountHook();
    await waitFor(() => expect(view.result.current.state).toBe(state));
    return view.result;
  }

  it("says it does not know on the very first frame", async () => {
    // The honest answer before IndexedDB has spoken. SSR has no IndexedDB at
    // all, and the read is a tick behind mount on every client — so a hook that
    // guessed "sealed" here would paint "Open today's pack" over a pack somebody
    // is halfway through, then swap the label under their thumb.
    await seed(row());
    const { result } = await mountHook();
    expect(result.current.state).toBe("loading");
    await waitFor(() => expect(result.current.state).toBe("torn"));
  });

  // prettier-ignore
  it.each([
    ["is sealed on a device that has not opened one today", null, "sealed", 0],
    ["is torn, with a count, while cards are still face-down", row(), "torn", 2],
    ["counts a secret slot like any other card still face-down", row({
      ids: ["a", "b"],
      cards: [{ kind: "roster", id: "a" }, { kind: "secret", id: "s" }, { kind: "roster", id: "b" }],
      revealed: [0, 2],
    }), "torn", 1],
    ["is done once the whole pack is turned", row(TURNED), "done", 0],
    ["calls yesterday's row sealed rather than resuming it", row({ dayKey: "2001-01-01" }), "sealed", 0],
    ["does not resume the pack of whoever held the phone before", row({ identity: "m:somebody-else" }), "sealed", 0],
  ])("%s", async (_, stored, state, left) => {
    if (stored) await seed(stored);
    expect((await settledOn(state)).current.left).toBe(left);
  });

  it("calls a row from before the server dealt packs sealed", async () => {
    // No `cards`: the old client wrote it, and it is not today's pack. The pack
    // screen asks the server, which resumes or deals over it.
    await seedSilently(row({ ...TURNED, cards: undefined }));
    await settledOn("sealed");
  });

  it.each([
    // The vault left open behind the pack screen. IndexedDB fires nothing, so
    // the route's own event is the only thing that carries a tear back here.
    ["the pack is torn behind it", () => new Event(PACK_STATE_CHANGED)],
    // IndexedDB fires no cross-tab event either; the localStorage mirror does.
    ["another tab tears one", () => new StorageEvent("storage", { key: STORAGE_KEYS.packDealt })],
  ])("re-reads when %s", async (_, event) => {
    const result = await settledOn("sealed");
    await seed(row({ revealed: [], cursor: 0 }));
    act(() => {
      window.dispatchEvent(event());
    });
    await waitFor(() => expect(result.current.state).toBe("torn"));
    expect(result.current.left).toBe(3);
  });

  it("re-seals when the day turns under a tab left open overnight", async () => {
    // Polled rather than scheduled, for the reason the pack screen gives: a
    // phone suspends timers, and the timer that mattered was always set for
    // exactly the moment the screen was off.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await seed(row());
    const result = await settledOn("torn");

    // Midnight, as far as the device is concerned.
    vi.setSystemTime(new Date(Date.now() + 36 * 3_600_000));
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    await waitFor(() => expect(result.current.state).toBe("sealed"));
  });

  it("re-reads the row when the tab comes back into view", async () => {
    // The two events above cover a tear and nothing after it: PACK_STATE_CHANGED
    // is same-window, and the localStorage mirror is written once per pack by
    // design. Without this, a vault left open beside the pack shows the count it
    // had when the pack was torn for the rest of the day.
    await seed(row());
    const result = await settledOn("torn");
    expect(result.current.left).toBe(2);

    // The other tab keeps going, and says nothing — seeded straight into
    // IndexedDB, because writing through savePackState would announce it on the
    // very listener this test exists to prove is not the one doing the work.
    await seedSilently(row(TURNED));
    // Still stale, which is the half that makes the assertion below mean
    // something: without this the test passes with the visibility path deleted.
    expect(result.current.left).toBe(2);

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(result.current.state).toBe("done"));
  });

  it("ignores a storage event about something else entirely", async () => {
    const result = await settledOn("sealed");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "wwbh:sfx-muted" }));
    });
    expect(result.current.state).toBe("sealed");
  });
});
