import { describe, expect, it } from "vitest";
import {
  STREAK_MILESTONES,
  isStreakMilestone,
  nextMilestone,
  nextMilestoneLine,
  asOf,
  ribbonAt,
  rungAway,
  streakClaimNeeds,
  previousDay,
  streakLine,
  streakState,
  streakMilestone,
  waitingLine,
  waitingRewards,
  walkStreak,
  type Streak,
} from "./streaks";
import { SECRET_TIER_ORDER, isSecretTier, secretTierRank } from "./secret-rarity";

/** A live streak `current` days long. Only `current` matters to the copy. */
function walkStreakOfLength(current: number): Streak {
  return { current, startedOn: null, lastOpenedOn: null, openedToday: true };
}

describe("ribbonAt", () => {
  it("is on a reward the day it is reached, and between two of them before that", () => {
    // Five even columns, each reward in the middle of its own.
    expect(STREAK_MILESTONES.map((m) => ribbonAt(m.days).toFixed(2))).toEqual([
      "0.10",
      "0.30",
      "0.50",
      "0.70",
      "1.00",
    ]);
    expect(ribbonAt(0)).toBe(0);
    expect(ribbonAt(5)).toBeCloseTo(0.2);
    expect(ribbonAt(45)).toBeCloseTo(0.8);
    expect(ribbonAt(400)).toBe(1);
  });

  it("never goes back as the days go up", () => {
    const run = Array.from({ length: 80 }, (_, day) => ribbonAt(day));
    expect(run).toEqual([...run].sort((a, b) => a - b));
  });
});

describe("STREAK_MILESTONES", () => {
  it("is ascending, unique and positive", () => {
    const days = STREAK_MILESTONES.map((m) => m.days);
    // Ascending matters: the next rung is the first one above the streak.
    expect(days).toEqual([...days].sort((a, b) => a - b));
    expect(new Set(days).size).toBe(days.length);
    expect(days.every((d) => d > 0)).toBe(true);
  });

  it("pays a rarer floor the longer the run, which is what makes farming day 3 bad", () => {
    // The invariant: `rare` on day 14 would let three on, one off out-earn a month.
    const ranks = STREAK_MILESTONES.map((m) =>
      m.tierFloor === null ? Number.POSITIVE_INFINITY : secretTierRank(m.tierFloor),
    );
    expect(ranks).toEqual([...ranks].sort((a, b) => b - a));
    expect(new Set(ranks).size).toBe(ranks.length);
  });

  it("floors the bottom rung at nothing and the top one at the top of the ladder", () => {
    expect(STREAK_MILESTONES[0].tierFloor).toBeNull();
    expect(STREAK_MILESTONES.at(-1)?.tierFloor).toBe(SECRET_TIER_ORDER[0]);
    // Only the first rung may go unfloored: every other one is a promise.
    expect(STREAK_MILESTONES.slice(1).every((m) => isSecretTier(m.tierFloor))).toBe(true);
  });

  it("only pays secrets, because a guest cannot hold a roster card", () => {
    expect(STREAK_MILESTONES.every((m) => m.reward === "secret")).toBe(true);
  });

  it("looks a rung up, and answers nothing for one that does not exist", () => {
    expect(isStreakMilestone(3)).toBe(true);
    expect(isStreakMilestone(5)).toBe(false);
    expect(streakMilestone(7)?.days).toBe(7);
    expect(streakMilestone(5)).toBeUndefined();
  });

  it("finds the next rung, and none once they are all behind you", () => {
    expect(nextMilestone(0)?.days).toBe(3);
    expect(nextMilestone(3)?.days).toBe(7);
    expect(nextMilestone(29)?.days).toBe(30);
    expect(nextMilestone(30)?.days).toBe(60);
    expect(nextMilestone(60)).toBeNull();
    expect(nextMilestone(400)).toBeNull();
  });
});

describe("waitingRewards", () => {
  const ladder = (current: number, ...claimed: number[]) =>
    STREAK_MILESTONES.map((m) => ({
      days: m.days,
      label: m.label,
      earned: current >= m.days,
      claimed: claimed.includes(m.days),
    }));
  const order = (...args: Parameters<typeof ladder>) =>
    waitingRewards(ladder(...args)).map((m) => m.days);

  it("offers the biggest first, and the one that restarts the run after every other", () => {
    expect(order(8)).toEqual([7, 3]);
    expect(order(60)).toEqual([30, 14, 7, 3, 60]);
    expect(order(75, 3, 14)).toEqual([30, 7, 60]);
    expect(order(60, 3, 7, 14, 30)).toEqual([60]);
    expect(order(2)).toEqual([]);
  });

  it("leaves out what this phone has collected and the answer has not heard of", () => {
    expect(waitingRewards(ladder(8), new Set([7])).map((m) => m.days)).toEqual([3]);
  });

  it("is put into words by the same order", () => {
    expect(waitingLine(waitingRewards(ladder(60)))).toBe(
      "The day 30 reward is waiting, and 4 more after it.",
    );
    expect(waitingLine(waitingRewards(ladder(3)))).toBe("The day 3 reward is waiting.");
    expect(waitingLine([])).toBeNull();
  });
});

