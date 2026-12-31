// The offer being built. Moved out of players.trade.tsx so `spareForIntent` is tested: staging the
// wrong copy loses a mythic unnoticed.
import { describe, expect, it } from "vitest";
import {
  MAX_PER_SIDE,
  blockedItems,
  blockedKey,
  isIntended,
  pickerItems,
  restaged,
  counted,
  offeringLine,
  mustKeep,
  settledSide,
  spareForIntent,
  stagedRoster,
  stagedSecret,
  staysOf,
  stepBlocker,
  toggleStaged,
  tradeableCount,
} from "./trade-staging";
import { printsLost, type RosterSpare, type SecretSpare, type TradeSpares } from "./trades";

const roster = (over: Partial<RosterSpare> = {}): RosterSpare => ({
  copyId: "copy-1",
  eventParticipantId: "ep-1",
  edition: "standard",
  viewerOwns: true,
  assertedBy: "server",
  ...over,
});

const secret = (over: Partial<SecretSpare> = {}): SecretSpare => ({
  pullId: "pull-1",
  name: "Gary The Grill",
  artUrl: null,
  tier: "common",
  collection: "pets",
  lastCopy: false,
  viewerOwns: true,
  ...over,
});

const spares = (over: Partial<TradeSpares> = {}): TradeSpares => ({
  participantId: "p-1",
  roster: [],
  secrets: [],
  blocked: [],
  ownedRoster: [],
  ...over,
});

/** Alice leads Bob, so the ordering below has something to say. */
const rank = (id: string) => (id === "ep-alice" ? 0 : 5);

describe("the payloads a staged card carries", () => {
  // These shapes are the request body; a rename passes typecheck and is only refused at the door.
  it("stakes a roster card by its copy", () => {
    expect(stagedRoster(roster({ copyId: "c9" }))).toMatchObject({
      key: "c:c9",
      payload: { kind: "roster", cardCopyId: "c9" },
    });
  });

  it("stakes a secret by its ledger row, never by its card", () => {
    expect(stagedSecret(secret({ pullId: "p9" }))).toMatchObject({
      key: "s:p9",
      payload: { kind: "secret", secretPullId: "p9" },
    });
  });

  it("carries the finish and the last-copy marker through to the tile", () => {
    expect(stagedRoster(roster({ edition: "gold" })).item).toMatchObject({ edition: "gold" });
    expect(stagedSecret(secret({ lastCopy: true })).item).toMatchObject({ lastCopy: true });
  });
});

describe("pickerItems", () => {
  it("puts secrets first, rarest copy leading", () => {
    const items = pickerItems(
      spares({
        secrets: [
          secret({ pullId: "a", tier: "common", name: "Common" }),
          secret({ pullId: "b", tier: "mythic", name: "Mythic" }),
        ],
        roster: [roster()],
      }),
      rank,
    );
    expect(items.map((s) => s.key)).toEqual(["s:b", "s:a", "c:copy-1"]);
  });

  it("orders roster copies by earned tier, then card, then finish", () => {
    const items = pickerItems(
      spares({
        roster: [
          roster({ copyId: "bob", eventParticipantId: "ep-bob" }),
          roster({ copyId: "alice-std", eventParticipantId: "ep-alice", edition: "standard" }),
          roster({ copyId: "alice-gold", eventParticipantId: "ep-alice", edition: "gold" }),
        ],
      }),
      rank,
    );
    // The champion's card leads, its two copies stay together, and the metal
    // comes before the plain one.
    expect(items.map((s) => s.key)).toEqual(["c:alice-gold", "c:alice-std", "c:bob"]);
  });

  it("survives a spares response that carries neither list", () => {
    // Four e2e stubs omit `blocked` and `ownedRoster` entirely, and an older
    // server could omit more. An empty picker beats a thrown render.
    expect(pickerItems(undefined, rank)).toEqual([]);
    expect(blockedItems(undefined)).toEqual([]);
  });
});

