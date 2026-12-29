import { describe, expect, it } from "vitest";
import { buildStandSlots } from "./pack-stand-slots";
import { MILL_BY_EDITION } from "./dust";
import type { PackRosterSlot, PackSecretSlot } from "./pack";

const slot = (over: Partial<PackRosterSlot> = {}): PackRosterSlot => ({
  kind: "roster",
  id: "ep-1",
  edition: "standard",
  heldBefore: 1,
  editionBefore: "standard",
  ...over,
});

const base = {
  participants: [],
  rarities: new Map(),
  localBefore: {},
  mySecrets: { data: undefined, fetching: false, errored: false },
  mySpares: { data: undefined, fetching: false, errored: false },
  sold: {},
  pricing: true,
  member: true,
  day: "2026-12-31",
};

describe("buildStandSlots", () => {
  it("is empty before anything is dealt", () => {
    expect(buildStandSlots({ ...base, slots: null })).toEqual([]);
  });

  it("counts a duplicate against the collection as it stood at the deal", () => {
    const [row] = buildStandSlots({ ...base, slots: [slot({ heldBefore: 2 })] });
    expect(row.copies).toBe(3);
  });

  it("prices a duplicate only while dust pricing is on", () => {
    const slots = [slot({ heldBefore: 1 })];
    expect(buildStandSlots({ ...base, slots })[0].sellValue).toBe(MILL_BY_EDITION.standard);
    expect(buildStandSlots({ ...base, slots, pricing: false })[0].sellValue).toBeNull();
  });

  it("reports what a sale left behind and stops quoting a price for it", () => {
    const [row] = buildStandSlots({
      ...base,
      slots: [slot({ heldBefore: 1 })],
      sold: { 0: { awarded: 5, copies: 1 } },
    });
    expect(row.copies).toBe(1);
    expect(row.held).toBeNull();
    expect(row.sellValue).toBeNull();
  });

  it("goes on calling a pull the spare it was, and prices what it was dealt as", () => {
    // A pack of five, opened again after two of them were traded away. What is left of each is
    // another copy, or the same one, or nothing.
    const secret = (n: number, tier: string): PackSecretSlot => ({ kind: "secret", id: `card-${n}`, pullId: `pull-${n}`, card: { tier } as never, duplicate: true, tierBefore: "rare", completedCollection: null }); // prettier-ignore
    const left = (n: number, pullId: string, tier: string) =>
      ({ pullId, cardId: `card-${n}`, tier }) as never;
    const rows = buildStandSlots({
      ...base,
      slots: [
        secret(0, "rare"),
        secret(1, "common"),
        secret(2, "common"),
        slot(),
        slot({ id: "ep-2", heldBefore: 0 }),
      ],
      mySecrets: { data: [{ id: "card-0", count: 2 }, { id: "card-1", count: 1 }], fetching: false, errored: false }, // prettier-ignore
      mySpares: {
        data: {
          secrets: [
            left(0, "pull-0", "rare"),
            left(0, "older", "mythic"),
            left(1, "other", "rare"),
          ],
          ownedRoster: [
            { copyId: "a", eventParticipantId: "ep-1", edition: "standard", assertedBy: "server", viewerOwns: true, pulledOn: "2026-12-31" }, // prettier-ignore
            { copyId: "b", eventParticipantId: "ep-1", edition: "standard", assertedBy: "server", viewerOwns: true }, // prettier-ignore
          ],
        },
        fetching: false,
        errored: false,
      },
    });
    expect(rows.map((row) => row.now)).toEqual(["held", "gone", "gone", "held", "gone"]);
    expect(rows.map((row) => row.outcome)).toEqual(["duplicate", "duplicate", "duplicate", "duplicate", "new"]); // prettier-ignore
    expect(rows.map((row) => row.held)).toEqual([2, 1, 0, 2, 0]);
  });

  it("asks nothing of the server about a guest's cards, whose count is the phone's", () => {
    const [row] = buildStandSlots({ ...base, member: false, pricing: false, slots: [slot()] });
    expect(row).toMatchObject({ now: null, copies: 2 });
    expect(row.held).toBeUndefined();
  });
});
