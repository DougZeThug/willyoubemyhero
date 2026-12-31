// "New best" beside a card somebody might ask for: a claim about their own Vault, so it is either
// true or not made.
import { describe, expect, it } from "vitest";
import { gainOf } from "./trade-gain";
import type { TradeItemView } from "./trades";

const secret = (tier: string, over: object = {}) =>
  ({ kind: "secret", name: "Pickles", collection: "pets", tier, ...over }) as TradeItemView;
const player = (edition: string, id = "ep-alice") =>
  ({ kind: "roster", eventParticipantId: id, edition }) as TradeItemView;

describe("gainOf", () => {
  it("says which copy is better than the best one they have", () => {
    expect(gainOf(secret("epic"), "rare", [])).toEqual({ best: true, owned: "Rare" });
    expect(gainOf(player("gold"), "silver", [])).toEqual({ best: true, owned: "Silver" });
  });

  it("says no more than what they have, of one as good or worse", () => {
    expect(gainOf(secret("rare"), "rare", [])).toEqual({ best: false, owned: "Rare" });
    expect(gainOf(player("silver"), "gold", [])).toEqual({ best: false, owned: "Gold" });
  });

  it("is quiet about a card they have none of, or nobody knows", () => {
    expect(gainOf(secret("epic"), null, [])).toBeNull();
    expect(gainOf(secret("epic"), undefined, [])).toBeNull();
    expect(gainOf(secret("epic", { viewerOwns: false }), "rare", [])).toBeNull();
  });

  it("never sets a finish against a level, nor guesses at one it does not know", () => {
    expect(gainOf(secret("epic"), "silver", [])).toBeNull();
    expect(gainOf(player("gold"), "rare", [])).toBeNull();
    expect(gainOf(secret("starlit"), "rare", [])).toBeNull();
  });

  it("does not compare with a copy that may be the one going out", () => {
    expect(gainOf(secret("epic"), "rare", [secret("rare")])).toBeNull();
    expect(gainOf(player("gold"), "silver", [player("silver")])).toBeNull();
    expect(gainOf(player("gold"), "silver", [player("silver", "ep-bob")])).not.toBeNull();
  });
});
