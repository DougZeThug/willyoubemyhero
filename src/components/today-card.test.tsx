// The "what now" card: three pack states, an at-risk run and a claimable rung (§3, §11). Strings
// match byte-for-byte where e2e matches them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TodayCard } from "./today-card";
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
  it.each<[string, Partial<React.ComponentProps<typeof TodayCard>>, string, string]>([
    ["sealed", {}, "Daily pack", "Ready to open"],
    [
      "special",
      { step: { kind: "open", title: "Happy New Year" } },
      "Daily pack",
      "Happy New Year",
    ],
    ["half open", { pack: { state: "torn", left: 2 } }, "Finish pack", "2 cards left"],
    ["one short", { pack: { state: "torn", left: 1 } }, "Finish pack", "1 card left"],
    ["done", { pack: { state: "done", left: 0 } }, "View recap", "Next pack in 6h"],
    [
      "opened on another phone",
      { step: { kind: "spent", elsewhere: true } },
      "Replay today's pack",
      "Already opened. Next pack in 6h",
    ],
  ])(
    "is called what is printed on it, and described by how it stands: %s",
    (_, over, name, state) => {
      renderCard({ nextPackAt: "2026-09-04T23:50:00Z", ...over });
      const ticket = screen.getByRole("link");
      expect(ticket).toHaveAttribute("href", "/players/pack");
      expect(ticket).toHaveAccessibleName(name);
      expect(ticket).toHaveAccessibleDescription(state);
      // The name is not only like the words on it, it is them.
      expect(within(ticket).getByText(name)).toBeVisible();
      expect(within(ticket).getByText(state)).toBeVisible();
    },
  );

  it("marks an unopened pack with a dot and keeps the label as it was", () => {
    // The dot says "unopened", and nothing else: whether a secret is in the
    // pack is the pack's news to break, not this button's.
    renderCard({ packWaiting: true });
    expect(screen.getByRole("link", { name: "Daily pack" })).toBeInTheDocument();
    expect(screen.getByTestId("pack-waiting-dot")).toBeInTheDocument();
  });

  it("shows no dot once today's pack has been opened", () => {
    renderCard({ packWaiting: false });
    expect(screen.queryByTestId("pack-waiting-dot")).toBeNull();
  });

  it("sells no ticket for a pack the server does not have", () => {
    renderCard({ step: { kind: "none" } });
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("No pack today")).toBeInTheDocument();
  });

  it("says when today's pack opens, and sells no ticket before that", () => {
    renderCard({ step: { kind: "early", opensAt: "2027-01-01T05:01:00Z" } });
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Today's pack opens at 12:01 AM.")).toBeInTheDocument();
    expect(screen.queryByText("No pack today")).toBeNull();
  });

  it("calls a pack nobody can time delayed, and neither close nor missing", () => {
    renderCard({ step: { kind: "early", opensAt: null } });
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Today's pack is delayed")).toBeInTheDocument();
    expect(screen.getByText("Your draw is safe. We'll keep checking here.")).toBeInTheDocument();
    expect(screen.queryByText(/almost|opens at|soon/i)).toBeNull();
  });

  it("still leads to a pack that is open, whatever the server says of today", () => {
    renderCard({ step: { kind: "none" }, pack: { state: "torn", left: 2 } });
    expect(screen.getByRole("link", { name: "Finish pack" })).toBeInTheDocument();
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
    expect(screen.getByRole("link", { name: "Finish pack" })).toBeInTheDocument();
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
    expect(screen.getByRole("button", { name: "Claim day 3 reward" })).toBeInTheDocument();
  });

  it("names it by the day it was earned on, beside the streak as it really stands", () => {
    // Somebody nine days in who never took the first one: the run is not three days long.
    renderCard({ streak: streak({ current: 9 }), waiting: [claimable], canClaim: true });
    expect(screen.getByRole("button", { name: "Claim day 3 reward" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Day 9 of your streak/ })).toBeInTheDocument();
    expect(screen.queryByText(/three days/i)).toBeNull();
  });

  it.each([
    [3, "A bonus secret card."],
    [7, "A bonus secret card: Rare or better."],
    [14, "A bonus secret card: Epic or better."],
    [30, "A bonus secret card: Legendary or better."],
    [60, "A bonus secret card: Mythic, guaranteed."],
  ])("says what day %i hands over, beside the button and to a screen reader", (days, pays) => {
    const reward = streak({ current: 60 }).milestones.find((m) => m.days === days)!;
    renderCard({ streak: streak(), waiting: [reward], canClaim: true });
    expect(screen.getByText(pays)).toBeVisible();
    expect(screen.getByRole("button", { name: /^Claim/ })).toHaveAccessibleDescription(pays);
  });

  it("hands the rung back when it is pressed", async () => {
    const onClaim = vi.fn();
    renderCard({ streak: streak(), waiting: [claimable], canClaim: true, onClaim });
    await userEvent.click(screen.getByRole("button", { name: "Claim day 3 reward" }));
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
    const claim = screen.getByRole("button", { name: /claim day 3 reward/i });
    expect(claim).toBeDisabled();
    // Why it can't be pressed goes before what it would pay.
    expect(claim).toHaveAccessibleDescription(/offline/i);
  });

  it("asks a guest for an account, and says which reward is waiting", () => {
    // The gate lands at the payoff, which is the best moment to ask.
    renderCard({ streak: streak({ canClaim: false }), waiting: [claimable], canClaim: false });
    const link = screen.getByRole("link", { name: "Sign in to claim" });
    expect(link).toHaveAttribute("href", "/auth");
    expect(screen.getByText(/the day 3 reward is waiting/i)).toBeInTheDocument();
    expect(screen.getByText("A bonus secret card.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /claim/i })).not.toBeInTheDocument();
  });

  it("puts the same claim in the ladder, on the rung that is waiting", async () => {
    const onClaim = vi.fn();
    renderCard({ streak: streak(), waiting: [claimable], canClaim: true, onClaim });
    await userEvent.click(screen.getByRole("button", { name: /your streak/i }));
    const ladder = await screen.findByRole("dialog", { name: "Your streak" });
    await userEvent.click(within(ladder).getByRole("button", { name: "Claim day 3 reward" }));
    expect(onClaim).toHaveBeenCalledOnce();
  });

  it("says how many more are waiting behind the one on the button", () => {
    const more = { ...claimable, days: 7, label: "One Week" };
    renderCard({ streak: streak(), waiting: [more, claimable], canClaim: true });
    expect(screen.getByRole("button", { name: "Claim day 7 reward" })).toBeInTheDocument();
    expect(screen.getByText("1 more after this one.")).toBeInTheDocument();
  });

  it("says the last reward starts the streak over before it is collected", () => {
    const last = { ...claimable, days: 60, label: "Sixty Days" };
    renderCard({ streak: streak({ current: 60 }), waiting: [last], canClaim: true });
    expect(screen.getByText("Collecting it starts your streak over at Day 1.")).toBeInTheDocument();
  });

  it("still says a reward came through when there is no button left to say it under", () => {
    const claimError = "The day 60 reward was collected. The card is in your vault.";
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

describe("what stands between the ticket and the news", () => {
  it("keeps the display under the ticket, and above whatever is heard of late", () => {
    // The offers are asked for after the cards are drawn. Above them, one that came in would
    // push the cards down under a thumb on its way to one.
    renderCard({ streak: streak({ current: 4 }), tradeUnread: 1, children: <p>The display</p> });
    const display = screen.getByText("The display");
    const following = (a: Element, b: Element) =>
      a.compareDocumentPosition(b) === Node.DOCUMENT_POSITION_FOLLOWING;
    expect(following(screen.getByTestId("streak-slot"), display)).toBe(true);
    expect(following(display, screen.getByRole("link", { name: /offer waiting/i }))).toBe(true);
  });
});
