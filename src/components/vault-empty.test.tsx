import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const enter = vi.hoisted(() => vi.fn(() => ({ play: vi.fn(), leave: vi.fn() })));
vi.mock("@/lib/mascot/actor", () => ({ canDraw: () => true, enter }));

import { VaultEmpty } from "./vault-empty";

const empty = (over: Partial<React.ComponentProps<typeof VaultEmpty>> = {}) => (
  <VaultEmpty
    filter="all"
    query="z"
    counting={false}
    onClearSearch={() => {}}
    onShowAll={() => {}}
    {...over}
  />
);
beforeEach(() => enter.mockClear());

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
