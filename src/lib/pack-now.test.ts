// What can be done with a card on a receipt is about the very copy that was dealt.
import { describe, expect, it } from "vitest";
import { copiesNow, copyNow, dealtAs, tradeOf, type HeldCopies } from "./pack-now";
import type { PackRosterSlot, PackSecretSlot } from "./pack";
import type { RosterSpare, SecretSpare } from "./trades";

const DAY = "2026-12-31";
const NEXT = "2027-01-01";

const secret = (over: Partial<PackSecretSlot> = {}): PackSecretSlot => ({
  kind: "secret",
  id: "pickles",
  pullId: "pull-dealt",
  card: { id: "pickles", tier: "common" } as never,
  duplicate: true,
  tierBefore: "rare",
  completedCollection: null,
  ...over,
});
const roster = (over: Partial<PackRosterSlot> = {}): PackRosterSlot => ({
  kind: "roster",
  id: "ep-1",
  edition: "gold",
  heldBefore: 1,
  editionBefore: "standard",
  ...over,
});
const pull = (pullId: string, tier = "common", over: Partial<SecretSpare> = {}) =>
  ({ pullId, cardId: "pickles", tier, ...over }) as SecretSpare;
const copy = (copyId: string, over: Partial<RosterSpare> = {}) =>
  ({ copyId, eventParticipantId: "ep-1", edition: "gold", assertedBy: "server", ...over }) as RosterSpare; // prettier-ignore
const older = copy("older", { edition: "standard" });
const dealt = (over: Partial<RosterSpare> = {}) => copy("dealt", { pulledOn: DAY, ...over });

const answer = (secrets: SecretSpare[], ownedRoster: RosterSpare[] = [], over = {}): HeldCopies => ({ data: { secrets, ownedRoster }, fetching: false, errored: false, ...over }); // prettier-ignore
const now = (slot: PackSecretSlot | PackRosterSlot, held: HeldCopies) => copyNow(slot, DAY, held);

describe("a secret on a receipt", () => {
  it.each<[string, SecretSpare[], ReturnType<typeof copyNow>]>([
    ["is held by its own pull", [pull("pull-dealt"), pull("other", "mythic")], "held"],
    // Any copy of a secret can go. The question before the sale says that it is the last.
    ["can be sold as the last one there is", [pull("pull-dealt")], "held"],
    ["is gone when an older one at another level is what is left", [pull("other", "rare")], "gone"],
    ["is gone when another at the very same level has come since", [pull("newer")], "gone"],
    ["is gone from an empty vault", [], "gone"],
    ["is in an offer", [pull("pull-dealt", "common", { committed: "offer" })], "offer"],
    ["is up for sale", [pull("pull-dealt", "common", { committed: "market" })], "market"],
    ["is another level than the one that was quoted", [pull("pull-dealt", "epic")], "changed"],
  ])("%s", (_, held, says) => {
    expect(now(secret(), answer(held))).toBe(says);
  });
});

describe("a player card on a receipt", () => {
  it.each<[string, RosterSpare[], ReturnType<typeof copyNow>]>([
    ["is held by the copy pulled that day", [dealt(), older], "held"],
    ["is gone when only the older copies are left", [older, copy("two")], "gone"],
    ["is gone when the one there is was pulled on another day", [older, copy("new", { pulledOn: NEXT })], "gone"], // prettier-ignore
    ["always stays behind as the only one", [dealt()], "last"],
    ["is in an offer", [dealt({ committed: "offer" }), older], "offer"],
    ["has another finish by now", [dealt({ edition: "silver" }), older], "changed"],
    ["has a finish no server decided", [dealt({ assertedBy: "client" }), older], "changed"],
  ])("%s", (_, held, says) => {
    expect(now(roster(), answer([], held))).toBe(says);
  });
});

describe("before anybody has said", () => {
  it("is neither here nor gone", () => {
    expect(now(secret(), { data: undefined, fetching: true, errored: false })).toBe("checking");
    // The answer in hand may be from before this pack.
    expect(now(secret(), answer([], [], { fetching: true }))).toBe("checking");
    expect(now(secret(), answer([pull("pull-dealt")], [], { fetching: true }))).toBe("confirming");
  });

  it("is neither when the read failed, whatever an older answer said", () => {
    expect(now(secret(), { data: undefined, fetching: false, errored: true })).toBe("unread");
    expect(now(secret(), answer([pull("pull-dealt")], [], { errored: true }))).toBe("unread");
  });

  it("says nothing about a slot that names no copy", () => {
    expect(now(secret({ pullId: undefined }), answer([]))).toBeNull();
    expect(now(roster({ edition: null }), answer([]))).toBeNull();
  });
});