describe("blockedKey", () => {
  it("keys a blocked tile apart from a stakeable one", () => {
    // Both lists can hold the same card, and two React children with one key is
    // a silently dropped tile.
    const item = stagedRoster(roster({ copyId: "c1" })).item;
    expect(blockedKey({ item, reason: "only-copy" })).toBe("bc:c1");
    expect(blockedKey({ item: stagedSecret(secret({ pullId: "p1" })).item, reason: "only-copy" })).toBe("bs:p1"); // prettier-ignore
  });
});

describe("toggleStaged", () => {
  const a = stagedRoster(roster({ copyId: "a" }));
  const b = stagedRoster(roster({ copyId: "b" }));

  it("adds and takes back off by key", () => {
    expect(toggleStaged([], a).next.map((s) => s.key)).toEqual(["c:a"]);
    expect(toggleStaged([a, b], a).next.map((s) => s.key)).toEqual(["c:b"]);
  });

  it("refuses a fifth card a side, and says that is what happened", () => {
    const full = ["1", "2", "3", "4"].map((id) => stagedRoster(roster({ copyId: id })));
    expect(full).toHaveLength(MAX_PER_SIDE);
    const { next, capped } = toggleStaged(full, a);
    expect(capped).toBe(true);
    expect(next.map((s) => s.key)).toEqual(full.map((s) => s.key));
  });

  it("still lets a full side put one back, so a swap is possible at the cap", () => {
    const full = ["1", "2", "3", "4"].map((id) => stagedRoster(roster({ copyId: id })));
    const { next, capped } = toggleStaged(full, full[0]);
    expect(capped).toBe(false);
    expect(next).toHaveLength(3);
  });
});

describe("spareForIntent", () => {
  it("hands over the PLAINEST copy of a card, not the best one", () => {
    // You asked for the card, not for the metal. The picker is one tap away if
    // the platinum was really the point.
    const staged = spareForIntent(
      { side: "give", kind: "roster", eventParticipantId: "ep-alice" },
      spares({
        roster: [
          roster({ copyId: "plat", eventParticipantId: "ep-alice", edition: "platinum" }),
          roster({ copyId: "std", eventParticipantId: "ep-alice", edition: "standard" }),
        ],
      }),
    );
    expect(staged?.key).toBe("c:std");
  });

  it("does the same on the secret side, where it used to be a coin toss", () => {
    // getTradeSpares answers one row per pull with no promised order, so an
    // unsorted `find` staged the mythic half the time.
    const staged = spareForIntent(
      { side: "give", kind: "secret", secretCardId: "sc-1", name: "Gary The Grill" },
      spares({
        secrets: [
          secret({ pullId: "myth", cardId: "sc-1", tier: "mythic" }),
          secret({ pullId: "common", cardId: "sc-1", tier: "common" }),
        ],
      }),
    );
    expect(staged?.key).toBe("s:common");
  });

  it("means the one copy it names, and no other in its place", () => {
    const mine = spares({
      roster: [
        roster({ copyId: "gold", eventParticipantId: "ep-alice", edition: "gold" }),
        roster({ copyId: "std", eventParticipantId: "ep-alice", edition: "standard" }),
      ],
      secrets: [
        secret({ pullId: "rare", cardId: "sc-1", tier: "rare" }),
        secret({ pullId: "common", cardId: "sc-1", tier: "common" }),
      ],
    });
    const player = { side: "give", kind: "roster", eventParticipantId: "ep-alice" } as const;
    const print = { side: "give", kind: "secret", secretCardId: "sc-1", name: "Gary" } as const;
    expect(spareForIntent({ ...player, copyId: "gold" }, mine)?.key).toBe("c:gold");
    expect(spareForIntent({ ...print, copyId: "rare" }, mine)?.key).toBe("s:rare");
    // Sold or traded on the other phone since. What is left may be the one they meant to keep.
    expect(spareForIntent({ ...player, copyId: "gone" }, mine)).toBeNull();
    expect(spareForIntent({ ...print, copyId: "gone" }, mine)).toBeNull();
  });

  it("matches a secret by id, because two cards may share a name", () => {
    const staged = spareForIntent(
      { side: "give", kind: "secret", secretCardId: "sc-2", name: "Gary The Grill" },
      spares({
        secrets: [
          secret({ pullId: "one", cardId: "sc-1", name: "Gary The Grill" }),
          secret({ pullId: "two", cardId: "sc-2", name: "Gary The Grill" }),
        ],
      }),
    );
    expect(staged?.key).toBe("s:two");
  });

  it("falls back to the name for a response older than the id field", () => {
    const staged = spareForIntent(
      { side: "give", kind: "secret", secretCardId: "sc-1", name: "Gary The Grill" },
      spares({ secrets: [secret({ pullId: "one", name: "Gary The Grill" })] }),
    );
    expect(staged?.key).toBe("s:one");
  });

  it("answers nothing when there is no spare of it, and when nothing has landed", () => {
    expect(
      spareForIntent({ side: "want", kind: "roster", eventParticipantId: "ep-nobody" }, spares()),
    ).toBeNull();
    expect(
      spareForIntent({ side: "want", kind: "roster", eventParticipantId: "ep-1" }, undefined),
    ).toBeNull();
  });
});

