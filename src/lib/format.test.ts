import { describe, expect, it, vi } from "vitest";
import {
  formatDay,
  formatTime,
  hueOf,
  initialsOf,
  newClientKey,
  newSeed,
  parseTime,
  seededRng,
  shuffle,
} from "./format";

describe("formatTime", () => {
  it.each([
    // An em dash for a missing time.
    [null, "—"],
    [undefined, "—"],
    [NaN, "—"],
    // And for a non-finite one. Analytics reduces a field of null times with
    // Math.min(...), which returns Infinity — and that used to print "NaN.NaN"
    // down the personal-bests list.
    [Infinity, "—"],
    [-Infinity, "—"],
    [0, "00.00"],
    // Seconds and hundredths padded below a minute.
    [1_230, "01.23"],
    [9_990, "09.99"],
    [59_990, "59.99"],
    // M:SS.hh from a minute on.
    [60_000, "1:00.00"],
    [63_450, "1:03.45"],
    [600_000, "10:00.00"],
    // No rolling minutes over into hours. A combine run is minutes long; an
    // hour-plus reading means something is wrong and should be visible, not
    // silently reformatted.
    [3_600_000, "60:00.00"],
    // Hundredths kept exact for values a float remainder gets wrong. 101_320
    // printed as 1:41.31 before: 101.32 - 101 is 0.31999999999999 in floating
    // point, so the hundredths floored one low and an admin's saved correction
    // looked like it had not saved.
    [101_320, "1:41.32"],
    [1_070, "01.07"],
    [15_350, "15.35"],
    [78_850, "1:18.85"],
    // Hundredths truncated rather than rounded: 1.239s must read 01.23, not
    // 01.24 — a displayed time should never be faster than the recorded one.
    [1_239, "01.23"],
    [1_999, "01.99"],
  ])("renders %s as %s", (ms, shown) => {
    expect(formatTime(ms)).toBe(shown);
  });

  it("round-trips through parseTime on the hundredth grid", () => {
    for (let ms = 0; ms <= 200_000; ms += 1_130) {
      const grid = Math.round(ms / 10) * 10;
      expect(parseTime(formatTime(grid))).toBe(grid);
    }
  });
});

describe("parseTime", () => {
  it.each([
    // The colon and plain-seconds forms.
    ["1:23.45", 83_450],
    ["83.45", 83_450],
    ["83", 83_000],
    ["1:23", 83_000],
    // The dotted keypad form, as minutes.seconds.fraction: the station boxes
    // open a numeric keypad with no colon key.
    ["1.38.25", 98_250],
    ["2.05.7", 125_700],
    // A colon-less seconds value past 99.
    ["98.25", 98_250],
    ["138.25", 138_250],
    // Pasted or autofilled values arrive with stray spaces around them.
    ["  1:23.45  ", 83_450],
    // 0, not null, for the zero forms. A zero penalty is legitimate; null would
    // read as "nothing entered" and 0 is falsy, so callers must compare against
    // null explicitly.
    ["0", 0],
    ["0:00", 0],
    ["0.00", 0],
  ])("reads %j as %i", (typed, ms) => {
    expect(parseTime(typed)).toBe(ms);
  });

  it.each([
    "",
    "   ",
    "abc",
    "1:2:3",
    "-5",
    ".5",
    // An explicit minutes part caps the seconds at 59.
    "1:60",
    "1:75.00",
    "1.75.00",
    "1.2.3.4",
  ])("refuses %j", (typed) => {
    expect(parseTime(typed)).toBeNull();
  });

  it("formats a long colon-less time back as minutes", () => {
    expect(formatTime(parseTime("138.25") ?? NaN)).toBe("2:18.25");
  });
});

describe("initialsOf", () => {
  it.each([
    // The first letter of the first two words, upper-cased, capped at two.
    ["Doug Weidensaul", "DW"],
    ["Mary Jane Watson Parker", "MJ"],
    ["Prince", "P"],
    ["doug weidensaul", "DW"],
    // Survives an empty string and stray whitespace.
    ["", ""],
    ["   ", ""],
    ["  Doug   Weidensaul  ", "DW"],
  ])("reads %j as %j", (name, initials) => {
    expect(initialsOf(name)).toBe(initials);
  });
});

describe("hueOf", () => {
  it("is deterministic", () => {
    expect(hueOf("alice")).toBe(hueOf("alice"));
  });

  it("stays inside the hue circle", () => {
    for (const seed of ["a", "alice", "", "🎉", "a-very-long-participant-identifier-0000"]) {
      const hue = hueOf(seed);
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThan(360);
      expect(Number.isInteger(hue)).toBe(true);
    }
  });

  it("separates different seeds", () => {
    expect(hueOf("alice")).not.toBe(hueOf("bob"));
  });
});

