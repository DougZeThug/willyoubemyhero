// What a print's details say, and what they are careful not to. A rate is only ever printed with
// what it is the rate of.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CardWords, PrintDetails, rosterPrintFacts, secretPrintFacts } from "./print-details";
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

  it("counts the copies that look like this one, and does not say that the oldest is one", () => {
    const looks = ["rare", "mythic", "mythic"];
    render(<PrintDetails facts={secretPrintFacts({ ...secret, tier: "mythic", copies: 3, looks })} />); // prettier-ignore
    expect(lines()[1]).toEqual(["Yours", "2 of your 3 copies"]);
    expect(lines()[2]).toEqual(["Oldest copy pulled", "28 JulNot always the one shown here."]);
  });

  it("has nothing to add about the oldest of three that are all alike", () => {
    const looks = ["rare", "rare", "rare"];
    render(<PrintDetails facts={secretPrintFacts({ ...secret, tier: "rare", copies: 3, looks })} />); // prettier-ignore
    expect(lines()[1]).toEqual(["Yours", "3 copies"]);
    expect(lines()[2]).toEqual(["Oldest copy pulled", "28 Jul"]);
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

describe("CardWords", () => {
  const SAYS = [
    "The Pocket Money Kings. Intermediate. LC-02.",
    "Nap Readiness 97",
    "Snack Radius 88",
    "“Keep the change!” “We throw shade.”",
    "Scouting report: They arrive late and win anyway.",
    "Ask them about the gazebo.",
  ].join("\n");

  it("sets its line apart, the figures in a table and the rest as prose", () => {
    render(<CardWords text={SAYS} />);
    expect(screen.getByRole("blockquote")).toHaveTextContent(/^“Keep the change!”$/);
    expect(lines()).toEqual([
      ["Nap Readiness", "97"],
      ["Snack Radius", "88"],
    ]);
    expect(screen.getByText("Scouting report").nextElementSibling).toHaveTextContent(
      "They arrive late and win anyway.",
    );
  });

  it("is the same card to somebody who has it read out: every word once, and none of it hidden", () => {
    render(<CardWords text={SAYS} />);
    const drawer = screen.getByText("What the card says").closest("details")!;
    const said = drawer.querySelector("summary ~ *")!;
    expect(said.querySelector("[aria-hidden]")).toBeNull();
    for (const line of SAYS.replace("Scouting report: ", "").split("\n"))
      for (const word of line.split(" ")) expect(said.textContent).toContain(word);
    expect(said.textContent?.match(/Keep the change/g)).toHaveLength(1);
  });

  it("leaves a sentence a sentence", () => {
    render(<CardWords text="Lit at 11am. Still going at 11pm." />);
    expect(screen.getByText("Lit at 11am. Still going at 11pm.")).toBeInTheDocument();
    expect(screen.queryByRole("blockquote")).toBeNull();
  });
});
