// The ladder and what it has paid, the streak feature's biggest gap (§11): its shape, and history
// rows naming their cards.
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { StreakLadder } from "./streak-ladder";
import { STREAK_MILESTONES } from "@/lib/streaks";
import type { StreakHistoryEntry, StreakStatus } from "@/lib/streaks.functions";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, ...rest }: { children: React.ReactNode; to: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

function streak(over: Partial<StreakStatus> = {}): StreakStatus {
  const current = over.current ?? 8;
  return {
    kind: "member",
    current,
    startedOn: "2026-08-21",
    lastOpenedOn: "2026-08-29",
    openedToday: true,
    today: "2026-08-29",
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

function entry(over: Partial<StreakHistoryEntry> = {}): StreakHistoryEntry {
  return {
    milestone: 3,
    label: "Three Days",
    claimedOn: "2026-08-23",
    streakStartedOn: "2026-08-21",
    card: {
      id: "c1",
      name: "Ghost of the Grill",
      flavour: null,
      foil: "prismatic",
      borderFx: "none",
      collection: null,
      artUrl: null,
      backUrl: null,
      tier: "epic",
    },
    ...over,
  };
}

describe("StreakLadder", () => {
  it("says nothing at all at zero", () => {
    // Same rule the flame and the pack summary keep: a ladder shown to somebody
    // who has never opened a pack is a list of things they have not done.
    render(<StreakLadder streak={streak({ current: 0 })} history={[]} />);
    expect(screen.queryByText("Three Days")).not.toBeInTheDocument();
    expect(screen.getByText(/open a pack to start a streak/i)).toBeInTheDocument();
  });

  it("draws every rung, whether or not it has been reached", () => {
    // The unreached ones are the information: four rungs behind you mean nothing
    // without the fifth in front.
    render(<StreakLadder streak={streak()} history={[]} />);
    for (const m of STREAK_MILESTONES) {
      expect(screen.getByText(m.label)).toBeInTheDocument();
    }
  });

  it("says which rungs are behind you in words, not only in colour", () => {
    render(<StreakLadder streak={streak({ current: 8 })} history={[]} />);
    const three = screen.getByText("Three Days").closest("li")!;
    const thirty = screen.getByText("Thirty Days").closest("li")!;
    expect(within(three).getByText(/waiting/i)).toBeInTheDocument();
    expect(within(thirty).getByText("22 more days")).toBeInTheDocument();
  });

  it("says the day once, and how close the next reward is instead of how far it was", () => {
    render(<StreakLadder streak={streak({ current: 2, kind: "guest", canClaim: false })} />);
    expect(document.body.textContent.match(/Day 2/g)).toHaveLength(1);
    const three = screen.getByText("Three Days").closest("li")!;
    expect(within(three).getByText("Tomorrow")).toBeInTheDocument();
    expect(three).not.toHaveTextContent(/3 days|still to go/);
    expect(
      screen.getByText("Open tomorrow's pack to earn a bonus secret. Sign in to claim it."),
    ).toBeInTheDocument();
  });

  it("does not promise the next rung over one that is waiting to be cashed", () => {
    render(<StreakLadder streak={streak({ current: 6 })} claim={<button>Claim it</button>} />);
    expect(screen.getByRole("button", { name: "Claim it" })).toBeInTheDocument();
    expect(screen.queryByText(/to earn a bonus secret/)).not.toBeInTheDocument();
  });

  it("marks a claimed rung as claimed rather than as merely reached", () => {
    const s = streak({ current: 8 });
    s.milestones = s.milestones.map((m) => (m.days === 3 ? { ...m, claimed: true } : m));
    render(<StreakLadder streak={s} history={[]} />);
    const three = screen.getByText("Three Days").closest("li")!;
    expect(within(three).getByText("Claimed")).toBeInTheDocument();
  });

  it("points a claimable rung at the vault instead of claiming it here", () => {
    // Deliberately read-only: claiming lives where the run was extended, and a
    // third button for a once-a-run action is a third way for it to half-happen.
    render(<StreakLadder streak={streak({ current: 8 })} history={[]} />);
    expect(
      screen.getByText("The day 7 reward is waiting, and 1 more after it."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /claim it on the vault/i })).toHaveAttribute(
      "href",
      "/players",
    );
  });

  it("says on the rung what a claimable one is waiting for", () => {
    // §23 F12. "Waiting" with the reason two sections up under ACCOUNT is not a
    // reason anybody reading a rung can see.
    render(<StreakLadder streak={streak({ current: 8, canClaim: false })} history={[]} />);
    const week = screen.getByText("One Week").closest("li")!;
    expect(within(week).getByText(/an account is what claims it/i)).toBeInTheDocument();
  });

  it("says it once, on the rung that is actually next", () => {
    render(<StreakLadder streak={streak({ current: 8, canClaim: false })} history={[]} />);
    const three = screen.getByText("Three Days").closest("li")!;
    expect(within(three).queryByText(/an account/i)).not.toBeInTheDocument();
    expect(screen.getAllByText(/an account is what claims it/i)).toHaveLength(1);
  });

  it("says why the biggest reward is not the one on offer", () => {
    render(<StreakLadder streak={streak({ current: 60 })} history={[]} />);
    expect(
      screen.getByText("The day 30 reward is waiting, and 4 more after it."),
    ).toBeInTheDocument();
    const sixty = screen.getByText("Sixty Days").closest("li")!;
    expect(within(sixty).getByText(/collected last/i)).toBeInTheDocument();
  });

  it("says what the last one does before it is collected", () => {
    const s = streak({ current: 60 });
    s.milestones = s.milestones.map((m) => ({ ...m, claimed: m.days < 60 }));
    render(<StreakLadder streak={s} history={[]} />);
    expect(
      screen.getByText(
        "The day 60 reward is waiting. Collecting it starts your streak over at Day 1.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/collected last/i)).not.toBeInTheDocument();
  });

  it("does not call a reward waiting that this phone just collected", () => {
    // The answer behind the ladder has not heard of the claim yet; the control beside it has.
    const s = streak({ current: 8 });
    render(
      <StreakLadder streak={s} waiting={s.milestones.filter((m) => m.days === 3)} claim="…" />,
    );
    const week = screen.getByText("One Week").closest("li")!;
    expect(within(week).getByText("Claimed")).toBeInTheDocument();
  });

  it("keeps the reason off a rung somebody can already claim", () => {
    render(<StreakLadder streak={streak({ current: 8 })} history={[]} />);
    expect(screen.queryByText(/an account/i)).not.toBeInTheDocument();
  });

  it("promises the next rung when nothing is waiting", () => {
    const s = streak({ current: 8 });
    s.milestones = s.milestones.map((m) => (m.earned ? { ...m, claimed: true } : m));
    render(<StreakLadder streak={s} history={[]} />);
    expect(screen.queryByText(/is waiting/i)).not.toBeInTheDocument();
    expect(screen.getByText(/day 14/i)).toBeInTheDocument();
  });

  it("names the card each claimed rung paid", () => {
    render(<StreakLadder streak={streak()} history={[entry()]} />);
    expect(screen.getByText("Ghost of the Grill")).toBeInTheDocument();
    expect(screen.getByText("Epic")).toBeInTheDocument();
    expect(screen.getByLabelText(/level 3 of 5/i)).toBeInTheDocument();
  });

  it("still lists a rung whose payout has gone, and one the ladder has dropped", () => {
    render(
      <StreakLadder
        streak={streak()}
        history={[entry({ milestone: 5, label: null, card: null, claimedOn: "2026-07-05" })]}
      />,
    );
    // The number is the one thing about a retired rung that was ever persisted.
    expect(screen.getByText("5 days")).toBeInTheDocument();
    expect(screen.getByText("5 Jul")).toBeInTheDocument();
  });

  it("shows nothing where there is no history rather than an empty heading", () => {
    render(<StreakLadder streak={streak()} history={[]} />);
    expect(screen.queryByText(/what you claimed/i)).not.toBeInTheDocument();
  });
});
