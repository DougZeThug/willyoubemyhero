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
  outOfSeason: false,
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

  it("says what is held out of the answer that says whether it can go", () => {
    // The other list of secrets is slow or lost: a price that could not say what it would cost.
    const slots: PackSecretSlot[] = [{ kind: "secret", id: "card-0", pullId: "pull-0", card: { tier: "common" } as never, duplicate: true, tierBefore: "rare", completedCollection: null }]; // prettier-ignore
    const secrets = [
      { pullId: "pull-0", cardId: "card-0", tier: "common" },
      { pullId: "older", cardId: "card-0", tier: "rare" },
    ] as never;
    const data = { secrets, ownedRoster: [] };
    const row = (over: object, other: object) =>
      buildStandSlots({
        ...base,
        slots,
        mySecrets: { ...base.mySecrets, ...other },
        mySpares: { data, fetching: false, errored: false, ...over },
      })[0];
    for (const other of [{ errored: true }, { fetching: true }])
      expect(row({}, other)).toMatchObject({ now: "held", held: 2, others: [{ finish: "Rare" }] });
    // Asked again, the copies that would stay go on being named. The count does not.
    expect(row({ fetching: true }, {})).toMatchObject({ now: "confirming", held: null, others: [{ finish: "Rare" }] }); // prettier-ignore
    expect(row({ errored: true }, {})).toMatchObject({ now: "unread", held: null, others: null });
  });

  it("asks nothing of the server about a guest's cards, whose count is the phone's", () => {
    const guest = { ...base, member: false, pricing: false };
    const [row] = buildStandSlots({ ...guest, slots: [slot()] });
    expect(row).toMatchObject({ now: null, copies: 2 });
    expect(row.held).toBeUndefined();
    // Their secrets are kept by the server, which counts them for a guest too.
    const secret: PackSecretSlot = { kind: "secret", id: "card-0", card: { tier: "common" } as never, duplicate: true, tierBefore: "rare", completedCollection: null }; // prettier-ignore
    const held = (over: object) =>
      buildStandSlots({
        ...guest,
        slots: [secret],
        mySecrets: { data: [{ id: "card-0", count: 3 }], fetching: false, errored: false, ...over },
      })[0].held;
    expect([held({}), held({ fetching: true }), held({ errored: true }), held({ data: [] })]).toEqual([3, null, null, 0]); // prettier-ignore
  });

  it("takes no empty list of spares for an answer between combines", () => {
    // Nothing is listed then, theirs or anybody's: not one of these cards has gone anywhere.
    const secret: PackSecretSlot = { kind: "secret", id: "card-0", pullId: "pull-0", card: { tier: "common" } as never, duplicate: true, tierBefore: "rare", completedCollection: null }; // prettier-ignore
    const rows = buildStandSlots({
      ...base,
      outOfSeason: true,
      pricing: false,
      slots: [secret, slot()],
      mySecrets: { data: [{ id: "card-0", count: 2 }], fetching: false, errored: false },
      mySpares: { data: { secrets: [], ownedRoster: [] }, fetching: false, errored: false },
    });
    expect(rows.map(({ now, held }) => [now, held])).toEqual([
      [null, 2],
      [null, null],
    ]);
  });
});