describe("seededRng", () => {
  it("replays the same sequence for the same seed", () => {
    const a = seededRng("2026-07-28");
    const b = seededRng("2026-07-28");
    const first = Array.from({ length: 10 }, () => a());
    const second = Array.from({ length: 10 }, () => b());
    expect(first).toEqual(second);
  });

  it("diverges for different seeds", () => {
    const a = Array.from({ length: 5 }, seededRng("seed-a"));
    const b = Array.from({ length: 5 }, seededRng("seed-b"));
    expect(a).not.toEqual(b);
  });

  it("produces values in [0, 1)", () => {
    const rng = seededRng("range-check");
    for (let i = 0; i < 500; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("does not immediately repeat itself", () => {
    const rng = seededRng("variety");
    const values = new Set(Array.from({ length: 50 }, () => rng()));
    expect(values.size).toBeGreaterThan(40);
  });
});

describe("shuffle", () => {
  const input = [1, 2, 3, 4, 5, 6, 7, 8];

  it("returns a permutation of the input", () => {
    const out = shuffle(input, seededRng("perm"));
    expect([...out].sort((a, b) => a - b)).toEqual(input);
  });

  it("does not mutate the input", () => {
    const original = [...input];
    shuffle(input, seededRng("no-mutate"));
    expect(input).toEqual(original);
  });

  it("is deterministic for a given seed — the league shares one pack", () => {
    const a = shuffle(input, seededRng("2026-07-28"));
    const b = shuffle(input, seededRng("2026-07-28"));
    expect(a).toEqual(b);
  });

  it("produces different orders for different seeds", () => {
    const a = shuffle(input, seededRng("monday"));
    const b = shuffle(input, seededRng("tuesday"));
    expect(a).not.toEqual(b);
  });

  it("handles empty and single-element arrays", () => {
    expect(shuffle([], seededRng("x"))).toEqual([]);
    expect(shuffle([9], seededRng("x"))).toEqual([9]);
  });

  it("touches every position over many runs — no fixed points by construction", () => {
    // A Fisher-Yates that starts the loop in the wrong place leaves index 0
    // pinned. Sampling many seeds catches that.
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) seen.add(shuffle(input, seededRng(`s${i}`))[0]);
    expect(seen.size).toBeGreaterThan(1);
  });

  it("defaults to Math.random", () => {
    const spy = vi.spyOn(Math, "random").mockReturnValue(0);
    shuffle(input);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("newSeed", () => {
  it("produces a non-empty, unique-ish string", () => {
    const seeds = new Set(Array.from({ length: 50 }, () => newSeed()));
    expect(seeds.size).toBeGreaterThan(45);
    for (const s of seeds) expect(s.length).toBeGreaterThan(8);
  });
});

describe("newClientKey", () => {
  it("returns 32 lowercase hex characters", () => {
    expect(newClientKey()).toMatch(/^[0-9a-f]{32}$/);
  });

  it("does not repeat", () => {
    const keys = new Set(Array.from({ length: 100 }, () => newClientKey()));
    expect(keys.size).toBe(100);
  });
});

describe("formatDay", () => {
  it.each([
    // As a person would say it, with no leading zero on the day.
    ["2026-07-28", "28 Jul"],
    ["2026-01-05", "5 Jan"],
    ["2026-12-31", "31 Dec"],
    // A time suffix is ignored, so a timestamp column formats too.
    ["2026-07-28T23:30:00Z", "28 Jul"],
    // Nothing rather than something wrong for a missing or unreadable day.
    // Secret pulls carry pulled_on from the database; a row that predates the
    // column arrives as null and used to render the literal word "null".
    [null, "—"],
    [undefined, "—"],
    ["", "—"],
    ["yesterday", "—"],
    ["2026-13-01", "—"],
  ])("reads %j as %j", (day, shown) => {
    expect(formatDay(day)).toBe(shown);
  });

  it("does not shift the day for a timezone", () => {
    // The whole reason this does not go through Date. `new Date("2026-07-28")`
    // is UTC midnight, and toLocaleDateString on it renders "27 Jul" for every
    // player west of Greenwich — including the league's own America/New_York.
    const tz = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
    try {
      expect(formatDay("2026-07-28")).toBe("28 Jul");
    } finally {
      // Not a plain reassignment: env values are coerced to strings, so when TZ
      // started out unset this would restore it as the literal "undefined" and
      // hand every later test in this worker a bogus zone.
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });
});
