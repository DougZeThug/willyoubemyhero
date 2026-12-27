import { act, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const enter = vi.hoisted(() => vi.fn(() => ({ play: vi.fn(), leave: vi.fn() })));
vi.mock("@/lib/mascot/actor", () => ({ canDraw: () => true, enter }));

import { VaultEmpty } from "./vault-empty";

const empty = (over: Partial<React.ComponentProps<typeof VaultEmpty>> = {}) => (
  <VaultEmpty
    filter="all"
    query="z"
    searchId="one"
    counting={false}
    onClearSearch={() => {}}
    onShowAll={() => {}}
    {...over}
  />
);
beforeEach(() => enter.mockClear());

it("leaves him to his paper when a search that found something comes to nothing again", async () => {
  vi.useFakeTimers();
  const look = async (searchId: string) => {
    const calls = enter.mock.calls.length;
    const { unmount } = render(empty({ searchId }));
    const cues = (enter.mock.calls as unknown[][])[calls]?.[3] as
      { onReady: () => void } | undefined;
    act(() => cues?.onReady());
    await act(() => vi.advanceTimersByTimeAsync(1000));
    unmount();
  };
  await look("a search");
  await look("a search");
  expect(enter).toHaveBeenCalledOnce();
  await look("the next one");
  expect(enter).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
});

it("has somebody look up from his newspaper once, and not again for every letter typed", () => {
  const { rerender } = render(empty());
  for (const query of ["zz", "zzz", "zzzz"]) rerender(empty({ query }));
  expect(enter).toHaveBeenCalledOnce();
});

it("has nobody there while the cards are still being counted", () => {
  render(empty({ counting: true }));
  expect(screen.getByRole("status")).toHaveTextContent("Still counting your cards");
  expect(enter).not.toHaveBeenCalled();
});
