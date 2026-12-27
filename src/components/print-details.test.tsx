// What a print's details say, and what they are careful not to. A rate is only ever printed with
// what it is the rate of.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PrintDetails, rosterPrintFacts, secretPrintFacts } from "./print-details";
import { SECRET_TIER_ORDER, secretTierOddsLabel } from "@/lib/secret-rarity";

const secret = { tier: "common", copies: 1, firstPulledOn: "2026-07-28", ownerCount: 22 };
const lines = () =>
  [...document.querySelectorAll("dl > div")].map((row) => [
    row.querySelector("dt")?.textContent,
    row.querySelector("dd")?.textContent,
  ]);

describe("PrintDetails", () => {
  it("is shut until it is asked for", () => {
    render(<PrintDetails facts={secretPrintFacts(secret)} />);
    expect(screen.getByText("Print details").closest("details")).not.toHaveAttribute("open");
  });

  it("says everything there is to say about a secret, and no set size", () => {
    render(<PrintDetails facts={secretPrintFacts(secret)} />);
    expect(lines().map(([term]) => term)).toEqual(["Level", "Yours", "Pulled", "In the league"]);
    expect(lines()[1]).toEqual(["Yours", "1 copy"]);
    expect(lines()[2]).toEqual(["Pulled", "28 Jul"]);
    expect(lines()[3]).toEqual(["In the league", "Held by 22 collectors"]);
  });

  it.each(SECRET_TIER_ORDER)("explains the rate of a %s, whatever it was rolled under", (tier) => {
    render(<PrintDetails facts={secretPrintFacts({ ...secret, tier })} />);
    const [, said] = lines()[0]!;
    expect(said).toContain(
      `Base chance of this level on a standard secret roll: ${secretTierOddsLabel(tier)}.`,
    );
    expect(said).toMatch(/guaranteed level has better odds/);
    expect(said).toMatch(/not the chance of drawing this card/);
  });

  it("leaves out what nobody could say rather than guessing at it", () => {
    render(
      <PrintDetails facts={secretPrintFacts({ ...secret, firstPulledOn: "", ownerCount: null })} />,
    );
    expect(lines().map(([term]) => term)).toEqual(["Level", "Yours"]);
  });

  it("says the same of a roster card's finish, a plain one included", () => {
    render(
      <PrintDetails facts={rosterPrintFacts({ edition: "gold", copies: 3, ownerCount: 1 })} />,
    );
    expect(lines()).toEqual([
      ["Print finish", expect.stringMatching(/^GoldBase chance of this finish .*: 3\.5%\./)],
      ["Yours", "3 copies"],
      ["In the league", "1 current holder"],
    ]);
    render(<PrintDetails facts={rosterPrintFacts({ edition: "standard", copies: 1 })} />);
    expect(lines()[3]?.[1]).toMatch(/^StandardBase chance of this finish .*: 70%\./);
  });
});