describe("nextMilestoneLine", () => {
  const at = (current: number) => walkStreakOfLength(current);

  it("names the rung above and what it pays", () => {
    expect(nextMilestoneLine(at(1))).toBe("Day 3 pays a bonus secret. 2 more days to go.");
    expect(nextMilestoneLine(at(3))).toBe("Day 7 pays Rare or better. 4 more days to go.");
    expect(nextMilestoneLine(at(12))).toBe("Day 14 pays Epic or better. 2 more days to go.");
  });

  it("names the pack instead, one pack short of a rung", () => {
    expect(nextMilestoneLine(at(2))).toBe("Open tomorrow's pack to earn a bonus secret.");
    expect(nextMilestoneLine({ ...at(2), openedToday: false })).toBe(
      "Open today's pack to earn a bonus secret.",
    );
    expect(nextMilestoneLine(at(29))).toBe(
      "Open tomorrow's pack to earn a bonus secret, Legendary or better.",
    );
  });

  it("says what claiming takes before the day it can be claimed", () => {
    const line = (kind: "guest" | "member", canClaim: boolean) =>
      nextMilestoneLine(at(2), streakClaimNeeds({ kind, canClaim }));
    expect(line("guest", false)).toBe(
      "Open tomorrow's pack to earn a bonus secret. Sign in to claim it.",
    );
    // Here on a player code: signed in already, with no account to pay it to.
    expect(line("member", false)).toMatch(/Add an account to claim it\.$/);
    expect(line("member", true)).toMatch(/bonus secret\.$/);
  });

  it("says guaranteed at the top, where there is no better", () => {
    expect(nextMilestoneLine(at(30))).toBe("Day 60 pays Mythic, guaranteed. 30 more days to go.");
  });

  it("says nothing once every rung is behind you", () => {
    // Same rule as streakLine: a promise that does not exist is not worth a line
    // of a phone screen.
    expect(nextMilestoneLine(at(60))).toBeNull();
    expect(nextMilestoneLine(at(365))).toBeNull();
  });
});

