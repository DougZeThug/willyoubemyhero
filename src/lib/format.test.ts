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
  it("renders an em dash for a missing time", () => {
    expect(formatTime(null)).toBe("—");
    expect(formatTime(undefined)).toBe("—");
    expect(formatTime(NaN)).toBe("—");
  });

  it("renders an em dash for a non-finite time", () => {
    // Analytics reduces a field of null times with Math.min(...), which returns
    // Infinity — and that used to print "NaN.NaN" down the personal-bests list.
    expect(formatTime(Infinity)).toBe("—");
    expect(formatTime(-Infinity)).toBe("—");
  });

  it("renders zero", () => {
    expect(formatTime(0)).toBe("00.00");
  });

  it("pads seconds and hundredths below a minute", () => {
    expect(formatTime(1_230)).toBe("01.23");
    expect(formatTime(9_990)).toBe("09.99");
    expect(formatTime(59_990)).toBe("59.99");
  });

  it("switches to M:SS.hh at a minute", () => {
    expect(formatTime(60_000)).toBe("1:00.00");
    expect(formatTime(63_450)).toBe("1:03.45");
    expect(formatTime(600_000)).toBe("10:00.00");
  });

  it("does not roll minutes over into hours", () => {
    // A combine run is minutes long; an hour-plus reading means something is
    // wrong and should be visible, not silently reformatted.
    expect(formatTime(3_600_000)).toBe("60:00.00");
  });

  it("keeps hundredths exact for values a float remainder gets wrong", () => {
    // 101_320 printed as 1:41.31 before this: 101.32 - 101 is 0.31999999999999
    // in floating point, so the hundredths floored one low and an admin's saved
    // correction looked like it had not saved.
    expect(formatTime(101_320)).toBe("1:41.32");
    expect(formatTime(1_070)).toBe("01.07");
    expect(formatTime(15_350)).toBe("15.35");
    expect(formatTime(78_850)).toBe("1:18.85");
  });

  it("round-trips through parseTime on the hundredth grid", () => {
    for (let ms = 0; ms <= 200_000; ms += 1_130) {
      const grid = Math.round(ms / 10) * 10;
      expect(parseTime(formatTime(grid))).toBe(grid);
    }
  });

  it("truncates hundredths rather than rounding", () => {
    // 1.239s must read 01.23, not 01.24 — a displayed time should never be
    // faster than the recorded one.
    expect(formatTime(1_239)).toBe("01.23");
    expect(formatTime(1_999)).toBe("01.99");
  });
});

describe("parseTime over a minute", () => {
  it("reads the dotted keypad form as minutes.seconds.fraction", () => {
    // The station boxes open a numeric keypad with no colon key.
    expect(parseTime("1.38.25")).toBe(98_250);
    expect(parseTime("2.05.7")).toBe(125_700);
  });

  it("allows a colon-less seconds value past 99", () => {
    expect(parseTime("98.25")).toBe(98_250);
    expect(parseTime("138.25")).toBe(138_250);
    expect(formatTime(parseTime("138.25")!)).toBe("2:18.25");
  });

  it("still rejects nonsense", () => {
    expect(parseTime("1.75.00")).toBeNull();
    expect(parseTime("1.2.3.4")).toBeNull();
    expect(parseTime("1:75.00")).toBeNull();
    expect(parseTime("abc")).toBeNull();
  });
});

describe("parseTime documented input forms", () => {
  it("accepts the colon and plain-seconds forms", () => {
    expect(parseTime("1:23.45")).toBe(83_450);
    expect(parseTime("83.45")).toBe(83_450);
    expect(parseTime("83")).toBe(83_000);
    expect(parseTime("1:23")).toBe(83_000);
  });

  it("trims whitespace and treats blank input as unreadable", () => {
    // Pasted or autofilled values arrive with stray spaces around them.
    expect(parseTime("  1:23.45  ")).toBe(83_450);
    expect(parseTime("")).toBeNull();
    expect(parseTime("   ")).toBeNull();
  });

  it("returns null for input it cannot read", () => {
    expect(parseTime("abc")).toBeNull();
    expect(parseTime("1:2:3")).toBeNull();
    expect(parseTime("-5")).toBeNull();
    expect(parseTime(".5")).toBeNull();
    // An explicit minutes part caps the seconds at 59.
    expect(parseTime("1:60")).toBeNull();
  });

  it("returns 0, not null, for zero forms", () => {
    // A zero penalty is legitimate; null would read as "nothing entered" and
    // 0 is falsy, so callers must compare against null explicitly.
    expect(parseTime("0")).toBe(0);
    expect(parseTime("0:00")).toBe(0);
    expect(parseTime("0.00")).toBe(0);
  });
});

describe("initialsOf", () => {
  it("takes the first letter of the first two words", () => {
    expect(initialsOf("Doug Weidensaul")).toBe("DW");
  });

  it("caps at two initials", () => {
    expect(initialsOf("Mary Jane Watson Parker")).toBe("MJ");
  });

  it("handles a single name", () => {
    expect(initialsOf("Prince")).toBe("P");
  });

  it("upper-cases", () => {
    expect(initialsOf("doug weidensaul")).toBe("DW");
  });

  it("survives an empty string and stray whitespace", () => {
    expect(initialsOf("")).toBe("");
    expect(initialsOf("   ")).toBe("");
    expect(initialsOf("  Doug   Weidensaul  ")).toBe("DW");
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
    for (let i = 0; i < 200; i++) seen.add(shuffle(input, seededRng(`s${i}`))[0]!);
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
  it("reads a stored day as a person would say it", () => {
    expect(formatDay("2026-07-28")).toBe("28 Jul");
  });

  it("drops the leading zero on the day but not the month name", () => {
    expect(formatDay("2026-01-05")).toBe("5 Jan");
    expect(formatDay("2026-12-31")).toBe("31 Dec");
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

  it("ignores a time suffix, so a timestamp column formats too", () => {
    expect(formatDay("2026-07-28T23:30:00Z")).toBe("28 Jul");
  });

  it("says nothing rather than something wrong for a missing or unreadable day", () => {
    // Secret pulls carry pulled_on from the database; a row that predates the
    // column arrives as null and used to render the literal word "null".
    expect(formatDay(null)).toBe("—");
    expect(formatDay(undefined)).toBe("—");
    expect(formatDay("")).toBe("—");
    expect(formatDay("yesterday")).toBe("—");
    expect(formatDay("2026-13-01")).toBe("—");
  });
});
