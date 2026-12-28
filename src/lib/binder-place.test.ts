// What the vault remembers about itself while a card's page is up, who may have it back, and that
// none of it is written down anywhere.
import type { MouseEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backToBinder, keepPlace, placeHere } from "./binder-place";

const PLACE = { searching: true, query: "Dewalt", searchId: "s1", shuffleSeed: "s1" };
const at = (key: string, index: number, more: object = {}) =>
  history.replaceState({ __TSR_key: key, __TSR_index: index, ...more }, "", "/players");
/** A card's page that was opened from a binder carries the order it was opened in. */
const onCard = (index: number) => at("card", index, { binder: ["a", "b"] });

const click = (over: Partial<MouseEvent> = {}) =>
  ({ button: 0, preventDefault: vi.fn(), defaultPrevented: false, ...over }) as unknown as MouseEvent; // prettier-ignore

beforeEach(() => {
  history.go = vi.fn();
  at("vault", 3);
  keepPlace("m:me", PLACE);
});
afterEach(() => {
  delete (history as Partial<History>).go;
  history.replaceState(null, "", "/");
});

describe("the vault's place", () => {
  it("is there again on the entry it was left on, for whoever left it", () => {
    onCard(4);
    expect(placeHere("m:me")).toBeNull();
    at("vault", 3);
    expect(placeHere("m:me")).toEqual(PLACE);
  });

  it("is the same place with a card held up over it, or its details, from any page after those", () => {
    at("details", 5, { quietStage: true, quietDetails: true });
    expect(placeHere("m:me")).toEqual(PLACE);
    // The vault that has just come back writes it down again from up there.
    keepPlace("m:me", PLACE);
    at("vault", 3);
    expect(placeHere("m:me")).toEqual(PLACE);
    // A stage under the vault it was left in belongs to an older one.
    at("older", 2, { quietStage: true });
    expect(placeHere("m:me")).toBeNull();
  });

  it("is not for the next person on this phone, nor for a vault opened afresh", () => {
    expect(placeHere("m:somebody-else")).toBeNull();
    expect(placeHere(null)).toBeNull();
    at("another-vault", 5);
    expect(placeHere("m:me")).toBeNull();
  });

  it("is written nowhere a name could be read from", () => {
    const written = [location.href, JSON.stringify(history.state), JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })]; // prettier-ignore
    expect(written.join()).not.toContain("Dewalt");
  });
});

describe("a link that says Vault", () => {
  it("goes back to the one the card was tapped in, however many cards ago", () => {
    onCard(6);
    const e = click();
    backToBinder(e);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(history.go).toHaveBeenCalledWith(-3);
  });

  it.each([
    ["the card came from anywhere but a binder", () => at("card", 4), {}],
    ["the vault is ahead of it, not behind", () => onCard(2), {}],
    ["it is opened in a new tab", () => onCard(4), { metaKey: true }],
    ["it is opened with the middle button", () => onCard(4), { button: 1 }],
  ])("is a plain link when %s", (_, stand, over) => {
    stand();
    const e = click(over);
    backToBinder(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(history.go).not.toHaveBeenCalled();
  });
});