describe("tradeableCount", () => {
  it("counts what could go, not what there is to pick from", () => {
    const three = ["a", "b", "c"].map((copyId) => roster({ copyId }));
    const two = ["d", "e"].map((copyId) => roster({ copyId, eventParticipantId: "ep-2" }));
    expect(tradeableCount(spares())).toBe(0);
    // Two of the three Alices and one of the two Bobs. Even a print held once can go.
    expect(tradeableCount(spares({ roster: [...three, ...two] }))).toBe(3);
    expect(tradeableCount(spares({ roster: two, secrets: [secret({ lastCopy: true })] }))).toBe(2);
  });
});

describe("settledSide", () => {
  const mine = [
    secret({ pullId: "g1", cardId: "gary" }),
    secret({ pullId: "g2", cardId: "gary", tier: "rare" }),
    secret({ pullId: "d1", cardId: "duke", name: "Duke", lastCopy: true }),
  ];
  const lost = (gives: SecretSpare[], gets: SecretSpare[], held = mine) =>
    printsLost(
      settledSide(gives.map(stagedSecret), gets.map(stagedSecret), spares({ secrets: held })),
    );

  it("goes by the whole deal: what is held, less what goes, plus what comes back", () => {
    const [g1, g2, d1] = mine;
    expect(lost([g1], [])).toEqual([]);
    expect(lost([g1, g2], [])).toEqual(["Gary The Grill"]);
    expect(lost([g1, g2, d1], [])).toEqual(["Gary The Grill", "Duke"]);
    // Their Duke for my only Duke, at another level.
    expect(lost([d1], [secret({ pullId: "x", cardId: "duke", name: "Duke" })])).toEqual([]);
  });

  it("does not take two prints of one name for two copies of a card", () => {
    const pair = ["a", "b"].map((id) => secret({ pullId: id, cardId: id, lastCopy: true }));
    expect(lost([pair[0]], [], pair)).toEqual(["Gary The Grill"]);
    expect(lost(pair, [], pair)).toEqual(["Gary The Grill (2 prints)"]);
  });

  it("says what it can be sure of about prints it may not know", () => {
    // Theirs, never held by whoever is looking: a name and no id.
    const unknown = (pullId: string, lastCopy: boolean) => secret({ pullId, lastCopy, viewerOwns: false }); // prettier-ignore
    const two = [unknown("a", false), unknown("b", false)];
    expect(lost([two[0]], [], two)).toEqual([]);
    expect(lost(two, [], two)).toEqual(["Gary The Grill"]);
    const only = unknown("c", true);
    expect(lost([only], [], [...two, only])).toEqual(["Gary The Grill"]);
  });

  it("knows a print by its id once another trade has brought this person one", () => {
    // Bob has two Garys. One was picked while Gary was only a name, and the answer after that
    // says which print he is.
    const before = [secret({ pullId: "b1", viewerOwns: false }), secret({ pullId: "b2" })];
    const now = spares({
      secrets: before.map((s) => ({ ...s, cardId: "gary", viewerOwns: true })),
    });
    const picked = [stagedSecret(before[0])];
    expect(printsLost(settledSide(restaged(picked, now), [], now))).toEqual([]);
    expect(restaged(picked, now)).toEqual([stagedSecret(now.secrets[0])]);
    // And the other way round, when the one this person had has gone.
    const theirs = spares({ secrets: before });
    expect(printsLost(settledSide(restaged(restaged(picked, now), theirs), [], theirs))).toEqual(
      [],
    );
  });

  it("keeps a picked copy as it was while there is no answer, or none that names it", () => {
    const picked = [stagedSecret(secret()), stagedRoster(roster())];
    expect(restaged(picked, undefined)).toEqual(picked);
    expect(restaged(picked, spares())).toEqual(picked);
  });

  it("leaves a player's card alone, because one of those always stays", () => {
    const card = stagedRoster(roster());
    expect(settledSide([card], [], spares({ roster: [roster()] }))).toEqual([card.item]);
  });
});

