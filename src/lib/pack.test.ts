// The pack's client rules (Postgres composes it): where the ceremony is, what the vault says of a
// stored row, and the cue the nav and vault share.
import { describe, expect, it } from "vitest";
import {
  cardsLeft,
  copiesAfterSale,
  rosterHeldNow,
  secretHeldNow,
  nextLocalMidnight,
  nextPackLabel,
  packResetAt,
  packStage,
  packStep,
  packWaiting,
  sealedHead,
  TEAR,
  tearProgress,
  todaysStatus,
  todayPackState,
  type PackStatus,
} from "./pack";

describe("packWaiting", () => {
  const status = (over: Partial<PackStatus> = {}): PackStatus => ({
    claimed: true,
    day: "2026-09-08",
    openedToday: false,
    dealable: true,
    secretsOwned: 0,
    resetsAt: "2026-09-09T04:00:00Z",
    ...over,
  });

  it("says yes while today's pack is sealed", () => {
    expect(packWaiting(status())).toBe(true);
  });

  it("says no once it has been opened", () => {
    expect(packWaiting(status({ openedToday: true }))).toBe(false);
  });

  it("says no to a device the server does not know", () => {
    expect(packWaiting(status({ claimed: false }))).toBe(false);
    expect(packWaiting(undefined)).toBe(false);
    expect(packWaiting(null)).toBe(false);
  });

  it("says no on a day with nothing to deal", () => {
    // An empty pool writes no row and spends no day; without this the cue promised a pack with
    // nothing to deal.
    expect(packWaiting(status({ dealable: false }))).toBe(false);
  });

  it("says no to a server too old to answer the question", () => {
    // A missing key is the safe way to be wrong: no cue, rather than one
    // pointing at nothing.
    const { dealable: _drop, ...older } = status();
    expect(packWaiting(older as PackStatus)).toBe(false);
  });
});

describe("packStage", () => {
  const at = (cursor: number) => packStage({ torn: true, opening: false, packSize: 3, cursor });

  it("is sealed until the wrapper comes off", () => {
    expect(packStage({ torn: false, opening: false, packSize: 3, cursor: 0 })).toBe("sealed");
  });

  it("plays the opening ceremony before handing over to the stand", () => {
    expect(packStage({ torn: true, opening: true, packSize: 3, cursor: 0 })).toBe("opening");
  });

  // The day tick re-seals a tab left open past midnight; the old ceremony must not hold the screen.
  it("never opens a pack that is no longer torn", () => {
    expect(packStage({ torn: false, opening: true, packSize: 3, cursor: 0 })).toBe("sealed");
  });

  it("hands to the stand the moment the ceremony ends", () => {
    expect(at(0)).toBe("revealing");
  });

  it("keeps the stand while there are cards left to turn", () => {
    expect(at(1)).toBe("revealing");
    expect(at(2)).toBe("revealing");
  });

  it("hands over to the columns once the user walks off the end", () => {
    expect(at(3)).toBe("complete");
  });

  it("gives a secret no step of its own — it is a slot like any other", () => {
    // Three slots, whatever kind they are. There is no fourth step to park on.
    expect(packStage({ torn: true, opening: false, packSize: 3, cursor: 3 })).toBe("complete");
  });
});

describe("tearProgress", () => {
  // The old handler compared absolute position to the pack's edge, so a motionless tap opened it.
  it("is zero for a press that has not moved", () => {
    expect(tearProgress(100, 100, 300)).toBe(0);
  });

  it("measures travel, not position", () => {
    const width = 300;
    // Same finishing point, different starting points, different progress.
    expect(tearProgress(100, 200, width)).toBeGreaterThan(tearProgress(180, 200, width));
  });

  it("reaches 1 at the full span and clamps beyond it", () => {
    expect(tearProgress(0, 300 * TEAR.span, 300)).toBeCloseTo(1);
    expect(tearProgress(0, 9999, 300)).toBe(1);
  });

  it("clamps a backwards drag to zero rather than going negative", () => {
    expect(tearProgress(200, 50, 300)).toBe(0);
  });

  it("survives a zero-width pack instead of dividing by it", () => {
    expect(tearProgress(0, 50, 0)).toBe(0);
  });
});

describe("cardsLeft", () => {
  it("counts the slots still face-down, whatever kind they are", () => {
    expect(cardsLeft({ slots: 3, revealed: 1 })).toBe(2);
    expect(cardsLeft({ slots: 3, revealed: 3 })).toBe(0);
  });

  it("never goes negative on a row that revealed more than it dealt", () => {
    expect(cardsLeft({ slots: 2, revealed: 5 })).toBe(0);
  });
});

