import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { FrontDoor } from "./front-door";
import { WAS_MEMBER_KEY } from "@/lib/member-token";

const account = vi.hoisted(() => ({ user: null as object | null }));
vi.mock("@/hooks/use-account", () => ({ useAuthUser: () => ({ user: account.user }) }));
vi.mock("@/components/collector-signup", () => ({
  CollectorSignup: ({ next }: { next?: string }) => <p>What should we call you? {next}</p>,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: (props: { to: string; search: Record<string, string>; children: ReactNode }) => (
    <a href={`${props.to}?${new URLSearchParams(props.search)}`}>{props.children}</a>
  ),
}));

const door = (asking?: string) =>
  render(
    <FrontDoor title="Keep your cards and trade" asking={asking} next="/players/trade">
      Trades are between names.
    </FrontDoor>,
  );
const links = () =>
  screen
    .getAllByRole("link")
    .map((link) => [
      link.querySelector("b")?.textContent ?? link.textContent,
      link.getAttribute("href"),
    ]);

describe("the front door", () => {
  beforeEach(() => {
    localStorage.clear();
    account.user = null;
  });

  it("puts a friend's way in beside a player's, and brings all of them back here", () => {
    door();
    const next = "next=%2Fplayers%2Ftrade";
    expect(links()).toEqual([
      ["Collect as a friend", `/auth?mode=signup&${next}`],
      ["I have a player code", `/claim?with=code&${next}`],
      ["Sign in", `/auth?${next}`],
    ]);
  });

  it("says in a line what each way is", () => {
    door();
    expect(screen.getByText("Save your cards and trade with friends.")).toBeInTheDocument();
    expect(screen.getByText("Use the code your commissioner gave you.")).toBeInTheDocument();
  });

  it("asks somebody who has made an account for their name, and offers no second account", () => {
    account.user = { id: "u" };
    door();
    expect(screen.getByText("What should we call you? /players/trade")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("does not offer a new collection on a phone that has had one", () => {
    localStorage.setItem(WAS_MEMBER_KEY, "1");
    door();
    expect(screen.getByRole("heading", { name: "Get your cards back" })).toBeInTheDocument();
    expect(links().map(([name]) => name)).toEqual(["I have a player code", "Sign in"]);
  });

  it.each([
    ["somebody new", () => {}, ["Collect as a friend", "I have a player code", "Sign in"]],
    [
      "a phone that has been signed in before",
      () => localStorage.setItem(WAS_MEMBER_KEY, "1"),
      ["I have a player code", "Sign in"],
    ],
    ["somebody who has only the name left to pick", () => (account.user = { id: "u" }), []],
  ])("says who is being asked for to %s, and keeps the same ways in", (_, arrange, ways) => {
    arrange();
    door("AJ Dewalt");
    expect(screen.getByRole("heading", { name: "You're asking for AJ Dewalt" })).toBeVisible();
    expect(screen.queryByText("Trades are between names.")).toBeNull();
    expect(screen.queryAllByRole("link").map((a) => a.querySelector("b")?.textContent ?? a.textContent)).toEqual(ways); // prettier-ignore
  });
});
