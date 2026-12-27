// Board and League lost their places in the bar and are reached from each other instead. That door
// has to answer to the same switches the bar does.
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { CombineTabs } from "./page-head";

const event = vi.hoisted(() => ({ hidden: [] as string[] }));
vi.mock("@/hooks/use-active-event", () => ({
  useActiveEvent: () => ({ data: { id: "e1", nav_hidden: event.hidden } }),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Link: (props: { to: string; children: ReactNode }) => <a href={props.to}>{props.children}</a>,
}));

beforeEach(() => (event.hidden = []));

it("links the two halves of game day", () => {
  render(<CombineTabs />);
  expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual(["Board", "League"]);
});

it.each(["board", "league"])("does not bring back a hidden %s", (id) => {
  event.hidden = [id];
  render(<CombineTabs />);
  expect(screen.queryByRole("link")).toBeNull();
});
