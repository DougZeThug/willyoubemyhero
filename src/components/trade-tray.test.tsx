// What you could offer, beside the offers already there. Pinned: copies of one card are one line,
// a real spare comes before anybody's only one, and a tap hands over the card and not a copy.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TradeTray } from "./trade-tray";
import { rarityStyle } from "@/lib/card-rarity";
import type { TradeSpares } from "@/lib/trades";

const spares = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("@/hooks/use-trades", () => ({ useTradeSpares: () => ({ data: spares.current }) }));

const lookup = (id: string) => ({ name: id, frontUrl: null, rarity: rarityStyle("base") });
const roster = (id: string, copyId: string, edition = "standard") => ({ copyId, eventParticipantId: id, edition }); // prettier-ignore
const secret = (pullId: string, name: string, over: object = {}) => ({
  pullId,
  cardId: `card-${name}`,
  name,
  artUrl: null,
  tier: "rare",
  collection: null,
  lastCopy: false,
  ...over,
});
const have = (data: object) =>
  (spares.current = { roster: [], secrets: [], blocked: [], ...data } as unknown as TradeSpares);

function tray(over: Partial<React.ComponentProps<typeof TradeTray>> = {}) {
  const onPick = vi.fn();
  render(<TradeTray me="p-me" lookup={lookup} outOfSeason={false} onPick={onPick} {...over} />);
  return onPick;
}
const lines = () => screen.queryAllByRole("button").map((b) => b.getAttribute("aria-label"));

describe("TradeTray", () => {
  it("makes one line of three copies, and says how many", async () => {
    // Not "3 spares": one of a player's cards always stays behind. And the finish is the one
    // that would travel, which is the plainest and never the gold.
    have({ roster: [roster("Alice", "a1", "gold"), roster("Alice", "a2", "bronze"), roster("Alice", "a3", "silver")] }); // prettier-ignore
    const onPick = tray();
    expect(lines()).toEqual(["Offer Alice"]);
    expect(screen.getByText("3 copies · Bronze")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Offer Alice" }));
    expect(onPick).toHaveBeenCalledWith({
      side: "give",
      kind: "roster",
      eventParticipantId: "Alice",
    });
  });

  it("puts somebody's only copy after every real spare, and says it is the last", () => {
    have({ secrets: [secret("s1", "Only", { lastCopy: true }), secret("s2", "Pickles")] });
    tray();
    expect(lines()).toEqual(["Offer Pickles", "Offer Only, your last copy"]);
    expect(screen.getByText("1 copy · Last copy")).toBeInTheDocument();
  });

  it("stays a tray and not a second binder", () => {
    have({ roster: Array.from({ length: 9 }, (_, i) => roster(`P${i}`, `c${i}`)) });
    tray();
    expect(lines()).toHaveLength(6);
    expect(screen.getByText(/And 3 more when you make an offer/)).toBeInTheDocument();
  });

  it.each([
    ["there is nothing to spare", {}, {}],
    ["trading is out of season", { roster: [roster("Alice", "a1")] }, { outOfSeason: true }],
  ])("is not there when %s", (_, data, over) => {
    have(data);
    tray(over);
    expect(screen.queryByRole("complementary")).toBeNull();
  });
});
