// What arrived since you last looked (§12): said so that somebody knows what changed, never more
// than is known, and the vault told it was acted on. Copies are counted client-side, enforced in
// acquisitions.functions.test.ts.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NewSinceStrip, type NewLook, type NewSinceItem } from "./new-since-strip";
import { rarityStyle } from "@/lib/card-rarity";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
    ...rest
  }: {
    children: React.ReactNode;
    to: string;
    params?: { id: string };
  }) => (
    <a href={params ? to.replace("$id", params.id) : to} {...rest}>
      {children}
    </a>
  ),
}));

const look = (label: string): NewLook => ({
  label,
  accent: "oklch(0.8 0.1 90)",
  rarity: rarityStyle("base"),
});

const alice: NewSinceItem = {
  kind: "roster",
  id: "ep-alice",
  name: "Alice Ace",
  url: null,
  copies: 1,
  known: "all",
  looks: [look("Gold")],
};

const gary: NewSinceItem = {
  kind: "secret",
  id: "secret-gary",
  name: "Gary The Grill",
  url: null,
  copies: 2,
  known: "all",
  looks: [look("Rare"), look("Mythic")],
};

function strip(items: NewSinceItem[], over: Partial<Parameters<typeof NewSinceStrip>[0]> = {}) {
  const onOpen = vi.fn();
  const onDismiss = vi.fn();
  render(<NewSinceStrip items={items} onOpen={onOpen} onDismiss={onDismiss} {...over} />);
  return { onOpen, onDismiss };
}

describe("NewSinceStrip", () => {
  it("says nothing at all when nothing arrived", () => {
    // No heading over nothing: silence is better, and the screen is already too tall (§3, §17).
    strip([]);
    expect(screen.queryByTestId("new-since-strip")).toBeNull();
    expect(screen.queryByText(/new since your last visit/i)).toBeNull();
  });

  it("names both levels of a card there are two of, and offers to show both", () => {
    // One picture with "×2" on it and the better level under it read as two Mythics.
    strip([gary]);
    const row = screen.getByRole("button", {
      name: "2 copies Gary The Grill You now have Rare and Mythic View both",
    });
    expect(row.querySelectorAll(".nf-news-prints > span")).toHaveLength(2);
  });

  it.each<[string, Partial<NewSinceItem>, string]>([
    ["a first copy", { copies: 1, looks: [look("Epic")] }, "New Gary The Grill Epic View card"],
    ["two alike", { looks: [look("Rare")] }, "2 copies Gary The Grill Both Rare View card"],
    [
      "three alike",
      { copies: 3, looks: [look("Rare")] },
      "3 copies Gary The Grill All Rare View card",
    ],
    [
      "three levels",
      { copies: 4, looks: [look("Common"), look("Rare"), look("Mythic")] },
      "4 copies Gary The Grill You now have Common, Rare and Mythic View them",
    ],
    [
      "copies nobody named the level of",
      { known: "best", looks: [look("Mythic")] },
      "2 copies Gary The Grill Your best is Mythic View card",
    ],
  ])("says no more than is known: %s", (_, over, name) => {
    strip([{ ...gary, ...over }]);
    expect(screen.getByRole("button", { name })).toBeVisible();
  });

  it("names the finish that came for a player, and not one for the copies from before", () => {
    strip([
      { ...alice, copies: 3, known: "new" },
      { ...alice, id: "ep-bob", name: "Bob", copies: 3, known: "new", looks: gary.looks },
    ]);
    expect(
      screen.getByRole("link", { name: "3 copies Alice Ace New one: Gold View card" }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "3 copies Bob The new ones are Rare and Mythic View card" }),
    ).toBeVisible();
  });

  it("sends a roster card to its own page and a secret to the sheet", () => {
    // A secret is a button and not a link on purpose: it has no URL, which is the
    // one thing about it that must not change. See card-viewer.tsx.
    strip([alice, gary]);
    expect(screen.getByRole("link", { name: /Alice Ace/ })).toHaveAttribute(
      "href",
      "/players/ep-alice",
    );
    expect(screen.queryByRole("link", { name: /Gary/ })).toBeNull();
  });

  it("tells the vault it has been acted on, before it navigates", async () => {
    const { onOpen } = strip([alice, gary]);
    await userEvent.click(screen.getByRole("link", { name: /Alice Ace/ }));
    expect(onOpen).toHaveBeenCalledWith(alice);

    await userEvent.click(screen.getByRole("button", { name: /Gary The Grill/ }));
    expect(onOpen).toHaveBeenCalledWith(gary);
  });

  it("can be dismissed by somebody who has read it and wants their screen back", async () => {
    const { onDismiss } = strip([alice]);
    await userEvent.click(screen.getByRole("button", { name: /dismiss what's new/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