describe("todayPackState", () => {
  const cards = [
    { kind: "roster", id: "a" },
    { kind: "secret", id: "s" },
    { kind: "roster", id: "c" },
  ];
  const row = { dayKey: "2026-09-04", cards, revealed: [], cursor: 0, identity: "d:1" };
  const args = { row, dayKey: "2026-09-04", identity: "d:1" };

  it("is sealed with no row at all", () => {
    expect(todayPackState({ ...args, row: null })).toEqual({ state: "sealed" });
  });

  it("is sealed once the day has turned", () => {
    expect(todayPackState({ ...args, dayKey: "2026-09-05" })).toEqual({ state: "sealed" });
  });

  it("is sealed for whoever picked the phone up next", () => {
    // Packs are per-person, and a handset changes hands in this league.
    expect(todayPackState({ ...args, identity: "m:p-alice" })).toEqual({ state: "sealed" });
  });

  it("treats a row with no identity as this device's", () => {
    // Written before per-person packs. Calling it somebody else's would take the
    // cards off the screen of anybody mid-reveal on the day this ships.
    const legacy = { dayKey: "2026-09-04", cards: cards.slice(0, 2), revealed: [0], cursor: 1 };
    expect(todayPackState({ ...args, row: legacy })).toEqual({ state: "torn", left: 1 });
  });

  it("is sealed for a row written before the server dealt packs", () => {
    // Such a row has ids and no `cards`. It is not today's pack: the pack screen
    // asks the server, which either resumes or deals over it.
    const old = { dayKey: "2026-09-04", revealed: [0, 1, 2], cursor: 3, identity: "d:1" };
    expect(todayPackState({ ...args, row: old })).toEqual({ state: "sealed" });
  });

  it("is torn while cards are still face-down, secret or not", () => {
    expect(todayPackState({ ...args, row: { ...row, revealed: [0] } })).toEqual({
      state: "torn",
      left: 2,
    });
  });

  it("is done once the whole pack is turned", () => {
    expect(todayPackState({ ...args, row: { ...row, revealed: [0, 1, 2], cursor: 3 } })).toEqual({
      state: "done",
    });
  });

  it("is done for a row that dealt nothing", () => {
    // The server had nothing to deal and said so; there is nothing to open.
    expect(todayPackState({ ...args, row: { ...row, cards: [] } })).toEqual({ state: "done" });
  });
});

describe("nextPackLabel", () => {
  const now = Date.parse("2026-09-04T18:00:00Z");

  it("rounds hours UP, so the clock never breaks the promise it printed", () => {
    expect(nextPackLabel("2026-09-04T23:50:00Z", now)).toBe("Next pack in 6h");
  });

  it("drops to minutes inside the last hour", () => {
    expect(nextPackLabel("2026-09-04T18:12:00Z", now)).toBe("Next pack in 12m");
  });

  it("never says zero minutes", () => {
    expect(nextPackLabel("2026-09-04T18:00:20Z", now)).toBe("Next pack in 1m");
  });

  it("says so once the instant has passed", () => {
    expect(nextPackLabel("2026-09-04T17:00:00Z", now)).toBe("Next pack any moment now");
  });

  it("falls back to tomorrow when nobody has told us", () => {
    // Every device with no actor: the server tells a stranger nothing.
    expect(nextPackLabel(null, now)).toBe("Next pack tomorrow");
    expect(nextPackLabel("not a date", now)).toBe("Next pack tomorrow");
  });
});

describe("nextLocalMidnight", () => {
  it("is the next midnight where the phone is standing", () => {
    const now = new Date(2026, 8, 4, 18, 30).getTime();
    const at = new Date(nextLocalMidnight(now));
    expect(at.getFullYear()).toBe(2026);
    expect(at.getMonth()).toBe(8);
    expect(at.getDate()).toBe(5);
    expect(at.getHours()).toBe(0);
    expect(at.getMinutes()).toBe(0);
  });

  it("rolls the month rather than landing on the 32nd", () => {
    const at = new Date(nextLocalMidnight(new Date(2026, 8, 30, 23, 59).getTime()));
    expect(at.getMonth()).toBe(9);
    expect(at.getDate()).toBe(1);
  });
});

describe("packResetAt", () => {
  const now = new Date(2026, 8, 4, 18, 30).getTime();

  it("trusts the server's reset over this phone's midnight", () => {
    const league = "2026-09-05T04:00:00.000Z";
    expect(packResetAt(league, now)).toBe(league);
  });

  it("falls back to the phone's next midnight when the server has not answered", () => {
    expect(packResetAt(null, now)).toBe(nextLocalMidnight(now));
    expect(packResetAt(undefined, now)).toBe(nextLocalMidnight(now));
  });
});

