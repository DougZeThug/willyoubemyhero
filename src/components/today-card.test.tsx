// The "what now" card: three pack states, an at-risk run and a claimable rung (§3, §11). Strings
// match byte-for-byte where e2e matches them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TodayCard } from "./today-card";
import { rarityStyle } from "@/lib/card-rarity";
import { STREAK_MILESTONES } from "@/lib/streaks";
import type { StreakStatus } from "@/lib/streaks.functions";

vi.mock("@tanstack/react-router", () => ({
  // `params` is pulled out so React does not warn about it on the anchor.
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

beforeEach(() => {
  // The ladder is a vaul Drawer, which claims the pointer on press; jsdom has no capture.
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
});

afterEach(() => {
  delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
});

const NOW = Date.parse("2026-09-04T18:00:00Z");

function streak(over: Partial<StreakStatus> = {}): StreakStatus {
  const current = over.current ?? 4;
  return {
    kind: "member",
    current,
    startedOn: "2026-08-21",
    lastOpenedOn: "2026-08-24",
    openedToday: true,
    today: "2026-09-04",
    canClaim: true,
    milestones: STREAK_MILESTONES.map((m) => ({
      days: m.days,
      label: m.label,
      blurb: m.blurb,
      tierFloor: m.tierFloor,
      earned: current >= m.days,
      claimed: false,
    })),
    ...over,
  };
}

function renderCard(over: Partial<React.ComponentProps<typeof TodayCard>> = {}) {
  return render(
    <TodayCard
      pack={{ state: "sealed", left: 0 }}
      packWaiting={false}
      nextPackAt={null}
      now={NOW}
      streak={null}
      {...over}
    />,
  );
}

describe("the pack, as a state", () => {
  it("offers today's pack when it is still sealed", () => {
    // Byte-identical to what this control has always said: the e2e suite matches
    // it exactly, and so does anyone who has learned the screen by its shape.
    renderCard();
    expect(screen.getByRole("link", { name: "Open today's pack" })).toHaveAttribute(
      "href",
      "/players/pack",
    );
  });

  it("marks an unopened pack with a dot and keeps the label as it was", () => {
    // The dot says "unopened", and nothing else: whether a secret is in the
    // pack is the pack's news to break, not this button's.
    renderCard({ packWaiting: true });
    expect(screen.getByRole("link", { name: "Open today's pack" })).toBeInTheDocument();
    expect(screen.getByTestId("pack-waiting-dot")).toBeInTheDocument();
  });

  it("shows no dot once today's pack has been opened", () => {
    renderCard({ packWaiting: false });
    expect(screen.queryByTestId("pack-waiting-dot")).toBeNull();
  });

  it("asks somebody to finish a pack they left half open", () => {
    renderCard({ pack: { state: "torn", left: 2 } });
    expect(
      screen.getByRole("link", { name: "Finish your pack · 2 cards left" }),
    ).toBeInTheDocument();
  });

  it("counts one card in the singular", () => {
    renderCard({ pack: { state: "torn", left: 1 } });
    expect(screen.getByRole("link", { name: /1 card left$/ })).toBeInTheDocument();
  });

  it("counts down to the next one when today's is spent", () => {
    renderCard({ pack: { state: "done", left: 0 }, nextPackAt: "2026-09-04T23:50:00Z" });
    expect(screen.getByText("Next pack in 6h")).toBeInTheDocument();
  });

  it("leads back to the recap once the pack is done, and never says Open", () => {
    // The ticket stays a ticket: what it opens onto is the pack you already had.
    renderCard({ pack: { state: "done", left: 0 } });
    expect(screen.getByRole("link", { name: "View today's recap" })).toHaveAttribute(
      "href",
      "/players/pack",
    );
    expect(screen.queryByRole("link", { name: /open/i })).not.toBeInTheDocument();
  });

  it("sells no ticket for a pack the server does not have", () => {
    renderCard({ step: { kind: "none" } });
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("No pack today")).toBeInTheDocument();
  });

  it("still leads to a pack that is open, whatever the server says of today", () => {
    renderCard({ step: { kind: "none" }, pack: { state: "torn", left: 2 } });
    expect(screen.getByRole("link", { name: /finish your pack/i })).toBeInTheDocument();
  });

  it("does not offer a pack again that was opened on another phone", () => {
    renderCard({ step: { kind: "spent", elsewhere: true } });
    expect(screen.getByText("Already opened")).toBeInTheDocument();
    expect(screen.getByRole("link")).toHaveAccessibleName("See today's cards again");
  });

  it("puts this event's own back on the stub of an opened pack", () => {
    const back = { thumb: "/our-back.webp", medium: null, large: null };
    const { container } = renderCard({ pack: { state: "done", left: 0 }, back });
    expect(container.querySelector(".nf-ticket-back img")?.getAttribute("src")).toMatch(/our-back/);
  });

  it("promises nothing while it is still reading the pack row", () => {
    // IndexedDB answers after mount, so the label must not swap under a thumb.
    renderCard({ pack: { state: "loading", left: 0 } });
    expect(screen.queryByRole("link", { name: /pack/i })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/checking today's pack/i);
  });

  it("shows a guest the same three states", () => {
    // A guest has no actor, so no secret cue and no streak — but the pack is
    // local, and it is theirs.
    renderCard({ pack: { state: "torn", left: 3 }, streak: null, packWaiting: false });
    expect(screen.getByRole("link", { name: /finish your pack/i })).toBeInTheDocument();
    expect(screen.queryByTestId("streak-flame")).not.toBeInTheDocument();
  });
});

describe("the streak strip", () => {
  it("stays off at zero", () => {
    // A flame at zero is a reward for having done nothing.
    renderCard({ streak: streak({ current: 0 }) });
    expect(screen.queryByTestId("streak-flame")).not.toBeInTheDocument();
  });

  it("counts the run on the ticket's stub", () => {
    renderCard({ streak: streak({ current: 4 }) });
    expect(screen.getByTestId("streak-flame")).toBeInTheDocument();
    expect(screen.getByText("4 days")).toBeInTheDocument();
  });

  it("counts the first day in the singular", () => {
    renderCard({ streak: streak({ current: 1 }) });
    expect(screen.getByText("1 day")).toBeInTheDocument();
  });

  it("opens the whole ladder from the stub, one tap from home", async () => {
    // Its absence was the biggest gap in the feature: people learned a rung
    // existed by landing on it.
    const on7 = streak({ current: 7 });
    renderCard({ streak: on7, waiting: on7.milestones.filter((m) => m.earned) });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /day 7 of your streak/i }));
    const ladder = await screen.findByRole("dialog", { name: "Your streak" });
    const rungs = within(ladder).getAllByRole("listitem");
    expect(rungs).toHaveLength(STREAK_MILESTONES.length);
    expect(rungs[0]).toHaveTextContent(/reached/);
    expect(rungs[2]).toHaveTextContent(/7 more days/);
  });

  it("names what the next rung pays", async () => {
    // The only place the ladder is visible BEFORE you are standing on it.
    renderCard({
      streak: streak({
        current: 4,
        milestones: streak().milestones.map((m) => ({ ...m, claimed: m.earned })),
      }),
    });
    await userEvent.click(screen.getByRole("button", { name: /your streak/i }));
    expect(
      await screen.findByText("Day 7 pays Rare or better. 3 more days to go."),
    ).toBeInTheDocument();
  });

  it("tells a live run it is at risk", () => {
    // `walkStreak` counts a run that ended yesterday as alive, and that
    // asymmetry is the whole feature: it is one missed evening from gone.
    renderCard({ streak: streak({ current: 4, openedToday: false }) });
    expect(screen.getByText("Keep it alive")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /keep it alive/i })).toBeInTheDocument();
  });

  it("holds the strip's space while an answer is still coming", () => {
    // Reserved rather than absent, or the shelves step down by 44px the moment
    // the query lands — under a thumb already reaching for a card.
    renderCard({ streak: null, streakPending: true });
    expect(screen.getByTestId("streak-slot")).toBeEmptyDOMElement();
  });

  it("gives the space back once the answer is known to be nothing", () => {
    // Reserving it forever would spend 44px of a screen the audit already
    // faults for its height on somebody who has never opened a pack.
    renderCard({ streak: streak({ current: 0 }), streakPending: false });
    expect(screen.queryByTestId("streak-slot")).not.toBeInTheDocument();
  });
});