describe("how far a rung is", () => {
  const at = (current: number, openedToday = true) => ({
    ...walkStreakOfLength(current),
    openedToday,
  });

  it("counts what is left, and never the rung's own number", () => {
    expect(rungAway(at(1), 3)).toBe("2 more days");
    expect(rungAway(at(2), 3)).toBe("Tomorrow");
    expect(rungAway(at(2, false), 3)).toBe("Today");
    expect(rungAway(at(2), 60)).toBe("58 more days");
  });

  it("asks for the next pack once, whichever line does it", () => {
    for (const streak of [at(2), at(2, false), at(4), at(4, false), at(70), at(70, false)]) {
      const said = `${streakState(streak)} ${nextMilestoneLine(streak) ?? ""}`;
      expect(said.match(/tomorrow|today's pack/gi) ?? []).toHaveLength(1);
      expect(streakState(streak)).not.toMatch(/\d/);
    }
  });

  it("does not still say tomorrow on a phone left open past midnight", () => {
    const answer = { ...at(2), today: "2026-08-24" };
    expect(rungAway(asOf(answer, "2026-08-24"), 3)).toBe("Tomorrow");
    expect(rungAway(asOf(answer, "2026-08-25"), 3)).toBe("Today");
    // A phone whose clock is behind takes nothing away.
    expect(asOf(answer, "2026-08-23")).toBe(answer);
  });
});

describe("walkStreak after the capstone", () => {
  const TODAY = "2026-08-24";

  it("ignores days before the reset and counts the claim day as day one", () => {
    // The cut-off streak_runs applies in SQL. Without it the run the capstone was
    // bought with keeps counting and the ladder has nothing left on it.
    const s = walkStreak(
      ["2026-08-20", "2026-08-21", "2026-08-22", "2026-08-23", "2026-08-24"],
      TODAY,
      "2026-08-24",
    );
    expect(s.current).toBe(1);
    expect(s.startedOn).toBe("2026-08-24");
    expect(s.openedToday).toBe(true);
  });

  it("is the plain walk when nothing has been cashed", () => {
    const days = ["2026-08-22", "2026-08-23", "2026-08-24"];
    expect(walkStreak(days, TODAY, null)).toEqual(walkStreak(days, TODAY));
  });

  it("starts the new run on the claim day when the capstone was cashed at risk", () => {
    // An at-risk run ended yesterday; read as dead, the strip and its "open today's pack" nudge
    // vanished.
    const streak = walkStreak(["2026-08-22", "2026-08-23"], TODAY, TODAY);
    expect(streak.current).toBe(1);
    expect(streak.startedOn).toBe(TODAY);
    expect(streak.openedToday).toBe(false);
    // Nothing was opened today, so nothing may claim to have been.
    expect(streak.lastOpenedOn).toBeNull();
  });

  it("does not jump the count when they then open today's pack", () => {
    // Day 1 before the pack and day 1 after it. A number that moved would read
    // as the claim having cost them a day.
    const before = walkStreak(["2026-08-22", "2026-08-23"], TODAY, TODAY);
    const after = walkStreak(["2026-08-22", "2026-08-23", TODAY], TODAY, TODAY);
    expect(after.current).toBe(before.current);
    expect(after.startedOn).toBe(before.startedOn);
    expect(after.openedToday).toBe(true);
  });

  it("is dead the next day when they never did open", () => {
    // The anchor is today's nudge, not a day nobody opened a pack on. Skipping
    // it breaks the run like any other gap.
    const streak = walkStreak(["2026-08-22", "2026-08-23"], "2026-08-25", TODAY);
    expect(streak.current).toBe(0);
    expect(streak.startedOn).toBeNull();
  });

  it("starts at day one again off the next open after a skipped claim day", () => {
    const streak = walkStreak(["2026-08-22", "2026-08-23", "2026-08-25"], "2026-08-25", TODAY);
    expect(streak.current).toBe(1);
    expect(streak.startedOn).toBe("2026-08-25");
  });
});

describe("previousDay", () => {
  it("steps back one calendar day", () => {
    expect(previousDay("2026-08-24")).toBe("2026-08-23");
  });

  it("crosses a month boundary", () => {
    expect(previousDay("2026-09-01")).toBe("2026-08-31");
    expect(previousDay("2026-03-01")).toBe("2026-02-28");
  });

  it("crosses a year boundary", () => {
    expect(previousDay("2026-01-01")).toBe("2025-12-31");
  });

  it("handles a leap day", () => {
    expect(previousDay("2028-03-01")).toBe("2028-02-29");
    expect(previousDay("2028-02-29")).toBe("2028-02-28");
  });

  it("is unmoved by DST, in both directions", () => {
    // DST days: local 24h subtraction repeats or skips a day; Postgres dates and this do neither.
    expect(previousDay("2026-03-09")).toBe("2026-03-08");
    expect(previousDay("2026-03-08")).toBe("2026-03-07");
    expect(previousDay("2026-11-02")).toBe("2026-11-01");
    expect(previousDay("2026-11-01")).toBe("2026-10-31");
  });
});

describe("walkStreak", () => {
  const TODAY = "2026-08-24";

  it("is dead with no days at all", () => {
    expect(walkStreak([], TODAY)).toEqual({
      current: 0,
      startedOn: null,
      lastOpenedOn: null,
      openedToday: false,
    });
  });

  it("counts a run that ends today", () => {
    const s = walkStreak(["2026-08-22", "2026-08-23", "2026-08-24"], TODAY);
    expect(s).toEqual({
      current: 3,
      startedOn: "2026-08-22",
      lastOpenedOn: "2026-08-24",
      openedToday: true,
    });
  });

  it("keeps a run that ended yesterday alive, and flags it", () => {
    const s = walkStreak(["2026-08-22", "2026-08-23"], TODAY);
    expect(s.current).toBe(2);
    expect(s.openedToday).toBe(false);
    expect(s.lastOpenedOn).toBe("2026-08-23");
  });

  it("kills a run that ended two days ago", () => {
    expect(walkStreak(["2026-08-21", "2026-08-22"], TODAY).current).toBe(0);
  });

  it("stops at a gap rather than counting every day ever", () => {
    const s = walkStreak(["2026-08-01", "2026-08-02", "2026-08-23", "2026-08-24"], TODAY);
    expect(s.current).toBe(2);
    expect(s.startedOn).toBe("2026-08-23");
  });

  it("does not care about order", () => {
    const s = walkStreak(["2026-08-24", "2026-08-22", "2026-08-23"], TODAY);
    expect(s.current).toBe(3);
    expect(s.startedOn).toBe("2026-08-22");
  });

  it("counts a repeated day once", () => {
    const s = walkStreak(["2026-08-23", "2026-08-23", "2026-08-24"], TODAY);
    expect(s.current).toBe(2);
  });

  it("walks across a month boundary", () => {
    const s = walkStreak(["2026-07-31", "2026-08-01", "2026-08-02"], "2026-08-02");
    expect(s.current).toBe(3);
    expect(s.startedOn).toBe("2026-07-31");
  });

  it("counts a single day opened today", () => {
    const s = walkStreak([TODAY], TODAY);
    expect(s).toEqual({
      current: 1,
      startedOn: TODAY,
      lastOpenedOn: TODAY,
      openedToday: true,
    });
  });
});

describe("streakLine", () => {
  it("says nothing at zero, rather than saying zero", () => {
    expect(streakLine(walkStreak([], "2026-08-24"))).toBeNull();
  });

  it("asks for today's pack when the run is at risk", () => {
    const line = streakLine(walkStreak(["2026-08-23"], "2026-08-24"));
    expect(line).toContain("Day 1");
    expect(line).toContain("keep it alive");
  });

  it("just reports the day once today is in", () => {
    const line = streakLine(walkStreak(["2026-08-24"], "2026-08-24"));
    expect(line).toContain("Day 1");
    expect(line).not.toContain("keep it alive");
  });
});
