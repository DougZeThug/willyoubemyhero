import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { GuestTab, OfferExample, SaleExample } from "./guest-tab";
import { DUST_PRICES, SELL_BY_SECRET_TIER } from "@/lib/dust";
import { WAS_MEMBER_KEY } from "@/lib/member-token";

const account = vi.hoisted(() => ({ user: null as object | null }));
vi.mock("@/hooks/use-account", () => ({ useAuthUser: () => ({ user: account.user }) }));
vi.mock("@/components/collector-signup", () => ({
  CollectorSignup: () => <p>What should we call you?</p>,
}));
vi.mock("@/components/stays-on-phone", () => ({ StaysOnPhone: () => null }));
vi.mock("@tanstack/react-router", () => ({
  Link: (props: { to: string; search: Record<string, string>; children: ReactNode }) => (
    <a href={`${props.to}?${new URLSearchParams(props.search)}`}>{props.children}</a>
  ),
}));

const tab = (asking?: string) =>
  render(
    <GuestTab
      title="Swap a spare"
      door="Keep your cards and trade"
      why="An offer needs a name on it."
      action="Save your cards and trade"
      next="/players/trade"
      asking={asking}
    >
      <p>the example</p>
    </GuestTab>,
  );

beforeEach(() => {
  localStorage.clear();
  account.user = null;
});

describe("a tab that needs a name, for somebody without one", () => {
  it("shows what it is for, and then one way on, with the player code under it", () => {
    tab();
    expect(screen.getByRole("heading", { name: "Swap a spare" })).toBeInTheDocument();
    expect(screen.getByText("the example")).toBeInTheDocument();
    expect(screen.getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual(
      [
        ["Save your cards and trade", "/claim?next=%2Fplayers%2Ftrade"],
        ["I have a player code", "/claim?with=code&next=%2Fplayers%2Ftrade"],
      ],
    );
  });

  it.each([
    [
      "a phone that has been signed in before",
      () => localStorage.setItem(WAS_MEMBER_KEY, "1"),
      undefined,
      "Get your cards back",
    ],
    ["somebody who asked for a card", () => {}, "Kit Moss", "You're asking for Kit Moss"],
  ])("skips the example for %s", (_, arrange, asking, heading) => {
    arrange();
    tab(asking);
    expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
    expect(screen.queryByText("the example")).toBeNull();
  });

  it("asks an account without a name for the name, and nothing else", () => {
    account.user = { id: "u" };
    tab();
    expect(screen.getByText("What should we call you?")).toBeInTheDocument();
    expect(screen.queryByText("the example")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("the example offer", () => {
  it("lays one card a side, and says how it ends either way", () => {
    render(<OfferExample roster={["Dana", "KJ", "Sam"]} back={null} />);
    const side = (name: string) => within(screen.getByRole("region", { name }));
    expect(side("You give").getByText("Dana")).toBeInTheDocument();
    expect(side("You give").getByText("2 → 1 held")).toBeInTheDocument();
    expect(side("You get").getByText("KJ")).toBeInTheDocument();
    expect(side("You get").getByText("0 → 1 held")).toBeInTheDocument();
    expect(screen.getByText(/^If they say yes/)).toHaveTextContent(
      "If they say yes, both cards change hands at once: you keep one Dana and have your first KJ. If they say no, nothing moves.",
    );
  });

  it.each([["nobody"], ["one"]])("does without names on a roster of %s", (size) => {
    render(<OfferExample roster={size === "one" ? ["Dana"] : []} back={null} />);
    expect(screen.getByText("A card you have twice")).toBeInTheDocument();
    expect(screen.getByText("A card you are missing")).toBeInTheDocument();
    expect(screen.queryByText("Dana")).toBeNull();
  });
});

describe("the example sale", () => {
  it("does its sums from the prices the desk charges", () => {
    render(<SaleExample />);
    const each = SELL_BY_SECRET_TIER.rare;
    const copies = Math.ceil(DUST_PRICES.bonusPull / each);
    const [sold, bought, left] = screen.getAllByRole("listitem");
    expect(sold).toHaveTextContent(`You sell ${copies} Rare secrets you have twice`);
    expect(sold).toHaveTextContent(`${each} Dust each`);
    expect(sold).toHaveTextContent(`+${copies * each}`);
    expect(bought).toHaveTextContent(`−${DUST_PRICES.bonusPull}`);
    expect(left).toHaveTextContent(String(copies * each - DUST_PRICES.bonusPull));
    expect(screen.getByText(/A Common pays/)).toHaveTextContent(
      `A Common pays ${SELL_BY_SECRET_TIER.common}, a Mythic ${SELL_BY_SECRET_TIER.mythic}.`,
    );
  });
});