describe("what would stay", () => {
  const others = (slot: PackSecretSlot | PackRosterSlot, held: HeldCopies) => {
    const mine = copiesNow(slot, DAY, held);
    return mine && { count: mine.count, others: mine.others };
  };

  it("is every other copy of the card by its finish, and never the one that goes", () => {
    const held = answer(
      [
        pull("pull-dealt"),
        pull("twin"),
        pull("older", "mythic", { committed: "market" }),
        pull("another-card", "epic", { cardId: "loose-change" }),
      ],
      [dealt(), older, copy("else", { eventParticipantId: "ep-2" })],
    );
    expect(others(secret(), held)).toEqual({
      count: 3,
      others: [
        { finish: "Common", grade: "common" },
        { finish: "Mythic", grade: "mythic", committed: "market" },
      ],
    });
    expect(others(roster(), held)).toEqual({
      count: 2,
      others: [{ finish: "Standard", grade: "standard" }],
    });
    expect([dealtAs(secret()), dealtAs(roster())]).toEqual([
      { finish: "Common", grade: "common" },
      { finish: "Gold", grade: "gold" },
    ]);
  });

  it("is nothing for the last one, and does not count one that has gone", () => {
    expect(others(secret(), answer([pull("pull-dealt", "common", { lastCopy: true })]))).toEqual({ count: 1, others: [] }); // prettier-ignore
    expect(others(secret(), answer([pull("other", "rare")]))).toMatchObject({ count: 1 });
    expect(others(secret(), answer([]))).toEqual({ count: 0, others: [] });
  });

  it("is unknown while nobody has answered, and when a copy came without its card's id", () => {
    const nameless = [pull("pull-dealt"), pull("other", "rare", { cardId: undefined })];
    expect(others(secret(), answer(nameless))).toBeNull();
    expect(others(secret(), { data: undefined, fetching: true, errored: false })).toBeNull();
    expect(others(secret(), answer([pull("pull-dealt"), pull("o")], [], { errored: true }))).toBeNull(); // prettier-ignore
  });
});

describe("every copy side by side", () => {
  const all = (slot: PackSecretSlot | PackRosterSlot, held: HeldCopies) =>
    copiesNow(slot, DAY, held)?.all;

  it("has each by its own id with its own price, the plainest first", () => {
    const held = answer(
      [
        pull("older", "mythic", { committed: "market" }),
        pull("pull-dealt"),
        pull("another-card", "epic", { cardId: "loose-change" }),
      ],
      [dealt(), older, copy("else", { eventParticipantId: "ep-2" })],
    );
    expect(all(secret(), held)).toEqual([
      { id: "pull-dealt", grade: "common", finish: "Common", value: 15, dealt: true, now: "held", committed: undefined }, // prettier-ignore
      { id: "older", grade: "mythic", finish: "Mythic", value: 300, dealt: false, now: "market", committed: "market" }, // prettier-ignore
    ]);
    expect(all(roster(), held)).toMatchObject([
      { id: "older", finish: "Standard", dealt: false, now: "held" },
      { id: "dealt", finish: "Gold", dealt: true, now: "held" },
    ]);
  });

  it("does not take an answer that is being asked for again for one", () => {
    const held = answer([pull("pull-dealt"), pull("older", "rare")], [], { fetching: true });
    expect(all(secret(), held)?.map(({ now }) => now)).toEqual(["confirming", "confirming"]);
  });

  it("keeps the only player card back", () => {
    expect(all(roster(), answer([], [older]))).toMatchObject([{ id: "older", now: "last" }]);
  });
});

describe("the copy taken to the Trading Post", () => {
  it("is the one the pack dealt, by its own id", () => {
    const owned = [older, dealt(), copy("next", { pulledOn: NEXT })];
    expect(tradeOf(roster(), owned, DAY)).toEqual({ side: "give", kind: "roster", eventParticipantId: "ep-1", copyId: "dealt" }); // prettier-ignore
    const card = { id: "pickles", name: "Pickles", tier: "common" } as never;
    expect(tradeOf(secret({ card }), owned, DAY)).toEqual({ side: "give", kind: "secret", secretCardId: "pickles", name: "Pickles", copyId: "pull-dealt" }); // prettier-ignore
    // Or the one that was chosen beside it.
    expect(tradeOf(roster(), owned, DAY, "older")).toMatchObject({ copyId: "older" });
    expect(tradeOf(secret({ card }), owned, DAY, "pull-old")).toMatchObject({ copyId: "pull-old" });
  });
});
