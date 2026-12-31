// How many of a card on the table the person looking already has. An offer never carries a secret's
// id, so it is found by name and set, and where that could be two cards nobody is told a number.
// The league's record draws a card out of the same Vault, and nobody else's.
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFaceOf, useHeld, useMine } from "./use-held";
import type { TradeItemView, TradeSummaryItem } from "@/lib/trades";

const mine = vi.hoisted(() => ({ known: true, cards: [] as unknown[] }));
vi.mock("@/hooks/use-my-collection", () => ({
  // Ready all along: with the read failed, what the phone remembers is what it hands out.
  useMyCollection: () => ({ ready: true, statsKnown: mine.known, collection: { "ep-alice": { count: 3, edition: "silver" } } }), // prettier-ignore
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
    { id: "s-1", name: "Pickles", collection: "pets", count: 2, tier: "rare", artUrl: "pickles" },
    { id: "s-2", name: "Twin", collection: "pets", count: 1, tier: "common", artUrl: "twin-pets" },
    { id: "s-3", name: "Twin", collection: "bbq", count: 4, tier: "epic", artUrl: "twin-bbq" },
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

describe("useMine", () => {
  const best = (item: TradeItemView) =>
    renderHook(() => useMine("e1", ["ep-alice"])).result.current(item)?.best;

  it("knows the best copy next to the count", () => {
    expect(best(player("ep-alice"))).toBe("silver");
    expect(best(player("ep-bob"))).toBeNull();
    expect(best(secret("Pickles", "pets"))).toBe("rare");
    expect(best(secret("Pickles", "pets", false))).toBeNull();
  });

  it("has nothing to say of a name that is two cards", () => {
    expect(best(secret("Twin", null))).toBeUndefined();
  });
});

describe("useFaceOf", () => {
  const face = (item: TradeSummaryItem) => renderHook(() => useFaceOf()).result.current(item);

  it("shows a card the viewer has, by its id and by its name where the line has no id", () => {
    expect(face({ kind: "secret", secretCardId: "s-3", name: "Twin" })).toBe("twin-bbq");
    expect(face({ kind: "secret", name: "Pickles" })).toBe("pickles");
  });

  it("shows nothing of any other", () => {
    // The very name of one they have, on a card they have never seen.
    expect(face({ kind: "secret", secretCardId: "s-9", name: "Pickles" })).toBeNull();
    expect(face({ kind: "secret", name: "Twin" })).toBeNull();
    expect(face({ kind: "secret" })).toBeNull();
    expect(face({ kind: "roster", eventParticipantId: "ep-alice" })).toBeNull();
  });
});
