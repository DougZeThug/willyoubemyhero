import { describe, expect, it, vi } from "vitest";
import { displayCards, pulledCards, pulledIdOf, standIdOf } from "./viewer-cards";
import { rarityStyle } from "@/lib/card-rarity";
import { LOCKED_EDITION } from "@/components/locked-card";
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
const pack = { bundle: null, art: undefined, eventBack: back, day: "2026-12-26" };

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
