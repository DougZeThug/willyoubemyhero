import { describe, expect, it } from "vitest";
import { promiseLine } from "./party";

describe("promiseLine", () => {
  const said = (day: string, cards: number, promised: number) =>
    promiseLine({ day, cards, promised }, "2026-12-31");

  it("is as sure as the day is set up to be, and no surer", () => {
    expect(said("2026-12-31", 5, 1)).toBe("Today's pack holds five cards, and at least one of them is from the party."); // prettier-ignore
    expect(said("2027-01-01", 5, 3)).toBe("Tomorrow's pack holds five cards, and at least three of them are from the party."); // prettier-ignore
    expect(said("2027-01-01", 4, 4)).toBe("Tomorrow's pack holds four cards, and all of them are from the party."); // prettier-ignore
    expect(said("2027-01-02", 1, 1)).toBe("The pack on 2 Jan holds one card, and it is from the party."); // prettier-ignore
  });
});
