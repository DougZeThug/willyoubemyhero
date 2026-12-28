// Whose pack the display goes by, and from when: the order is the receipt's, and there is no
// receipt until the last card is turned.
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { savePackState, type PackState } from "@/lib/card-collection";
import { resetIndexedDB } from "@/test/idb";
import { useReceiptOrder } from "./use-receipt-order";

const identity = vi.hoisted(() => ({ current: "m:me" as string | null }));
vi.mock("@/lib/device-id", () => ({ usePackIdentity: () => identity.current }));

const PACK: PackState = {
  dayKey: "2026-12-27",
  ids: ["ep-bob"],
  cards: [
    { kind: "secret", id: "gary" },
    { kind: "roster", id: "ep-bob" },
  ],
  revealed: [0, 1],
  identity: "m:me",
};
const order = () => renderHook(() => useReceiptOrder()).result;

describe("useReceiptOrder", () => {
  beforeEach(async () => {
    identity.current = "m:me";
    await resetIndexedDB();
  });

  it("lists the pack as it was dealt, on any day after", async () => {
    await savePackState(PACK);
    const result = order();
    await waitFor(() => expect(result.current).toEqual(["s:gary", "p:ep-bob"]));
  });

  it("says nothing of a pack that is still being turned over, and then all of it", async () => {
    await savePackState({ ...PACK, revealed: [0] });
    const result = order();
    await act(() => new Promise((done) => setTimeout(done, 20)));
    expect(result.current).toBeNull();
    await act(() => savePackState(PACK));
    await waitFor(() => expect(result.current).toHaveLength(2));
  });

  it("leaves the last person's pack out of the next one's display", async () => {
    await savePackState({ ...PACK, identity: "d:phone" });
    const result = order();
    await act(() => new Promise((done) => setTimeout(done, 20)));
    expect(result.current).toBeNull();
  });
});
