import { describe, expect, it } from "vitest";
import { rarityStyle } from "./card-rarity";
import { SECRET_RARITY } from "./secret-cards";
import {
  arrivalRarity,
  isTradeOfferStatus,
  offerPerspective,
  offerStatusLabel,
  offerStatusTone,
  tradeItemBareName,
  tradeItemName,
  tradeItemsLabel,
  tradeSummaryLabel,
  tradeSwapPrompt,
  type TradeItemView,
  type TradeOfferView,
  type TradeSummaryItem,
} from "./trades";

const rosterItem = (id = "ep-1"): TradeSummaryItem => ({ kind: "roster", eventParticipantId: id });
const secretItem = (name?: string): TradeSummaryItem =>
  name ? { kind: "secret", secretCardId: "sc-1", name } : { kind: "secret" };

describe("tradeSummaryLabel", () => {
  it("counts roster cards", () => {
    expect(tradeSummaryLabel([rosterItem()])).toBe("1 card");
    expect(tradeSummaryLabel([rosterItem("a"), rosterItem("b")])).toBe("2 cards");
  });

  it("names the secrets that carry a name", () => {
    expect(tradeSummaryLabel([secretItem("Tucker")])).toBe("Tucker");
    expect(tradeSummaryLabel([secretItem("Dragon"), secretItem("Rocky")])).toBe("Dragon + Rocky");
  });

  it("says the same deal the same way whatever order its secrets came in", () => {
    // The review has them as they were picked, and the feed as the database filed them.
    expect(tradeSummaryLabel([secretItem("Rocky"), secretItem("Dragon")])).toBe("Dragon + Rocky");
  });

  it("falls back to counting the ones that do not", () => {
    // Trades settled before the summary carried names, which stay in the feed.
    expect(tradeSummaryLabel([secretItem()])).toBe("a secret");
    expect(tradeSummaryLabel([secretItem(), secretItem()])).toBe("2 secrets");
    expect(tradeSummaryLabel([secretItem("Tucker"), secretItem()])).toBe("Tucker + a secret");
  });

  it("joins the two halves", () => {
    expect(tradeSummaryLabel([rosterItem("a"), rosterItem("b"), secretItem()])).toBe(
      "2 cards + a secret",
    );
    expect(tradeSummaryLabel([rosterItem("a"), secretItem("Zucchini")])).toBe("1 card + Zucchini");
  });

  it("has something to say about an empty side", () => {
    // Not reachable through the RPC, which refuses an empty side — but this
    // renders a jsonb column, and a blank string in the feed would read as a bug.
    expect(tradeSummaryLabel([])).toBe("nothing");
  });
});

describe("tradeItemsLabel", () => {
  it("says the same thing about a hydrated offer side", () => {
    const items: TradeItemView[] = [
      { kind: "roster", copyId: "c1", eventParticipantId: "ep-1", edition: "platinum" },
      {
        kind: "secret",
        pullId: "p1",
        name: "Gary the Grill",
        artUrl: null,
        collection: "pets",
        tier: "epic",
        lastCopy: true,
      },
    ];
    expect(tradeItemsLabel(items)).toBe("1 card + Gary the Grill");
  });
});

describe("offerStatusLabel", () => {
  it("labels every status the CHECK allows", () => {
    expect(offerStatusLabel("pending")).toBe("Pending");
    expect(offerStatusLabel("accepted")).toBe("Done");
    expect(offerStatusLabel("declined")).toBe("Declined");
    expect(offerStatusLabel("cancelled")).toBe("Pulled");
    expect(offerStatusLabel("voided")).toBe("Expired");
  });

  it("keeps declined and voided apart", () => {
    // Nobody said no to a voided offer — a staked card moved first. Collapsing
    // the two would tell somebody their friend turned them down when they did not.
    expect(offerStatusLabel("voided")).not.toBe(offerStatusLabel("declined"));
  });

  it("falls back rather than throwing on a status it does not know", () => {
    expect(offerStatusLabel("wat")).toBe("Unknown");
  });
});