describe("mustKeep", () => {
  const copies = (ep: string, n: number) =>
    Array.from({ length: n }, (_, i) => roster({ copyId: `${ep}-${i}`, eventParticipantId: ep }));
  const [alice, bob] = [copies("ep-alice", 3), copies("ep-bob", 2)];
  const held = spares({ roster: [...alice, ...bob] });

  it("names a player's card once every copy of it is going, and not before", () => {
    expect(mustKeep(alice.slice(1).map(stagedRoster), held)).toEqual([]);
    expect(mustKeep(alice.map(stagedRoster), held)).toEqual(["ep-alice"]);
    expect(mustKeep([...bob, alice[0]!].map(stagedRoster), held)).toEqual(["ep-bob"]);
  });

  it("knows the one that is left when the other has gone another way", () => {
    const { item } = stagedRoster(bob[0]!);
    const now = spares({ blocked: [{ item, reason: "only-copy" }] });
    expect(mustKeep([stagedRoster(bob[0]!)], now)).toEqual(["ep-bob"]);
  });

  it("has nothing to say about a secret, or without an answer that names the card", () => {
    const last = secret({ lastCopy: true });
    expect(mustKeep([stagedSecret(last)], spares({ secrets: [last] }))).toEqual([]);
    expect(mustKeep([stagedRoster(bob[0]!)], undefined)).toEqual([]);
    expect(mustKeep([stagedRoster(bob[0]!)], spares())).toEqual([]);
  });
});

describe("counted", () => {
  it("takes nothing for an answer while an empty one is being asked again", () => {
    expect(counted({ data: undefined, isFetching: true })).toBe(false);
    expect(counted({ data: spares(), isFetching: true })).toBe(false);
    expect(counted({ data: spares(), isFetching: false })).toBe(true);
    expect(counted({ data: spares({ roster: [roster()] }), isFetching: true })).toBe(true);
  });
});

describe("stepBlocker", () => {
  const none = { theirId: null, give: [], want: [] };
  const card = stagedRoster(roster());

  it("wants somebody to trade with first", () => {
    expect(stepBlocker("who", none)).toBe("Pick who to trade with.");
    expect(stepBlocker("who", { ...none, theirId: "p-2" })).toBeNull();
  });

  it("names the empty side rather than saying the offer is incomplete", () => {
    expect(stepBlocker("trays", { theirId: "p-2", give: [], want: [card] })).toMatch(/your cards/);
    expect(stepBlocker("trays", { theirId: "p-2", give: [card], want: [] })).toMatch(/theirs/);
    expect(stepBlocker("trays", { theirId: "p-2", give: [card], want: [card] })).toBeNull();
  });

  it("puts a rule somebody would break before a side that is still empty", () => {
    const keep = "Keep one copy of Alice.";
    expect(stepBlocker("trays", { theirId: "p-2", give: [card], want: [], keep })).toBe(keep);
  });

  it("blocks nothing on review — by then everything it could ask for is there", () => {
    expect(stepBlocker("review", none)).toBeNull();
  });
});

