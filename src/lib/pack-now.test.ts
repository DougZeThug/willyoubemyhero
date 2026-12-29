// What can be done with a card on a receipt is about the very copy that was dealt.
import { describe, expect, it } from "vitest";
import { copyNow, type HeldCopies } from "./pack-now";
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
