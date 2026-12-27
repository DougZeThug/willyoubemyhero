// How many of a card on the table the person looking already has. An offer never carries a secret's
// id, so it is found by name and set, and where that could be two cards nobody is told a number.
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useHeld } from "./use-held";
import type { TradeItemView } from "@/lib/trades";

const mine = vi.hoisted(() => ({ known: true, cards: [] as unknown[] }));
vi.mock("@/hooks/use-my-collection", () => ({
  // Ready all along: with the read failed, what the phone remembers is what it hands out.
  useMyCollection: () => ({ ready: true, statsKnown: mine.known, collection: { "ep-alice": { count: 3 } } }), // prettier-ignore
}));
vi.mock("@/hooks/use-daily-secret", () => ({
  useSecretActor: () => "m:me",
  useMySecrets: () => ({ data: { cards: mine.cards } }),
}));

const player = (id: string) => ({ kind: "roster", eventParticipantId: id }) as TradeItemView;
const secret = (name: string, collection: string | null, viewerOwns?: boolean) =>
  ({ kind: "secret", name, collection, viewerOwns }) as TradeItemView;
const held = () => renderHook(() => useHeld("e1", ["ep-alice"])).result.current;

beforeEach(() => {
  mine.known = true;
  mine.cards = [
    { name: "Pickles", collection: "pets", count: 2 },
    { name: "Twin", collection: "pets", count: 1 },
    { name: "Twin", collection: "bbq", count: 4 },
  ];
});

describe("useHeld", () => {
  it("counts a player's card, and none of one never packed", () => {
    expect(held()(player("ep-alice"))).toBe(3);
    expect(held()(player("ep-bob"))).toBe(0);
  });

  it("says nothing until the server has counted, whatever this phone remembers", () => {
    mine.known = false;
    expect(held()(player("ep-alice"))).toBeNull();
  });

  it("finds a secret by its name and set, and by name alone where a stall names no set", () => {
    expect(held()(secret("Pickles", "pets"))).toBe(2);
    expect(held()(secret("Pickles", null))).toBe(2);
    expect(held()(secret("Twin", "bbq"))).toBe(4);
  });

  it("will not guess between two cards of one name", () => {
    expect(held()(secret("Twin", null))).toBeNull();
  });

  it("believes the server that a card is not held", () => {
    expect(held()(secret("Pickles", "pets", false))).toBe(0);
  });
});
