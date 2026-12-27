// The arrow on the two doors: back to wherever the door was opened from, and named for it.
import type { MouseEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { HistoryState } from "@tanstack/react-router";
import { throughDoor, useWayOut } from "./way-out";

const NOTHING: HistoryState = {} as HistoryState;
const click = (over: Partial<MouseEvent> = {}) =>
  ({ button: 0, preventDefault: vi.fn(), defaultPrevented: false, ...over }) as unknown as MouseEvent; // prettier-ignore

/** Through a door from `from`, as the router would leave the history. */
function open(from: string, door = "/claim") {
  history.replaceState(null, "", from);
  const state = throughDoor(NOTHING);
  history.replaceState(state, "", door);
  return state;
}
const wayOut = (next?: string) => renderHook(() => useWayOut(next)).result.current;

beforeEach(() => {
  history.go = vi.fn();
});
afterEach(() => {
  delete (history as Partial<History>).go;
  history.replaceState(null, "", "/");
});

describe("the way back out of a door", () => {
  it.each([
    ["/players", "Back to the vault"],
    ["/players/trade", "Back to Trade"],
    ["/players/shop", "Back to the Market"],
    ["/players/pack", "Back to the pack"],
    ["/awards", "Back to the awards"],
    ["/you", "Back to your pass"],
  ])("from %s says %s, and goes there", (from, label) => {
    open(from);
    const out = wayOut("/you");
    expect(out).toMatchObject({ to: from, label });
    const e = click();
    out.onClick(e);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(history.go).toHaveBeenCalledWith(-1);
  });

  it("walks back past the other door too", () => {
    const state = open("/players/trade");
    const next = throughDoor(state);
    expect(next.door).toEqual({ from: "/players/trade", steps: 2 });
    history.replaceState(next, "", "/auth");
    wayOut().onClick(click());
    expect(history.go).toHaveBeenCalledWith(-2);
  });

  it("does not make up a name for a screen it has none for, and still goes back to it", () => {
    open("/players/0b9f6a52-6f0e-4a3c-9d0a-1f2e3d4c5b6a");
    const out = wayOut();
    expect(out.label).toBe("Back");
    out.onClick(click());
    expect(history.go).toHaveBeenCalledWith(-1);
  });

  it.each([
    ["/players/trade", "/players/trade", "Back to Trade"],
    ["/players/shop?tab=sell#offers", "/players/shop", "Back to the Market"],
    [undefined, "/you", "Back to your pass"],
    ["https://elsewhere.test", "/you", "Back to your pass"],
    ["constructor", "/you", "Back to your pass"],
  ])("opened straight, headed for %s, is a link to %s", (next, to, label) => {
    history.replaceState(null, "", "/claim");
    const out = wayOut(next);
    expect(out).toMatchObject({ to, label, replace: true });
    const e = click();
    out.onClick(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(history.go).not.toHaveBeenCalled();
  });

  it("leaves a click meant for a new tab alone", () => {
    open("/players/trade");
    const e = click({ ctrlKey: true });
    wayOut().onClick(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  it("never writes where somebody was into the address", () => {
    open("/players/trade");
    expect(location.search).toBe("");
  });
});