describe("secretHeldNow", () => {
  const cards = [{ id: "sec-1", count: 2 }];

  it("reads the settled count for the card", () => {
    expect(secretHeldNow({ cards, slotId: "sec-1", fetching: false })).toBe(2);
  });

  it("says nothing while the query is loading or refetching", () => {
    // The cached answer may predate the deal or the sale that followed it.
    expect(secretHeldNow({ cards: undefined, slotId: "sec-1", fetching: false })).toBeNull();
    expect(secretHeldNow({ cards, slotId: "sec-1", fetching: true })).toBeNull();
  });

  it("says nothing after a failed refetch left an older answer in the cache", () => {
    expect(secretHeldNow({ cards, slotId: "sec-1", fetching: false, errored: true })).toBeNull();
  });

  it("lets a settled answer lower the count, down to a card no longer held", () => {
    // The refocus refetch after a sale or a trade elsewhere. A floor here would keep
    // quoting a copy the vault has already lost.
    expect(secretHeldNow({ cards: [{ id: "sec-1", count: 1 }], slotId: "sec-1", fetching: false })).toBe(1); // prettier-ignore
    expect(secretHeldNow({ cards: [], slotId: "sec-1", fetching: false })).toBe(0);
  });
});

describe("rosterHeldNow", () => {
  const copy = (eventParticipantId: string) => ({ eventParticipantId });
  const spares = { ownedRoster: [copy("ep-1"), copy("ep-1"), copy("ep-2")] };

  it("counts every copy of the card, whatever its finish", () => {
    expect(rosterHeldNow({ spares, slotId: "ep-1", fetching: false })).toBe(2);
    expect(rosterHeldNow({ spares, slotId: "ep-2", fetching: false })).toBe(1);
  });

  it("says nothing while the list is loading, refetching or failed", () => {
    // Same rule as the secrets: the cached list may predate a deal, a sale or a
    // trade, and quoting it is quoting a count the vault no longer has.
    expect(rosterHeldNow({ spares: undefined, slotId: "ep-1", fetching: false })).toBeNull();
    expect(rosterHeldNow({ spares, slotId: "ep-1", fetching: true })).toBeNull();
    expect(rosterHeldNow({ spares, slotId: "ep-1", fetching: false, errored: true })).toBeNull();
  });

  it("reads a card the list no longer names as none held", () => {
    expect(rosterHeldNow({ spares, slotId: "ep-9", fetching: false })).toBe(0);
    expect(rosterHeldNow({ spares: { ownedRoster: [] }, slotId: "ep-1", fetching: false })).toBe(0);
  });
});

describe("copiesAfterSale", () => {
  it("quotes the vault, not the pull, once the vault has moved", () => {
    // Dealt as a duplicate (ribbon says two), then the other copy was traded away:
    // selling this one leaves nothing, and the dialog must not say "still have 1".
    expect(copiesAfterSale({ copies: 2, held: 1 })).toBe(0);
    expect(copiesAfterSale({ copies: 2, held: 3 })).toBe(2);
  });

  it("falls back to the recorded count only when the slot has no live holding at all", () => {
    // A slot with no live source (a guest's, or one already sold) carries no `held`:
    // its count at the deal is the one to use.
    expect(copiesAfterSale({ copies: 3 })).toBe(2);
    expect(copiesAfterSale({ copies: null })).toBeNull();
  });

  it("leaves an unknown live holding unknown instead of quoting the ribbon's floor", () => {
    // Unknown holdings: "You'll still have 1" of a single copy is the overquote this removes.
    expect(copiesAfterSale({ copies: 2, held: null })).toBeNull();
  });

  it("never goes below none", () => {
    expect(copiesAfterSale({ copies: 2, held: 0 })).toBe(0);
  });
});

