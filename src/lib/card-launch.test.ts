// The launch in words. Everything here is the league's clock, on a phone set to any other.
import { describe, expect, it } from "vitest";
import { dayLabel, isOut, launchLabel, newYorkField } from "./card-launch";

/** 12:01 AM in New York on January 1, 2027. */
const LAUNCH = "2027-01-01T05:01:00+00:00";

describe("the launch time", () => {
  it("reads as New York's, with the day it falls on there", () => {
    expect(launchLabel(LAUNCH)).toBe("January 1, 2027 at 12:01 AM");
    // Already the 1st in London, still the 31st here.
    expect(launchLabel("2027-01-01T04:59:00Z")).toBe("December 31, 2026 at 11:59 PM");
  });

  it("fills a date-and-time field with that same wall clock", () => {
    expect(newYorkField(LAUNCH)).toBe("2027-01-01T00:01");
    // In summer time too, which is an hour off.
    expect(newYorkField("2027-07-01T04:01:00Z")).toBe("2027-07-01T00:01");
  });

  it("names a league day without moving it", () => {
    expect(dayLabel("2027-01-01")).toBe("January 1");
  });
});

describe("isOut", () => {
  const at = Date.parse(LAUNCH);
  it.each([
    ["a card that never had to wait", null, at, true],
    ["a card from before there were launches", undefined, at, true],
    ["a waiting card, the moment before", LAUNCH, at - 1, false],
    ["a waiting card, on the second", LAUNCH, at, true],
  ] as const)("%s", (_, goesLiveAt, now, out) => {
    expect(isOut(goesLiveAt, now)).toBe(out);
  });
});
