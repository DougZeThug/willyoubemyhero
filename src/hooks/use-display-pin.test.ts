// In and out of the Showcase, wherever a card is open. The third spot is given up for a fourth card, so the
// toast says so and can put it back exactly as it was.
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDisplayPin } from "./use-display-pin";

const toast = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/card-sfx", () => ({ cue: vi.fn() }));

const pin = (current: string[] | null) => {
  const save = vi.fn();
  const { result } = renderHook(() => useDisplayPin(current, save));
  return { save, ...result.current };
};
type Said = [string, { description?: string; action: { label: string; onClick: () => void } }];
const said = () => toast.mock.lastCall as Said;

beforeEach(() => toast.mockClear());

describe("useDisplayPin", () => {
  it("puts a card up and takes it down, and says which", () => {
    const { save, toggle, isOn } = pin(["a"]);
    expect([isOn("a"), isOn("b")]).toEqual([true, false]);
    act(() => toggle("b", "Bob Blitz"));
    expect(save).toHaveBeenLastCalledWith(["a", "b"]);
    expect(said()[0]).toBe("Bob Blitz is in your Showcase");
    act(() => toggle("a", "Alice Ace"));
    expect(save).toHaveBeenLastCalledWith([]);
    expect(said()[0]).toBe("Alice Ace is out of your Showcase");
  });

  it("changes nothing while nobody knows what is up there", () => {
    const { save, toggle, ready } = pin(null);
    expect(ready).toBe(false);
    act(() => toggle("a", "Alice Ace"));
    expect(save).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("owns up to the card a full display gives up, and can put it back", () => {
    const { save, toggle } = pin(["a", "b", "c"]);
    act(() => toggle("d", "Dave Dnf"));
    expect(save).toHaveBeenLastCalledWith(["a", "b", "d"]);
    expect(said()[1].description).toBe("It took the third spot.");
    act(() => said()[1].action.onClick());
    expect(save).toHaveBeenLastCalledWith(["a", "b", "c"]);
  });
});
