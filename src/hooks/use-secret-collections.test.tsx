// What a set is called while nobody can say. The name is read out the moment it is on the screen,
// so an id in its place is an id read out.
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSetName } from "./use-secret-collections";

type Answer = {
  data?: { collections: { id: string; label: string; accent: null }[] };
  isPending: boolean;
  fetchStatus: "fetching" | "paused" | "idle";
  failureCount: number;
  errorUpdateCount: number;
};
const query = vi.hoisted(() => ({ current: {} as unknown }));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => query.current }));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: (fn: unknown) => fn,
}));

const COMBO = "cornhole-team-combo-cards";
const answer = (over: Partial<Answer>) => {
  query.current = {
    isPending: false,
    fetchStatus: "idle",
    failureCount: 0,
    errorUpdateCount: 0,
    ...over,
  } satisfies Answer;
};
const name = (id: string | null | undefined) => renderHook(() => useSetName()).result.current(id);

beforeEach(() => answer({ isPending: true, fetchStatus: "fetching" }));

describe("the name of a set", () => {
  it("is nothing at all while the list is on its way, and the friendly name once it is here", () => {
    const { result, rerender } = renderHook(() => useSetName());
    expect(result.current(COMBO)).toBeNull();
    answer({ data: { collections: [{ id: COMBO, label: "Cornhole Teams", accent: null }] } });
    rerender();
    expect(result.current(COMBO)).toBe("Cornhole Teams");
  });

  it("does not wait for a set the app shipped with", () => {
    expect(name("pets")).toBe("Pets");
  });

  it.each([
    ["the read failed", { isPending: false }],
    ["there is no signal to ask with", { isPending: true, fetchStatus: "paused" as const }],
    // Pending both, while it tries again. Every card that is opened starts that over.
    ["one try has failed", { isPending: true, fetchStatus: "fetching" as const, failureCount: 1 }],
    [
      "it is being asked again after a failure",
      { isPending: true, fetchStatus: "fetching" as const, errorUpdateCount: 1 },
    ],
    ["the set has been hidden", { data: { collections: [] } }],
  ])("is the id in words when %s, and never the id", (_, over) => {
    answer(over);
    expect(name(COMBO)).toBe("Cornhole Team Combo Cards");
    expect(name("legacyPets")).toBe("Legacy Pets");
  });

  it("is nothing for a card that is in no set", () => {
    answer({ data: { collections: [] } });
    expect(name(null)).toBeNull();
    expect(name(undefined)).toBeNull();
  });
});