describe("what today's pack is good for, on every button that points at it", () => {
  const TODAY = "2026-09-08";
  const status = (over: Partial<PackStatus> = {}): PackStatus => ({
    claimed: true,
    day: TODAY,
    openedToday: false,
    dealable: true,
    secretsOwned: 0,
    resetsAt: "2026-09-09T04:00:00Z",
    ...over,
  });
  const sealed = { state: "sealed", left: 0 } as const;
  const torn = { state: "torn", left: 2 } as const;
  const done = { state: "done", left: 0 } as const;
  const loading = { state: "loading", left: 0 } as const;

  it.each([
    ["this phone's row is still being read", loading, status(), false, { kind: "checking" }],
    ["the server has not answered yet", sealed, undefined, true, { kind: "checking" }],
    ["it is sealed and there is something in it", sealed, status(), false, { kind: "open" }],
    [
      "it is torn, with cards still face down",
      torn,
      status({ openedToday: true }),
      false,
      { kind: "finish", left: 2 },
    ],
    [
      "it was finished here",
      done,
      status({ openedToday: true }),
      false,
      { kind: "spent", elsewhere: false },
    ],
    [
      "it was opened on another phone",
      sealed,
      status({ openedToday: true }),
      false,
      { kind: "spent", elsewhere: true },
    ],
    ["there is nothing to deal", sealed, status({ dealable: false }), false, { kind: "none" }],
    [
      "today's pack has a name of its own",
      sealed,
      status({ packSize: 5, title: "Happy New Year" }),
      false,
      { kind: "open", title: "Happy New Year" },
    ],
    [
      "the cards in today's pack are not out yet",
      sealed,
      status({ dealable: false, opensAt: "2026-09-08T04:01:00Z", title: "Happy New Year" }),
      false,
      { kind: "early", opensAt: "2026-09-08T04:01:00Z" },
    ],
    [
      "nobody can say when today's pack will be ready",
      sealed,
      status({ dealable: false, held: true, title: "Happy New Year" }),
      false,
      { kind: "early", opensAt: null },
    ],
    // Nobody to ask about: a phone that has never pulled anything has its first pack waiting.
    ["nobody has pulled anything on this phone", sealed, undefined, false, { kind: "open" }],
    [
      "the server does not know this phone",
      sealed,
      status({ claimed: false, day: null, dealable: false }),
      false,
      { kind: "open" },
    ],
    // The row rolled over at midnight and the answer did not.
    [
      "the answer is yesterday's, and a new one is coming",
      sealed,
      status({ day: "2026-09-07", openedToday: true }),
      true,
      { kind: "checking" },
    ],
    [
      "the answer is yesterday's and that is all there is",
      sealed,
      status({ day: "2026-09-07", openedToday: true }),
      false,
      { kind: "open" },
    ],
  ] as const)("when %s", (_, progress, answer, asking, step) => {
    // prettier-ignore
    expect(packStep({ progress, status: answer, asking, today: TODAY })).toEqual(step);
  });
});

describe("todaysStatus", () => {
  const says = (day: string | null) => ({
    claimed: day !== null,
    day,
    openedToday: false,
    dealable: true,
    secretsOwned: 0,
    resetsAt: null,
  });
  it.each([
    ["today's", "2027-01-01", true],
    ["one from before midnight", "2026-12-31", false],
    // Torn two seconds after midnight, before this phone's own day has turned: what the server
    // says about the new day is what the screen has to say.
    ["one the phone has not caught up with", "2027-01-02", true],
    ["one about nobody", null, true],
  ])("takes %s answer: %s", (_, day, holds) => {
    const status = says(day);
    expect(todaysStatus(status, "2027-01-01")).toBe(holds ? status : null);
  });
});

describe("sealedHead", () => {
  const special = {
    claimed: true,
    day: "2027-01-01",
    openedToday: false,
    dealable: true,
    secretsOwned: 0,
    resetsAt: null,
    packSize: 5,
    title: "Happy New Year",
    line: "Five cards, today only.",
  };

  it.each([
    ["invites a tear", { kind: "open" }, null, "Ready to rip?", /one's yours/],
    ["lets a special pack speak for itself", { kind: "open" }, special, "Happy New Year", /today only/], // prettier-ignore
    ["says when it opens, and not what for", { kind: "early", opensAt: "2027-01-01T05:01:00Z" }, special, "Almost time", /^Today's pack opens at 12:01 AM\.$/], // prettier-ignore
    ["calls it delayed, and nothing lost, when nobody can say when", { kind: "early", opensAt: null }, special, "Today's pack is delayed", /^Your draw is safe\. We'll keep checking here\.$/], // prettier-ignore
    ["does not invite a tear with nothing inside", { kind: "none" }, null, "Nothing to rip yet", /One pack a day/], // prettier-ignore
    // A special pack is one pack too: its name would invite a second.
    ["says it is spent, special or not", { kind: "spent", elsewhere: true }, special, "Already opened", /same cards/], // prettier-ignore
  ] as const)("%s", (_, step, status, title, line) => {
    const head = sealedHead(step, status);
    expect(head.title).toBe(title);
    expect(head.line).toMatch(line);
  });
});
