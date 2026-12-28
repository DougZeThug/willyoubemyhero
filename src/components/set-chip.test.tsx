// The set travelling with the card, and the two things it must never turn into:
// a size, or a label on something that has no set.
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SetChip } from "./set-chip";
import { SECRET_RARITY } from "@/lib/secret-cards";
import type { SecretCollection } from "@/lib/secret-cards";

let live: readonly SecretCollection[] | undefined;
let fetching = false;
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: live && { collections: live },
    isPending: !live,
    fetchStatus: fetching ? "fetching" : "idle",
  }),
}));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: (fn: unknown) => fn,
}));

const SETS = [
  { id: "pets", label: "Pets", accent: "mint" },
  { id: "wags", label: "WAGs", accent: null },
];

describe("the set chip", () => {
  beforeEach(() => {
    live = SETS;
    fetching = false;
  });

  it("names the set in the colour the commissioner gave it", () => {
    render(<SetChip collection="pets" />);
    expect(screen.getByText("Pets")).toHaveStyle({ color: "oklch(0.86 0.13 165)" });
  });

  it("falls back to the shared secret green for an untinted set", () => {
    // The shelf header's own fallback, so a card and the panel it sits in agree.
    render(<SetChip collection="wags" />);
    expect(screen.getByText("WAGs")).toHaveStyle({ color: SECRET_RARITY.accent });
  });

  it("uses the shipped labels while the list is still in the air", () => {
    // the live list undefined is "not answered yet", not "there are no sets" — so the
    // four that shipped stand in rather than a card wearing its raw id.
    live = undefined;
    render(<SetChip collection="pets" />);
    expect(screen.getByText("Pets")).toBeInTheDocument();
  });

  it("keeps quiet about a set it can't name yet, and says it when it can", () => {
    live = undefined;
    fetching = true;
    const { container, rerender } = render(<SetChip collection="cornhole-team-combo-cards" />);
    expect(container).toBeEmptyDOMElement();
    live = [{ id: "cornhole-team-combo-cards", label: "Cornhole Teams", accent: null }];
    rerender(<SetChip collection="cornhole-team-combo-cards" />);
    expect(screen.getByText("Cornhole Teams")).toBeInTheDocument();
  });

  it("falls back to the shipped label for a set an admin has hidden", () => {
    // Hidden sets leave the live list while their cards stay; a raw id would look like a bug.
    live = [{ id: "wags", label: "WAGs", accent: null }];
    render(<SetChip collection="pets" />);
    expect(screen.getByText("Pets")).toBeInTheDocument();
  });

  it("says the whole name as a line, where a pill would cut it", () => {
    render(<SetChip line collection="pets" />);
    expect(screen.getByText(/pets/i).className).not.toMatch(/truncate|nowrap/);
  });

  it("keeps a retired set legible rather than dropping it", () => {
    // An id nobody has a label for still has rows pointing at it, and a card that
    // silently loses its set reads as a bug.
    render(<SetChip collection="badgers" />);
    expect(screen.getByText("Badgers")).toBeInTheDocument();
  });

  it("says nothing at all about an unfiled card", () => {
    // "Secrets" is the heading over a pile, not the name of a set, and a chip
    // saying so would dress a shelf label up as something the card belongs to.
    const { container } = render(<SetChip collection={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("never carries a number", () => {
    // The rule the whole feature is built on. A set name is public; a set size
    // is the one fact withheld everywhere but a completion trophy.
    const { container } = render(<SetChip collection="pets" />);
    expect(container.textContent ?? "").not.toMatch(/\d/);
  });
});
