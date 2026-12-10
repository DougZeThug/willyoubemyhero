// Reading today's pack from another screen: never sealed over half-open, torn over someone else's,
// or stuck loading. The state machine is in pack.test.ts; this is the wiring.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { resetIndexedDB } from "@/test/idb";
import { leagueDay } from "@/lib/league-day";
import { PACK_STATE_CHANGED } from "@/lib/card-collection";
import { STORAGE_KEYS } from "@/lib/storage-keys";

const DEVICE = "test-device";

/** Derives the dealt slots from each fixture's roster ids. A row without `cards` is the old
 * client's. */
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

/** Write the pack row without announcing it: `savePackState`'s event would wake the hook by the
 * same-window path, not the cross-tab one under test. */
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
    // Unknown until IndexedDB answers (SSR has none), or the label swaps under a thumb.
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
    // Polled, since a phone suspends timers exactly when the screen is off.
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
    // Those events cover the tear only; without this an open vault shows the tear-time count all
    // day.
    await seed(row());
    const result = await settledOn("torn");
    expect(result.current.left).toBe(2);

    // Seeded silently, so the poll, not the listener, must find it.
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