describe("claiming a rung from home", () => {
  const claimable = {
    days: 3,
    label: "Three Days",
    blurb: "A bonus secret, on the house.",
    tierFloor: null,
    earned: true,
    claimed: false,
  };

  it("offers the claim where the streak is, not two taps away on the pack", () => {
    renderCard({ streak: streak(), waiting: [claimable], canClaim: true });
    expect(screen.getByRole("button", { name: "Claim Three Days" })).toBeInTheDocument();
  });

  it("hands the rung back when it is pressed", async () => {
    const onClaim = vi.fn();
    renderCard({ streak: streak(), waiting: [claimable], canClaim: true, onClaim });
    await userEvent.click(screen.getByRole("button", { name: "Claim Three Days" }));
    expect(onClaim).toHaveBeenCalledOnce();
  });

  it("says it is working rather than letting a second tap through", () => {
    renderCard({ streak: streak(), waiting: [claimable], canClaim: true, claiming: true });
    expect(screen.getByRole("button", { name: "Opening…" })).toBeDisabled();
  });

  it("refuses inline and never as a toast", () => {
    // A toast announces the reward to whoever is glancing at the phone over
    // your shoulder.
    renderCard({
      streak: streak(),
      waiting: [claimable],
      canClaim: true,
      claimError: "Already collected — it's in your vault.",
    });
    expect(screen.getByText(/already collected/i)).toBeInTheDocument();
  });

  it("will not spend a claim with no connection behind it", () => {
    renderCard({ streak: streak(), waiting: [claimable], canClaim: true, offline: true });
    expect(screen.getByRole("button", { name: /claim three days/i })).toBeDisabled();
  });

  it("asks a guest for an account, and says which reward is waiting", () => {
    // The gate lands at the payoff, which is the best moment to ask.
    renderCard({ streak: streak({ canClaim: false }), waiting: [claimable], canClaim: false });
    const link = screen.getByRole("link", { name: "Sign in to claim" });
    expect(link).toHaveAttribute("href", "/auth");
    expect(screen.getByText(/three days is waiting/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /claim/i })).not.toBeInTheDocument();
  });

  it("puts the same claim in the ladder, on the rung that is waiting", async () => {
    const onClaim = vi.fn();
    renderCard({ streak: streak(), waiting: [claimable], canClaim: true, onClaim });
    await userEvent.click(screen.getByRole("button", { name: /your streak/i }));
    const ladder = await screen.findByRole("dialog", { name: "Your streak" });
    await userEvent.click(within(ladder).getByRole("button", { name: "Claim Three Days" }));
    expect(onClaim).toHaveBeenCalledOnce();
  });

  it("says how many more are waiting behind the one on the button", () => {
    const more = { ...claimable, days: 7, label: "One Week" };
    renderCard({ streak: streak(), waiting: [more, claimable], canClaim: true });
    expect(screen.getByRole("button", { name: "Claim One Week" })).toBeInTheDocument();
    expect(screen.getByText("1 more after this one.")).toBeInTheDocument();
  });

  it("says the last reward starts the streak over before it is collected", () => {
    const last = { ...claimable, days: 60, label: "Sixty Days" };
    renderCard({ streak: streak({ current: 60 }), waiting: [last], canClaim: true });
    expect(screen.getByText("Collecting it starts your streak over at Day 1.")).toBeInTheDocument();
  });

  it("still says a reward came through when there is no button left to say it under", () => {
    const claimError = "Sixty Days was collected. The card is in your vault.";
    renderCard({ streak: streak({ current: 1 }), waiting: [], canClaim: true, claimError });
    expect(screen.getByText(claimError)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /claim/i })).not.toBeInTheDocument();
  });

  it("offers no claim when there is nothing to claim", () => {
    renderCard({ streak: streak({ current: 4 }), waiting: [] });
    expect(screen.queryByRole("button", { name: /claim/i })).not.toBeInTheDocument();
  });
});