describe("isTradeOfferStatus", () => {
  it("accepts the five the schema allows and nothing else", () => {
    for (const s of ["pending", "accepted", "declined", "cancelled", "voided"]) {
      expect(isTradeOfferStatus(s)).toBe(true);
    }
    expect(isTradeOfferStatus("expired")).toBe(false);
    expect(isTradeOfferStatus("")).toBe(false);
  });
});

// The confirm sheet on Accept, which is the one screen in the app that has to be
// exact about WHICH copy is leaving rather than brief about how many.
type RosterView = Extract<TradeItemView, { kind: "roster" }>;
type SecretView = Extract<TradeItemView, { kind: "secret" }>;

const rosterView = (over: Partial<RosterView> = {}): RosterView => ({
  kind: "roster",
  copyId: "c1",
  eventParticipantId: "ep-alice",
  edition: "standard",
  ...over,
});

const secretView = (over: Partial<SecretView> = {}): SecretView => ({
  kind: "secret",
  pullId: "p1",
  name: "Gary The Grill",
  artUrl: null,
  tier: "epic",
  collection: "pets",
  lastCopy: false,
  ...over,
});

const names: Record<string, string> = { "ep-alice": "Alice Ace", "ep-bob": "Bob Blitz" };
const nameOfCard = (id: string) => names[id] ?? "—";

describe("tradeItemName", () => {
  it("prints the finish on EVERY copy, standard included", () => {
    // editionLabel hides "Standard" as noise, but here it says which of two Alices is going.
    expect(tradeItemName(rosterView(), nameOfCard)).toBe("Standard Alice Ace");
    expect(tradeItemName(rosterView({ edition: "gold" }), nameOfCard)).toBe("Gold Alice Ace");
  });

  it("names a secret by its level", () => {
    expect(tradeItemName(secretView(), nameOfCard)).toBe("Epic Gary The Grill");
  });

  it("degrades a stored finish nobody recognises to Standard", () => {
    // Editions arrive from Postgres as a bare string; toEdition is what stops a
    // corrupt one being read out loud in a confirmation.
    const corrupt = { ...rosterView(), edition: "chrome" } as unknown as TradeItemView;
    expect(tradeItemName(corrupt, nameOfCard)).toBe("Standard Alice Ace");
  });
});

describe("tradeSwapPrompt", () => {
  const nameOf = { theirName: "Bob Blitz", rosterName: nameOfCard };

  it("names both cards when a sentence can carry them", () => {
    expect(
      tradeSwapPrompt({
        give: [rosterView()],
        get: [rosterView({ eventParticipantId: "ep-bob", edition: "gold" })],
        ...nameOf,
      }),
    ).toBe("Swap your Standard Alice Ace for Bob Blitz's Gold Bob Blitz?");
  });

  it("falls back to counting on BOTH sides once either has two", () => {
    // Naming one side and counting the other reads as though the two were
    // different kinds of thing.
    expect(
      tradeSwapPrompt({
        give: [rosterView(), rosterView({ copyId: "c2" })],
        get: [secretView()],
        ...nameOf,
      }),
    ).toBe("Swap your 2 cards for Bob Blitz's Gary The Grill?");
  });

  it("asks a plain question when a side arrived empty", () => {
    // Not hypothetical: an item whose card has since been deleted is dropped on
    // the way out of getMyTradeOffers, so a live offer can have a bare side.
    expect(tradeSwapPrompt({ give: [], get: [rosterView()], ...nameOf })).toBe(
      "Take this offer from Bob Blitz?",
    );
    expect(tradeSwapPrompt({ give: [rosterView()], get: [], ...nameOf })).toBe(
      "Take this offer from Bob Blitz?",
    );
  });
});