describe("isIntended", () => {
  const gary = {
    side: "want",
    kind: "secret",
    secretCardId: "sc-1",
    name: "Gary The Grill",
  } as const;

  it("knows any copy of the card, and not another card of the same name", () => {
    const staged = (over: Partial<SecretSpare>) =>
      stagedSecret(secret({ name: gary.name, ...over }));
    expect(isIntended(gary, staged({ cardId: "sc-1", pullId: "other" }))).toBe(true);
    expect(isIntended(gary, staged({ cardId: "sc-2" }))).toBe(false);
    // An answer from before spares said which card they are.
    expect(isIntended(gary, staged({ cardId: undefined }))).toBe(true);
    // Which is ours to know, and nothing the offer is sent with.
    expect(staged({ cardId: "sc-1" }).payload).not.toHaveProperty("cardId");
  });

  it("knows a roster card by who is on it", () => {
    const alice = { side: "want", kind: "roster", eventParticipantId: "ep-alice" } as const;
    expect(isIntended(alice, stagedRoster(roster({ eventParticipantId: "ep-alice" })))).toBe(true);
    expect(isIntended(alice, stagedRoster(roster({ eventParticipantId: "ep-bob" })))).toBe(false);
    expect(isIntended(alice, stagedSecret(secret()))).toBe(false);
  });
});

describe("what stays of a card that is going", () => {
  const [common, rare] = [
    secret({ pullId: "old", cardId: "gary" }),
    secret({ pullId: "new", cardId: "gary", tier: "rare" }),
  ];
  const [plain, gold] = [roster({ copyId: "old" }), roster({ copyId: "new", edition: "gold" })];
  const item = (s: SecretSpare) => ({ ...stagedSecret(s).item, cardId: s.cardId });

  it("names the other finish, of either kind of card", () => {
    const mine = spares({ secrets: [rare, common], ownedRoster: [plain, gold] });
    expect(staysOf(item(common), [item(common)], mine)).toBe("Rare");
    expect(staysOf(item(rare), [item(rare)], mine)).toBe("Common");
    expect(staysOf(stagedRoster(gold).item, [stagedRoster(gold).item], mine)).toBe("Standard");
  });

  it("says that one is up for sale, and leaves out all that go", () => {
    const listed = { ...rare, committed: "market" as const };
    const mythic = secret({ pullId: "best", cardId: "gary", tier: "mythic" });
    const mine = spares({ secrets: [mythic, listed, common] });
    expect(staysOf(item(common), [item(common)], mine)).toBe("Rare (up for sale) and Mythic");
    expect(staysOf(item(common), [item(common), item(mythic)], mine)).toBe("Rare (up for sale)");
  });

  it("has nothing to add where they are alike, none stays or nobody can say", () => {
    const twin = { ...common, pullId: "twin" };
    const other = secret({ pullId: "x", cardId: "another", tier: "epic" });
    expect(staysOf(item(common), [item(common)], spares({ secrets: [common, twin] }))).toBeNull();
    expect(staysOf(item(common), [item(common)], spares({ secrets: [common, other] }))).toBeNull();
    expect(staysOf(item(common), [item(common)], undefined)).toBeNull();
    // A phone from before the id was sent: another card can have this one's name.
    const nameless = { ...common, cardId: undefined };
    expect(staysOf(item(nameless), [item(nameless)], spares({ secrets: [nameless, rare] }))).toBeNull(); // prettier-ignore
  });
});

describe("the line over the list of people", () => {
  const rare = stagedSecret(secret({ tier: "rare" }));

  it("calls the copy by its finish, and one nobody chose a spare besides", () => {
    expect(offeringLine("Gary", null, rare, true)).toBe("Offering your Rare Gary — pick who to send it to."); // prettier-ignore
    expect(offeringLine("Gary", null, rare)).toBe("Offering your spare Rare Gary — pick who to send it to."); // prettier-ignore
    expect(offeringLine("Gary", "Bob", rare, true)).toBe("Offering Rare Gary to Bob.");
    expect(offeringLine("Gary", "Bob", rare)).toBe("Offering Rare Gary to Bob.");
    // Before the answer is in, neither is known.
    expect(offeringLine("Gary", null, undefined, true)).toBe("Offering Gary — pick who to send it to."); // prettier-ignore
  });
});
