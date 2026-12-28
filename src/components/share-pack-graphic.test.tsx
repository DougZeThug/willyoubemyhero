// The share image is the pack as dealt; secrets can be anywhere, two or three of them, and none
// dropped.
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { SharePack, type SharePackCard } from "./share-pack-graphic";

const roster = (name: string): SharePackCard => ({
  id: name,
  name,
  rarityLabel: "Base",
  rarityColor: "#fff",
});
const secret = (name: string, set?: string): SharePackCard => ({
  id: name,
  name,
  rarityLabel: "Secret",
  rarityColor: "#f0f",
  secret: true,
  set,
});

const draw = (cards: SharePackCard[], progress = { collected: 3, total: 13 }) =>
  render(<SharePack data={{ eventYear: 2026, cards, progress }} />);

describe("SharePack", () => {
  it("shows a roster-only pack without a secret heading", () => {
    draw([roster("Beta"), roster("Gamma"), roster("Delta")]);
    for (const name of ["Beta", "Gamma", "Delta"]) expect(screen.getByText(name)).toBeTruthy();
    expect(screen.queryByText(/one more card|secret cards/i)).toBeNull();
  });

  it("shows the one secret a pack holds", () => {
    draw([roster("Beta"), secret("Alpha"), roster("Gamma")]);
    for (const name of ["Alpha", "Beta", "Gamma"]) expect(screen.getByText(name)).toBeTruthy();
    expect(screen.getByText(/one more card/i)).toBeTruthy();
  });

  it("does not call a secret one more when there is nothing else in the picture", () => {
    const { unmount } = draw([secret("Alpha", "Pets")]);
    expect(screen.getByText("Pets")).toBeTruthy();
    expect(screen.queryByText(/one more card/i)).toBeNull();
    unmount();
    // Out of no set at all.
    draw([secret("Alpha")]);
    expect(screen.getByText("Secret Card")).toBeTruthy();
  });

  it("shows every secret when a pack holds two", () => {
    draw([secret("Alpha"), roster("Beta"), secret("Delta")]);
    for (const name of ["Alpha", "Beta", "Delta"]) expect(screen.getByText(name)).toBeTruthy();
  });

  it("shows every secret when the whole pack is secrets", () => {
    draw([secret("Alpha"), secret("Beta"), secret("Gamma")]);
    for (const name of ["Alpha", "Beta", "Gamma"]) expect(screen.getByText(name)).toBeTruthy();
  });

  it("shows all five of a special day's pack", () => {
    const names = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"];
    draw(names.map((name) => secret(name)));
    for (const name of names) expect(screen.getByText(name)).toBeTruthy();
  });

  it("puts the roster count under roster cards, and under nothing else", () => {
    const { unmount } = draw([roster("Beta"), secret("Alpha")]);
    expect(screen.getByText("Roster progress")).toBeTruthy();
    unmount();
    draw([secret("Alpha"), secret("Beta"), secret("Gamma")], { collected: 0, total: 18 });
    expect(screen.queryByText("Roster progress")).toBeNull();
    expect(document.body.textContent).not.toContain("/ 18");
  });

  // jsdom cannot measure, so pin the styles the budget derives from: two-line names, line-height 1.
  it("clamps a long name to two lines so it cannot push the counter off the canvas", () => {
    draw([roster("Bartholomew-Featherstonehaugh"), secret("Alpha Beta Gamma Delta"), roster("C")]);
    const name = screen.getByText("Bartholomew-Featherstonehaugh");
    // Compared as a number: jsdom 31 serialises 58.800000000000004px as 58.8px,
    // and the float noise was never what this test is about.
    expect(parseFloat(name.style.maxHeight)).toBeCloseTo(2 * 28 * 1.05, 5);
    expect(name.style.maxHeight).toMatch(/px$/);
    expect(name.style.overflow).toBe("hidden");
    expect(name.style.overflowWrap).toBe("anywhere");
    expect(screen.getByText("Alpha Beta Gamma Delta").style.maxHeight).toBe(`${2 * 34 * 1.05}px`);
  });

  it("sets line-height 1 on the rarity labels and the counter, as the budget assumes", () => {
    draw([roster("Beta"), secret("Alpha")]);
    expect(screen.getByText("Base").style.lineHeight).toBe("1");
    expect(screen.getByText("Secret").style.lineHeight).toBe("1");
    expect(
      screen.getByText((_, el) => el?.textContent === "3 / 13" && el.children.length === 0).style
        .lineHeight,
    ).toBe("1");
  });
});
