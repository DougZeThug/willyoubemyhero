// The deal on the felt. Pinned: which side is which, what will be in the vault afterwards, and
// that art you have never pulled is not shown to you by somebody offering it.
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TradeTable } from "./trade-table";
import { rarityStyle } from "@/lib/card-rarity";
import { createQueryWrapper } from "@/test/query";
import type { TradeItemView } from "@/lib/trades";

const NAMES: Record<string, string> = { "ep-alice": "Alice Ace", "ep-bob": "Bob Blitz" };
const lookup = (id: string) => ({
  name: NAMES[id] ?? "—",
  frontUrl: `/${id}.webp`,
  rarity: rarityStyle("base"),
});
const player = (id: string, copy: string): TradeItemView => ({
  kind: "roster",
  copyId: copy,
  eventParticipantId: id,
  edition: "standard",
});
const secret = (over: Partial<Extract<TradeItemView, { kind: "secret" }>> = {}): TradeItemView => ({
  kind: "secret",
  pullId: "pull-1",
  name: "Pickles",
  artUrl: "/pickles.webp",
  tier: "rare",
  collection: "pets",
  lastCopy: false,
  ...over,
});

function table(over: Partial<React.ComponentProps<typeof TradeTable>>) {
  render(<TradeTable give={[]} get={[]} lookup={lookup} backUrl="/back.webp" {...over} />, {
    wrapper: createQueryWrapper().wrapper,
  });
  const side = (name: string) => within(screen.getByRole("region", { name }));
  return { give: side("You give"), get: side("You get") };
}

describe("TradeTable", () => {
  it("says under each card how many there are now and how many there will be", () => {
    const held: Record<string, number> = { "ep-alice": 3, "ep-bob": 0 };
    const { give, get } = table({
      give: [player("ep-alice", "a1")],
      get: [player("ep-bob", "b1")],
      heldOf: (item) => (item.kind === "roster" ? (held[item.eventParticipantId] ?? null) : null),
    });
    expect(give.getByText("3 → 2 held")).toBeInTheDocument();
    expect(get.getByText("0 → 1 held")).toBeInTheDocument();
  });

  it("counts two copies of one card as two, on either side", () => {
    const { give, get } = table({
      give: [player("ep-alice", "a1"), player("ep-alice", "a2")],
      get: [player("ep-alice", "a3"), player("ep-bob", "b1")],
      heldOf: () => 3,
    });
    // Three, less two, and one of the same card coming back.
    expect(give.getAllByText("3 → 2 held")).toHaveLength(2);
    expect(get.getByText("3 → 2 held")).toBeInTheDocument();
    expect(get.getByText("3 → 4 held")).toBeInTheDocument();
  });

  it("says nothing where nobody can say", () => {
    const { give } = table({ give: [secret()], heldOf: () => null });
    expect(give.queryByText(/held/)).toBeNull();
  });

  it("keeps art you have never pulled face down, and shows your own", () => {
    const unseen = secret({ viewerOwns: false });
    const { give, get } = table({ give: [unseen], get: [unseen] });
    const art = (side: typeof give) =>
      side.queryAllByRole("img", { hidden: true }).map((img) => img.getAttribute("src"));
    expect(art(get).join()).not.toContain("pickles");
    expect(art(give).join()).toContain("pickles");
  });

  it("still draws a side whose only card is gone", () => {
    const { get } = table({ give: [player("ep-alice", "a1")] });
    expect(get.getByText("Nothing left on this side.")).toBeInTheDocument();
  });
});
