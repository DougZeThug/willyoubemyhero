// The league's trade ledger: empty and unreadable look alike from outside, and are tested apart.
import type { ComponentProps } from "react";
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { LatestSwap, TradeFeedPanel } from "./trade-feed";
import type { TradeFeedEntry } from "@/lib/trades";

const NAMES: Record<string, string> = { "p-alice": "Alice Ace", "p-bob": "Bob Blitz" };
const BACK = { thumb: "/back.webp", medium: "/back.webp", large: "/back.webp" };
const nameOf = (id: string) => NAMES[id] ?? "Someone";

const entry = (over: Partial<TradeFeedEntry> = {}): TradeFeedEntry => ({
  id: "t1",
  proposerId: "p-alice",
  recipientId: "p-bob",
  proposerGave: [{ kind: "roster", eventParticipantId: "ep-alice" }],
  recipientGave: [{ kind: "secret", secretCardId: "sc-1", name: "Gary The Grill" }],
  executedAt: "2026-08-17T10:00:00Z",
  ...over,
});

type FeedProps = ComponentProps<typeof TradeFeedPanel>;
const Feed = (props: Omit<FeedProps, "faceOf" | "backUrl"> & Partial<FeedProps>) => (
  <TradeFeedPanel faceOf={() => null} backUrl={BACK} {...props} />
);

describe("TradeFeedPanel", () => {
  it("names both sides and what moved between them", () => {
    render(<Feed entries={[entry()]} nameOf={nameOf} />);
    expect(screen.getByText("Alice Ace")).toBeInTheDocument();
    expect(screen.getByText("Bob Blitz")).toBeInTheDocument();
    expect(screen.getByText("1 card")).toBeInTheDocument();
    // The secret is named, which the summary has carried since the
    // trade-feed-secret-names migration.
    expect(screen.getByText("Gary The Grill")).toBeInTheDocument();
  });

  it("keeps the two people apart from the cards, also when a card is named after one", () => {
    // Bob gives away the card with Bob on it. In one sentence that was a third Bob.
    render(
      <Feed
        entries={[
          entry({ recipientGave: [{ kind: "secret", secretCardId: "sc-2", name: "Bob Blitz" }] }),
        ]}
        nameOf={nameOf}
      />,
    );
    const [who] = screen.getAllByText("Bob Blitz");
    expect(who!.closest("p")).toHaveTextContent(/^Alice AceBob Blitz$/);
    expect(screen.getByRole("img", { name: "traded with" })).toBeInTheDocument();
    const gave = (name: string) => within(screen.getByRole("list", { name })).getAllByRole("listitem"); // prettier-ignore
    expect(gave("Alice Ace gave").map((li) => li.textContent)).toEqual(["1 card"]);
    expect(gave("Bob Blitz gave").map((li) => li.textContent)).toEqual(["Bob Blitz"]);
  });

  it("counts a secret the summary could not name", () => {
    // Trades settled before that widening carry `{kind:"secret"}` and nothing
    // else, and they stay in the feed forever.
    render(<Feed entries={[entry({ recipientGave: [{ kind: "secret" }] })]} nameOf={nameOf} />);
    expect(screen.getByText("a secret")).toBeInTheDocument();
  });

  it("says what it is waiting for when nothing has traded", () => {
    // The section used to vanish entirely when empty (§10 problem 7). A tab
    // cannot vanish.
    render(<Feed entries={[]} nameOf={nameOf} />);
    expect(screen.getByText("Nothing has changed hands yet.")).toBeInTheDocument();
  });

  it("does not report a failed read as an empty ledger", () => {
    // "Nothing has changed hands" is a claim about the league; a failed request cannot make it.
    render(<Feed entries={[]} nameOf={nameOf} failed />);
    expect(screen.queryByText("Nothing has changed hands yet.")).not.toBeInTheDocument();
    expect(screen.getByText(/couldn't read the ledger/i)).toBeInTheDocument();
  });

  it("keeps showing what it has when a refresh fails underneath it", () => {
    // `failed` with rows in hand is a stale feed, not a broken one.
    render(<Feed entries={[entry()]} nameOf={nameOf} failed />);
    expect(screen.getByText("Alice Ace")).toBeInTheDocument();
    expect(screen.queryByText(/couldn't read the ledger/i)).not.toBeInTheDocument();
  });
});

describe("the day and the picture", () => {
  const pictures = (list: string) =>
    within(screen.getByRole("list", { name: list }))
      .getAllByRole("listitem")
      .map((li) => li.querySelector("img")?.getAttribute("src"));

  it("puts the swaps of one evening under one day, as it was in the league", () => {
    render(
      <Feed
        entries={[
          // Nine in the evening on the 31st in New York, and three hours before that.
          entry({ id: "late", executedAt: "2027-01-01T02:00:00Z" }),
          entry({ id: "early", executedAt: "2026-12-31T23:00:00Z" }),
          entry({ id: "before", executedAt: "2026-12-30T17:00:00Z" }),
        ]}
        nameOf={nameOf}
      />,
    );
    const days = screen.getAllByRole("heading", { level: 2 });
    expect(days.map((day) => day.textContent)).toEqual(["31 Dec 2026", "30 Dec 2026"]);
    const swaps = days.map((day) => day.closest("section")!.querySelectorAll(".nf-swap").length);
    expect(swaps).toEqual([2, 1]);
  });

  it("shows the front of a card the viewer has, and the back of any other", () => {
    const two = [
      { kind: "secret" as const, secretCardId: "sc-1", name: "Gary The Grill" },
      { kind: "secret" as const, secretCardId: "sc-2", name: "Loose Change" },
    ];
    render(
      <Feed
        entries={[entry({ recipientGave: two })]}
        nameOf={nameOf}
        faceOf={(item) =>
          item.kind === "secret" && item.secretCardId === "sc-1" ? "/gary.webp" : null
        }
      />,
    );
    expect(pictures("Bob Blitz gave")).toEqual(["/gary.webp", "/back.webp"]);
  });

  it("never shows whose player card it was, because the review promises a number", () => {
    render(<Feed entries={[entry()]} nameOf={nameOf} faceOf={() => "/alice.webp"} />);
    expect(pictures("Alice Ace gave")).toEqual(["/back.webp"]);
  });
});

describe("LatestSwap", () => {
  it("says the newest entry in the Feed's own words, on the day it was in the league", () => {
    // Nine in the evening of New Year's Eve in New York, and January in London.
    const { container } = render(
      <LatestSwap entry={entry({ executedAt: "2027-01-01T02:00:00Z" })} nameOf={nameOf} />,
    );
    const swap = within(screen.getByRole("region", { name: "Latest swap" }));
    expect(swap.getByText("31 Dec 2026")).toBeInTheDocument();
    expect(swap.getByText("Alice Ace")).toBeInTheDocument();
    expect(swap.getByText("Gary The Grill")).toBeInTheDocument();
    // Nothing to give a card away by that somebody has not seen.
    expect(container.querySelector("img, canvas")).toBeNull();
  });
});