describe("arrivalRarity", () => {
  const ME = "p-me";
  const THEM = "p-them";
  const roster = (eventParticipantId: string): TradeItemView => ({
    kind: "roster",
    copyId: `c-${eventParticipantId}`,
    eventParticipantId,
    edition: "standard",
  });
  const secret = (): TradeItemView => ({
    kind: "secret",
    pullId: "pull-1",
    name: "Gary The Grill",
    artUrl: null,
    tier: "mythic",
    collection: "pets",
    lastCopy: false,
  });
  const offer = (over: Partial<TradeOfferView> = {}): TradeOfferView => ({
    id: "offer-1",
    status: "accepted",
    proposerId: THEM,
    recipientId: ME,
    createdAt: "2026-08-17T10:00:00Z",
    resolvedAt: "2026-08-17T10:05:00Z",
    complete: true,
    proposerGives: [roster("ep-champ")],
    recipientGives: [roster("ep-dnf")],
    ...over,
  });
  const rarities = new Map([
    ["ep-champ", rarityStyle("champion")],
    ["ep-dnf", rarityStyle("dnf")],
    ["ep-base", rarityStyle("base")],
  ]);

  it("paints in the tier of the card that actually arrived", () => {
    // The whole defect: every accept used to fire "podium", so a dnf card came in
    // gold. Reading this offer from the recipient's end, what arrives is the dnf.
    expect(arrivalRarity(offer({ proposerGives: [roster("ep-dnf")] }), ME, rarities).tier).toBe(
      "dnf",
    );
  });

  it("reads the receiving side off the offer rather than assuming the inbox", () => {
    // Same offer, the other person. They receive what the RECIPIENT gave.
    expect(arrivalRarity(offer(), THEM, rarities).tier).toBe("dnf");
    expect(arrivalRarity(offer(), ME, rarities).tier).toBe("champion");
  });

  it("takes the rarest of several, because one accept fires one burst", () => {
    expect(
      arrivalRarity(
        offer({ proposerGives: [roster("ep-base"), roster("ep-champ"), roster("ep-dnf")] }),
        ME,
        rarities,
      ).tier,
    ).toBe("champion");
  });

  it("lets a secret outrank every roster tier", () => {
    // Not a judgement call about which is rarer so much as arithmetic: a secret
    // has no RarityTier, so there is nothing for rarityRank to compare.
    expect(
      arrivalRarity(offer({ proposerGives: [roster("ep-champ"), secret()] }), ME, rarities),
    ).toBe(SECRET_RARITY);
  });

  it("falls back to base for a card the bundle has no tier for", () => {
    // The bundle can be a render behind the offer, and a burst is not worth a
    // thrown error on the screen that has just moved somebody's cards.
    expect(arrivalRarity(offer({ proposerGives: [roster("ep-unknown")] }), ME, rarities).tier).toBe(
      "base",
    );
    expect(arrivalRarity(undefined, ME, rarities).tier).toBe("base");
    expect(arrivalRarity(offer({ proposerGives: [] }), ME, rarities).tier).toBe("base");
  });
});

describe("offer perspective helpers", () => {
  it("reads an offer from either side of the table", () => {
    const a = { kind: "secret", pullId: "a", name: "A" } as unknown as TradeItemView;
    const b = { kind: "secret", pullId: "b", name: "B" } as unknown as TradeItemView;
    const offer = {
      proposerId: "p1",
      recipientId: "p2",
      proposerGives: [a],
      recipientGives: [b],
      gone: { proposerGave: [{ kind: "secret", name: "C" }], recipientGave: [] },
    } as unknown as TradeOfferView;
    expect(offerPerspective(offer, "p1")).toEqual({
      iAmProposer: true,
      theirId: "p2",
      iGive: [a],
      iGet: [b],
      gaveSince: [{ kind: "secret", name: "C" }],
      gotSince: [],
    });
    expect(offerPerspective(offer, "p2")).toEqual({
      iAmProposer: false,
      theirId: "p1",
      iGive: [b],
      iGet: [a],
      gaveSince: [],
      gotSince: [{ kind: "secret", name: "C" }],
    });
  });

  it("sorts statuses into live, won, dead and quiet", () => {
    expect(offerStatusTone("pending")).toBe("live");
    expect(offerStatusTone("accepted")).toBe("won");
    for (const s of ["declined", "cancelled", "voided"]) expect(offerStatusTone(s)).toBe("dead");
    expect(offerStatusTone("from-the-future")).toBe("quiet");
  });

  it("names a card without its tier or finish", () => {
    expect(tradeItemBareName({ kind: "secret", name: "Gary" }, () => "x")).toBe("Gary");
    expect(tradeItemBareName({ kind: "roster", eventParticipantId: "ep" }, (id) => `${id}!`)).toBe(
      "ep!",
    );
  });
});
