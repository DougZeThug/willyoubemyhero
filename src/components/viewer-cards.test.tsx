import { describe, expect, it, vi } from "vitest";
import { displayCards, pulledCards, pulledIdOf, standIdOf } from "./viewer-cards";
import { rarityStyle } from "@/lib/card-rarity";
import { LOCKED_EDITION } from "@/components/locked-card";
import type { OwnedSecret } from "@/lib/secret-cards";
import type { StandSlot } from "@/lib/stand-view";
import { makeParticipant, uuid } from "@/test/fixtures";

vi.mock("@/components/card-back-panel", () => ({ CardBackPanel: () => null }));
vi.mock("@/components/secret-back-panel", () => ({ SecretBackPanel: () => null }));

const back = "/event-back.webp" as never;
const person = (id: string, name: string) =>
  makeParticipant({ id, participant: { id: uuid(), name, nickname: null } }) as never;
const pet = { id: "dog", name: "Pickles", flavour: null, foil: "rosette", borderFx: "none", collection: "pets", artUrl: "/dog.webp", backUrl: "/its-own-back.webp", tier: "rare" }; // prettier-ignore
const roster = (over: Partial<StandSlot> = {}): StandSlot => ({
  place: "pack:2026-12-26:1",
  slot: { kind: "roster", id: "ep-1", edition: "standard", heldBefore: 2, editionBefore: "gold" },
  rarity: rarityStyle("base"),
  edition: "standard",
  outcome: { kind: "spare" } as never,
  copies: 3,
  now: null,
  sellValue: null,
  ep: person("ep-1", "Alice"),
  ...over,
});
const secret: StandSlot = {
  ...roster(),
  place: "pack:2026-12-26:2",
  slot: { kind: "secret", id: "dog", card: pet, duplicate: false, tierBefore: null, completedCollection: null } as never, // prettier-ignore
  copies: 1,
  edition: null,
  ep: null,
};
const nobodys: OwnedSecret[] = [];
const pack = { bundle: null, art: undefined, eventBack: back, day: "2026-12-26", mine: nobodys };

describe("a pack's cards, held up", () => {
  it("are the prints that came out of it, on the day it was dealt", () => {
    const [alice, dog] = pulledCards([roster(), secret], pack);
    // They hold a gold one. This pack had a standard one in it, and that is what is shown.
    expect(alice).toMatchObject({ kind: "roster", name: "Alice", edition: "standard", copies: 3, pulledOn: "2026-12-26" }); // prettier-ignore
    expect(dog).toMatchObject({ kind: "secret", name: "Pickles", firstPulledOn: "2026-12-26" });
  });

  it("wear the event's back, secrets too", () => {
    expect(pulledCards([secret], pack)[0]).toMatchObject({ backUrl: back });
  });

  it("leave out a player who has left the roster, who has no name to show", () => {
    const gone = roster({ ep: null });
    expect(pulledCards([gone, secret], pack).map((card) => card.name)).toEqual(["Pickles"]);
    expect(pulledIdOf(gone)).toBeNull();
  });

  it("are told apart by their place in the pack, on the page and on the stage", () => {
    const places = ["pack:2026-12-26:1", "pack:2026-12-26:2"];
    expect([roster(), secret].map(pulledIdOf)).toEqual(places);
    expect(pulledCards([roster(), secret], pack).map(standIdOf)).toEqual(places);
  });

  it("say where that copy is and how many there are today, and not at the deal", () => {
    const [alice, dog] = pulledCards(
      [roster({ held: 1, now: "last" }), { ...secret, copies: 2, held: 1, now: "gone" }],
      pack,
    );
    expect(alice).toMatchObject({ copies: 1, now: "last" });
    // It was a rare one, and stays one, whatever is left of the print.
    expect(dog).toMatchObject({ copies: 1, now: "gone", tier: "rare" });
    // Nobody could say how many.
    expect(pulledCards([roster({ held: null, now: "unread" })], pack)[0]).toMatchObject({
      copies: 0,
    });
  });

  describe("and the words that are printed on them", () => {
    const words = { people: ["Dana", "KJ"], cardText: "Will fetch.\nWon’t give it back." };
    /** What they own: the best copy of the print, with its words, and one that is all art. */
    const best = { ...pet, ...words, tier: "mythic", count: 2, firstPulledOn: "2026-05-01", ownerCount: 4 }; // prettier-ignore
    const artOnly = { ...pet, id: "cat", name: "Biscuit", count: 1, firstPulledOn: "2026-05-01", ownerCount: 1 }; // prettier-ignore
    const own: typeof pack = { ...pack, mine: [artOnly, best] as never };
    const held = (now: StandSlot["now"]): StandSlot => ({ ...secret, copies: 2, held: 2, now });
    const said = (now: StandSlot["now"], from = own) => {
      const { people, cardText } = pulledCards([held(now)], from)[0] as Partial<typeof words>;
      return { people, cardText };
    };

    it.each([
      ["theirs", "held"],
      ["theirs by the last answer", "confirming"],
      ["promised in an offer", "offer"],
      ["up for sale", "market"],
      ["another finish by now", "changed"],
      ["a guest's own, which no list of spares knows", null],
    ] as const)("come with a copy that is %s", (_, now) => {
      expect(said(now)).toEqual(words);
    });

    it.each([
      ["has left", "gone"],
      ["is being asked after", "checking"],
      ["nobody could ask after", "unread"],
    ] as const)("stay away from a copy that %s", (_, now) => {
      expect(said(now)).toEqual({ people: undefined, cardText: undefined });
    });

    it("and from a print that is not on this collector's own list, or not yet", () => {
      expect(said("held", pack)).toEqual({ people: undefined, cardText: undefined });
      expect(said(null, { ...pack, mine: [artOnly] as never })).toEqual({ people: undefined, cardText: undefined }); // prettier-ignore
    });

    it("and are not made up for a card that is all art", () => {
      const cat: StandSlot = { ...held("held"), slot: { ...secret.slot, id: "cat", card: { ...pet, id: "cat" } } as never }; // prettier-ignore
      expect(pulledCards([cat], own)[0]).toMatchObject({ people: undefined, cardText: undefined });
    });

    it("are all that comes from there: the copy stays the one the pack dealt", () => {
      const [dog] = pulledCards([held("held")], own);
      expect(dog).toMatchObject({ tier: "rare", copies: 2, pulledOn: "2026-12-26", firstPulledOn: "2026-12-26", ownerCount: null, place: secret.place, now: "held" }); // prettier-ignore
    });
  });
});

describe("a display", () => {
  const shelf = {
    roster: [person("ep-1", "Alice"), person("ep-2", "Bob")],
    secrets: [{ ...pet, count: 1, firstPulledOn: "2026-12-26", ownerCount: 2 } as never],
    bundle: null,
    art: undefined,
    eventBack: back,
    rarities: new Map([["ep-1", rarityStyle("champion")]]),
    collected: { "ep-1": { count: 1, edition: "gold" } },
    completed: new Set<string>(),
  };

  it("stands in the order it was put up, and leaves out what nobody here holds", () => {
    const cards = displayCards(["s:dog", "p:ep-2", "p:ep-1", "s:never-found"], shelf);
    // Bob is on the roster and not in this vault: not on the stage, not even face down.
    expect(cards.map((card) => card.name)).toEqual(["Pickles", "Alice"]);
    expect(cards.some((card) => card.kind === "roster" && card.edition === LOCKED_EDITION)).toBe(false); // prettier-ignore
  });
});