describe("the offer pill", () => {
  it("stays off when nothing is waiting", () => {
    // The Trade tab is always one tap away, so a permanent pill here would be
    // the nav drawn twice.
    renderCard({ tradeUnread: 0 });
    expect(screen.queryByText(/offer waiting/i)).not.toBeInTheDocument();
  });

  it("appears the moment an offer lands", () => {
    renderCard({ tradeUnread: 2 });
    expect(screen.getByRole("link", { name: /offer waiting/i })).toHaveAttribute(
      "href",
      "/players/trade",
    );
  });
});

describe("what arrived since your last visit", () => {
  const alice = {
    kind: "roster" as const,
    id: "ep-alice",
    name: "Alice Ace",
    urls: null,
    rarity: rarityStyle("champion"),
    edition: "gold" as const,
    label: "NEW",
  };

  it("costs no height on the loads it has nothing to say on", () => {
    // Usually empty, so unreserved: a strip is ~180px, more than PR 5 bought back.
    renderCard({ newCards: [] });
    expect(screen.queryByTestId("new-since-strip")).not.toBeInTheDocument();
    expect(screen.queryByText(/new since your last visit/i)).not.toBeInTheDocument();
  });

  it("sits below every control on the card, so its arrival is never under a thumb", () => {
    renderCard({ newCards: [alice], streak: streak({ current: 4 }) });
    const card = screen.getByTestId("today-card");
    const strip = screen.getByTestId("new-since-strip");
    const streakSlot = screen.getByTestId("streak-slot");
    expect(card.lastElementChild!.contains(strip)).toBe(true);
    expect(streakSlot.compareDocumentPosition(strip)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  const gary = {
    kind: "secret" as const,
    id: "secret-gary",
    name: "Gary The Grill",
    artUrl: null,
    rarity: rarityStyle("base"),
    tier: "epic",
    label: "×2",
  };

  it("draws what arrived, and passes a tap back up", async () => {
    const onOpenNewCard = vi.fn();
    renderCard({ newCards: [alice], onOpenNewCard });
    await userEvent.click(screen.getByRole("link", { name: "Alice Ace — NEW" }));
    expect(onOpenNewCard).toHaveBeenCalledWith(alice);
  });

  it("passes a secret up too, which has no URL to navigate to", async () => {
    const onOpenNewCard = vi.fn();
    renderCard({ newCards: [gary], onOpenNewCard });
    await userEvent.click(screen.getByRole("button", { name: /Gary The Grill/ }));
    expect(onOpenNewCard).toHaveBeenCalledWith(gary);
  });

  it("forwards a dismiss, which is what makes the row go away", async () => {
    // The other half of the interaction model: somebody who has read the row and
    // does not want to open anything must not be stuck with it for a day.
    const onDismissNew = vi.fn();
    renderCard({ newCards: [alice, gary], onDismissNew });
    await userEvent.click(screen.getByRole("button", { name: /dismiss what's new/i }));
    expect(onDismissNew).toHaveBeenCalledTimes(1);
  });
});
