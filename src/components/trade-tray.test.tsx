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

vi.mock("@/hooks/use-secret-collections", () => ({
  useSetName: () => (id: string | null) =>
    id && { "porch-lights": "Porch Lights", "sunday-club": "Sunday Club" }[id],
}));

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
    expect(lines()).toEqual(["Offer Alice, Roster, Bronze"]);
    expect(screen.getByText("3 copies · Bronze")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^Offer Alice/ }));
    expect(onPick).toHaveBeenCalledWith({
      side: "give",
      kind: "roster",
      eventParticipantId: "Alice",
    });
  });

  it("puts somebody's only copy after every real spare, and says it is the last", () => {
    have({ secrets: [secret("s1", "Only", { lastCopy: true }), secret("s2", "Pickles")] });
    tray();
    expect(lines()).toEqual(["Offer Pickles, Rare", "Offer Only, Rare, your last copy"]);
    expect(screen.getByText("1 copy · Last copy")).toBeInTheDocument();
  });

  it("tells two cards of one name apart, by eye and by ear, and hands over the one pressed", async () => {
    // As a player, and in two sets. The finishes are the same on purpose.
    const kit = (n: number, over: object) =>
      secret(`s${n}`, "Kit Moss", { cardId: `kit-${n}`, ...over });
    have({
      roster: [roster("Kit Moss", "r1"), roster("Kit Moss", "r2")],
      secrets: [
        kit(1, { collection: "porch-lights" }),
        kit(2, { collection: "sunday-club", lastCopy: true }),
        secret("s3", "Pickles", { collection: "sunday-club", tier: "mythic" }),
      ],
    });
    const onPick = tray();
    const shown = screen.getAllByRole("button").map((b) => [b.getAttribute("aria-label"), b.querySelector(".text-meta")?.textContent]); // prettier-ignore
    expect(shown).toEqual(
      expect.arrayContaining([
        ["Offer Kit Moss, Roster, Standard", "Roster · 2 copies"],
        ["Offer Kit Moss, Porch Lights, Rare", "Porch Lights · 1 copy · Rare"],
        ["Offer Kit Moss, Sunday Club, Rare, your last copy", "Sunday Club · 1 copy · Last copy"],
        // Nobody else goes by this one, so its line stays short.
        ["Offer Pickles, Sunday Club, Mythic", "1 copy · Mythic"],
      ]),
    );
    await userEvent.click(screen.getByRole("button", { name: /Sunday Club, Rare/ }));
    expect(onPick).toHaveBeenCalledWith({ side: "give", kind: "secret", secretCardId: "kit-2", name: "Kit Moss" }); // prettier-ignore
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
