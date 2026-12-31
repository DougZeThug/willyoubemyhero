// The dust desk's cache keys, spelled elsewhere and once wrong here. Also the terms every deal is
// read on first: SQL lets any secret sell, so they alone guard a vanished mythic.
import {
  collectionTrophiesKey,
  dustBalanceKey,
  mySecretsKey,
  packStatusKey,
  tradeSparesKey,
} from "@/lib/query-keys";
import { rarityStyle } from "@/lib/card-rarity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TradeItemView } from "@/lib/trades";
import { bigCollection } from "@/test/big-collection";
import { createQueryWrapper } from "@/test/query";
import { DUST_PRICES, SELL_BY_SECRET_TIER } from "@/lib/dust";
import { toast } from "sonner";
import { DustShopPanel } from "./dust-shop";
import { engine, resetIntroductions } from "@/test/introductions";
import { secretLadder } from "@/lib/reveal-ladder";

const ME = "11111111-1111-4111-8111-111111111111";
const ACTOR = `m:${ME}`;
const EVENT = "22222222-2222-4222-8222-222222222222";

const buyFn = vi.hoisted(() => vi.fn());
const millFn = vi.hoisted(() => vi.fn());
const rerollFn = vi.hoisted(() => vi.fn());
const sparesFn = vi.hoisted(() => vi.fn());
const sellFn = vi.hoisted(() => vi.fn());
const mineFn = vi.hoisted(() => vi.fn());

// Sentinels let useServerFn tell the functions apart; a real createServerFn would reach the
// network.
vi.mock("@/lib/dust.functions", () => ({
  buyBonusSecretPull: "fn:buy",
  millCardCopy: "fn:mill",
  rerollCopyEdition: "fn:reroll",
  sellSecretCard: "fn:sell",
}));

vi.mock("@/lib/trades.functions", () => ({ getTradeSpares: "fn:spares" }));
vi.mock("@/lib/secret-cards.functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/secret-cards.functions")>()),
  getMySecrets: "fn:mine",
}));
// jsdom has no canvas for it.
vi.mock("@/lib/card-confetti", () => ({ celebrateSecret: vi.fn() }));
vi.mock("@/lib/intro-films", () => import("@/test/introductions"));
vi.mock("@/lib/card-sfx", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/card-sfx")>()),
  cardAudio: vi.fn(() => null),
}));
import { cardAudio } from "@/lib/card-sfx";

vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) =>
    ({
      "fn:buy": buyFn,
      "fn:mill": millFn,
      "fn:reroll": rerollFn,
      "fn:sell": sellFn,
      "fn:spares": sparesFn,
      "fn:mine": mineFn,
    })[fn as string] ?? buyFn,
}));

vi.mock("sonner", () => ({ toast: vi.fn() }));

// null, not undefined, for "still loading": undefined would pick up the default.
function renderShop(
  given: number | null = DUST_PRICES.bonusPull,
  more: Partial<React.ComponentProps<typeof DustShopPanel>> = {},
) {
  const { wrapper: Wrapper, client } = createQueryWrapper();
  const invalidate = vi.spyOn(client, "invalidateQueries") as unknown as Invalidate;
  const { unmount } = render(
    <Wrapper>
      <DustShopPanel
        balance={given ?? undefined}
        participantId={ME}
        eventId={EVENT}
        nameFor={() => "Alice Ace"}
        lookup={() => ({ name: "Alice Ace", frontUrl: null, rarity: rarityStyle("base") })}
        heldOf={() => 3}
        {...more}
      />
    </Wrapper>,
  );
  return { client, invalidate, unmount };
}

type Invalidate = { mock: { calls: [{ queryKey: unknown }][] } };

/** Every key the component asked to refresh, stringified so they compare by value. */
const keys = (invalidate: Invalidate) =>
  invalidate.mock.calls.map((c) => JSON.stringify(c[0].queryKey));
const key = (k: unknown) => JSON.stringify(k);
const SPARES_KEY = ["dust-spares", ME];

type Spares = { ownedRoster?: object[]; roster?: object[]; secrets?: object[] };
/** What getTradeSpares answers: the shop's three lists. */
const holding = ({ ownedRoster = [], roster = [], secrets = [] }: Spares) =>
  sparesFn.mockResolvedValue({ participantId: ME, ownedRoster, roster, secrets, blocked: [] });
const rosterCopy = (copyId: string, assertedBy = "server") => ({
  copyId,
  eventParticipantId: "ep-1",
  edition: "gold",
  assertedBy,
});
const secretCopy = (pullId: string, name: string, tier: string, over: object = {}) => ({
  pullId,
  cardId: `card of ${name}`,
  name,
  artUrl: null,
  tier,
  collection: null,
  lastCopy: false,
  viewerOwns: true,
  ...over,
});
const tap = async (name: RegExp | string) =>
  userEvent.click(await screen.findByRole("button", { name }));
/** Open a counter, and answer for what is lying on it. */
async function at(
  counter: "Bonus secret pull" | "Burn a spare" | "Sell a secret" | "Re-roll a finish",
) {
  await tap(new RegExp(`^${counter}`, "i"));
  return within(await screen.findByRole("dialog", { name: counter }));
}
/** A card's row on the open counter. */
const pick = async (sheet: ReturnType<typeof within>, name: string | RegExp) =>
  userEvent.click(await sheet.findByRole("button", { name }));

beforeEach(() => {
  vi.clearAllMocks();
  holding({});
  // The sheet is a vaul Drawer, which claims the pointer on press; jsdom has no capture.
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

describe("buying a pull", () => {
  async function buy(answer: object) {
    buyFn.mockResolvedValue(answer);
    const shop = renderShop();
    await at("Bonus secret pull");
    await tap(/buy for/i);
    await waitFor(() => expect(buyFn).toHaveBeenCalled());
    return shop;
  }
  const bought = (pull: object, balance = 0) => ({
    ok: true,
    price: DUST_PRICES.bonusPull,
    balance,
    pull: { completedCollection: null, ...pull },
  });

  it("refreshes the secret queries on the actor and both spares lists, and writes the balance in", async () => {
    // Keys are ["daily-secret", "m:<uuid>"], so a bare uuid matched nothing. The bought row is
    // granted, so sellable and offerable at once, and neither list has realtime.
    const { invalidate, client } = await buy(bought({ duplicate: true, cardId: "sc-new" }, 25));
    const seen = keys(invalidate);
    expect(seen).toContain(key(packStatusKey(ACTOR)));
    expect(seen).toContain(key(mySecretsKey(ACTOR)));
    // And never the bare id, which is the shape that silently matched nothing.
    expect(seen).not.toContain(key(packStatusKey(ME)));
    // The shop's own "Sell a secret" list, and the Trading Post's, which read the
    // same spares under two different keys.
    expect(seen).toContain(key(SPARES_KEY));
    expect(seen).toContain(key(tradeSparesKey(ME)));
    // dust_ledger is not published to realtime, and the response already carries
    // the number — a round trip here would show a stale one behind the ceremony.
    await waitFor(() => expect(client.getQueryData(dustBalanceKey(ME))).toEqual({ balance: 25 }));
  });

  it.each([
    [
      "refreshes the trophy shelf when the pull finished a set",
      { collection: "set-a", size: 2 },
      true,
    ],
    ["leaves the trophy shelf alone on an ordinary pull", null, false],
  ])("%s", async (_, completedCollection, refreshed) => {
    const { invalidate } = await buy(bought({ completedCollection }));
    expect(keys(invalidate).includes(key(collectionTrophiesKey()))).toBe(refreshed);
  });

  it("asks for the same pull again after a lost answer, even from a panel opened since", async () => {
    // 150 dust may be gone already. Whoever goes to look at the shelf and comes back to try
    // again must be answered with the pull they paid for, and not sold a second one.
    buyFn.mockRejectedValue(new Error("no signal"));
    const first = renderShop();
    await at("Bonus secret pull");
    await tap(/buy for/i);
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Could not buy that just now"));
    first.unmount();

    const again = await buy(bought({ cardId: "sc-new" }));
    const sent = () => buyFn.mock.calls.map((c) => (c[0] as { data: { requestId: string } }).data.requestId); // prettier-ignore
    expect(sent()[1]).toBe(sent()[0]);
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Pull bought — check your secrets"));
    again.unmount();

    await buy(bought({ cardId: "sc-newer" }));
    expect(sent()[2]).not.toBe(sent()[0]);
  });

  it("shows the card it bought with its introduction, whose sound the tap has woken", async () => {
    resetIntroductions();
    vi.mocked(cardAudio).mockReturnValue(null);
    const card = { id: "sc-new", name: "Pickles", flavour: null, foil: "rosette", borderFx: "spin", collection: null, artUrl: null, backUrl: null, tier: "common", firstPulledOn: "2026-07-28", count: 1, ownerCount: 1 }; // prettier-ignore
    mineFn.mockResolvedValue({ cards: [{ ...card, intro: "/new.intro.webp" }], pulled: 1 });
    await buy(bought({ duplicate: false, cardId: "sc-new" }));
    expect(cardAudio).toHaveBeenCalledBefore(buyFn);
    // `hidden`: the sheet's way out is an animation, which never ends in jsdom, and until it
    // does everything outside it is hidden from the accessibility tree.
    const film = await screen.findByRole("dialog", { name: "Your new card", hidden: true }, { timeout: secretLadder("common").ms + 2_000 }); // prettier-ignore
    await waitFor(() => expect(engine.film.play).toHaveBeenCalled());
    act(() => engine.last().onEnd());
    await waitFor(() => expect(film).not.toBeInTheDocument());
    expect(screen.getByTestId("bought-pull-done")).not.toHaveClass("invisible");
    vi.unstubAllGlobals();
  });

  it("refreshes nothing when the purchase was refused", async () => {
    const { invalidate, client } = await buy({ ok: false, reason: "insufficient", balance: 20 });
    expect(keys(invalidate)).not.toContain(key(packStatusKey(ACTOR)));
    expect(client.getQueryData(dustBalanceKey(ME))).toBeUndefined();
  });
});

describe("the terms of a pull", () => {
  it("says what it costs, what is left, and what it may turn out to be", async () => {
    renderShop(320);
    const sheet = await at("Bonus secret pull");
    expect(buyFn).not.toHaveBeenCalled();
    expect(sheet.getByText(`320 → ${320 - DUST_PRICES.bonusPull}`)).toBeInTheDocument();
    expect(sheet.getByText(/can be one you already have/i)).toBeInTheDocument();
    expect(sheet.getByText(/doesn't touch your free pull/i)).toBeInTheDocument();
  });

  it("counts the shortfall and will not sell when the purse is short", async () => {
    renderShop(DUST_PRICES.bonusPull - 30);
    const sheet = await at("Bonus secret pull");
    expect(sheet.getByText("30 more dust to go.")).toBeInTheDocument();
    expect(sheet.getByRole("button", { name: /buy for/i })).toBeDisabled();
    // A balance below zero is not a balance.
    expect(sheet.queryByText(/→/)).toBeNull();
  });
});

describe("re-rolling a finish", () => {
  const ONLY_COPY = "55555555-5555-4555-8555-555555555555";

  it("offers a card you hold only one of, with a fresh request id per tap, and refreshes on landing", async () => {
    // Held once, so it is absent from `roster` — and present in `ownedRoster`,
    // which is the whole reason that field exists.
    holding({ ownedRoster: [rosterCopy(ONLY_COPY, "client")] });
    rerollFn.mockResolvedValue({ ok: true, price: DUST_PRICES.reroll, from: "gold", to: "platinum", eventParticipantId: "ep-1", balance: 10 }); // prettier-ignore
    const { invalidate, client } = renderShop();
    const sheet = await at("Re-roll a finish");
    await pick(sheet, /alice ace/i);
    // Read first, and it says the part people get wrong.
    expect(rerollFn).not.toHaveBeenCalled();
    expect(sheet.getByText(/replaces this one, and it can go down/i)).toBeInTheDocument();
    await pick(sheet, /re-roll for/i);
    await waitFor(() => expect(rerollFn).toHaveBeenCalledTimes(1));
    expect(keys(invalidate)).toContain(key(SPARES_KEY));
    expect(client.getQueryData(dustBalanceKey(ME))).toEqual({ balance: 10 });

    // One gamble is never replayed. The purse is topped back up to pay for the second.
    act(() => client.setQueryData(dustBalanceKey(ME), { balance: 500 }));
    await pick(sheet, "Done");
    await pick(sheet, /alice ace/i);
    await pick(sheet, /re-roll for/i);
    await waitFor(() => expect(rerollFn).toHaveBeenCalledTimes(2));
    const sent = rerollFn.mock.calls.map((c) => (c[0] as { data: { requestId: string; cardCopyId: string } }).data); // prettier-ignore
    expect(sent[0].requestId).not.toBe(sent[1].requestId);
    // And both name the copy, which is the half the RPC actually acts on.
    expect(sent.map((d) => d.cardCopyId)).toEqual([ONLY_COPY, ONLY_COPY]);
  });

  it("shows both finishes when it lands, because it can go down", async () => {
    holding({ ownedRoster: [rosterCopy(ONLY_COPY)] });
    rerollFn.mockResolvedValue({ ok: true, from: "gold", to: "platinum", balance: 10 });
    renderShop();
    const sheet = await at("Re-roll a finish");
    await pick(sheet, /alice ace/i);
    await pick(sheet, /re-roll for/i);
    const result = await sheet.findByRole("status");
    expect(result).toHaveTextContent(/Alice Ace.*Gold.*became.*Platinum/);
  });

  it("is a spares-only list at the burn counter", async () => {
    holding({ ownedRoster: [rosterCopy(ONLY_COPY)] });
    renderShop();
    const sheet = await at("Burn a spare");
    expect(await sheet.findByText("No spares yet.")).toBeInTheDocument();
  });

  it("calls out a finish from before the server settled them, and only that", async () => {
    holding({ ownedRoster: [rosterCopy(ONLY_COPY, "client")] });
    renderShop();
    const sheet = await at("Re-roll a finish");
    expect(await sheet.findByText("unsettled")).toBeInTheDocument();
  });

  it("counts the shortfall when the purse is under the price", async () => {
    holding({ ownedRoster: [rosterCopy(ONLY_COPY)] });
    renderShop(DUST_PRICES.reroll - 7);
    const sheet = await at("Re-roll a finish");
    expect(sheet.getByText("7 more dust to go.")).toBeInTheDocument();
    await pick(sheet, /alice ace/i);
    expect(sheet.getByRole("button", { name: /re-roll for/i })).toBeDisabled();
  });

  it("says nothing about a shortfall while the balance is still unknown", async () => {
    holding({ ownedRoster: [rosterCopy(ONLY_COPY)] });
    renderShop(null);
    const sheet = await at("Re-roll a finish");
    await sheet.findByRole("button", { name: /alice ace/i });
    expect(sheet.queryByText(/more dust to go/i)).toBeNull();
  });
});

describe("selling a secret", () => {
  const PULL = "66666666-6666-4666-8666-666666666666";
  const withSecret = (over: object = {}) =>
    holding({ secrets: [secretCopy(PULL, "Gary The Grill", "legendary", over)] });
  const sold = {
    ok: true,
    awarded: SELL_BY_SECRET_TIER.legendary,
    tier: "legendary",
    secretCardId: "sc-gary",
    balance: 320,
  };

  it("quotes the copy's own level, sells the pull row, and refreshes the vault on the actor", async () => {
    // Mythic and common dupes once both paid 25. Keys need the "m:" prefix, or the sold card
    // lingers.
    const others = ["common", "rare"].map((t) => secretCopy(`p-${t}`, "Gary The Grill", t));
    holding({ secrets: [secretCopy(PULL, "Gary The Grill", "legendary"), ...others] });
    sellFn.mockResolvedValue(sold);
    const { invalidate, client } = renderShop(20);
    const sheet = await at("Sell a secret");
    await pick(sheet, /gary the grill/i);
    await pick(sheet, /^Level \d of 5 ?Legendary/);
    expect(sheet.getByText("3 → 2")).toBeInTheDocument();
    expect(sheet.getByText(`20 → ${20 + SELL_BY_SECRET_TIER.legendary}`)).toBeInTheDocument();
    await pick(sheet, `Sell for ${SELL_BY_SECRET_TIER.legendary} dust`);
    await waitFor(() => expect(sellFn).toHaveBeenCalled());
    // What the sheet had just said goes along, for the database to hold the sale to.
    const agreed = { finish: "legendary", pays: SELL_BY_SECRET_TIER.legendary, keeps: ["common", "rare"] }; // prettier-ignore
    expect(sellFn).toHaveBeenCalledWith({ data: { secretPullId: PULL, agreed } });
    const seen = keys(invalidate);
    expect(seen).toContain(key(SPARES_KEY));
    expect(seen).toContain(key(mySecretsKey(ACTOR)));
    expect(seen).toContain(key(packStatusKey(ACTOR)));
    expect(seen).not.toContain(key(mySecretsKey(ME)));
    // Written straight in, never refetched — same rule as every other mutation.
    expect(client.getQueryData(dustBalanceKey(ME))).toEqual({ balance: 320 });
  });

  // There is no last-copy rule in SQL: any secret sells, which is the feature. So these terms are
  // the only thing between a thumb and a vanished mythic.
  it("warns before a last copy leaves, and lets go of it", async () => {
    withSecret({ lastCopy: true });
    renderShop();
    const sheet = await at("Sell a secret");
    // Not in the list until it is asked for: nobody should burn their way into an only copy.
    expect(sheet.queryByRole("button", { name: /gary the grill/i })).toBeNull();
    await pick(sheet, /include last copies/i);
    await pick(sheet, /gary the grill/i);
    expect(sheet.getByText(/^Last copy of/)).toHaveTextContent(/it leaves your vault/i);
    await pick(sheet, "Pick another");
    expect(sheet.queryByText(/^Last copy of/)).toBeNull();
    expect(sellFn).not.toHaveBeenCalled();
  });

  it("warns of nothing when another copy stays", async () => {
    withSecret();
    renderShop();
    const sheet = await at("Sell a secret");
    await pick(sheet, /gary the grill/i);
    expect(sheet.queryByText(/leaves your vault/i)).toBeNull();
    expect(sheet.getByText(/cannot be taken back/i)).toBeInTheDocument();
  });

  it("refreshes nothing when the sale was refused", async () => {
    withSecret();
    sellFn.mockResolvedValue({ ok: false, reason: "staked" });
    const { invalidate, client } = renderShop();
    const sheet = await at("Sell a secret");
    await pick(sheet, /gary the grill/i);
    await pick(sheet, /sell for/i);
    await waitFor(() => expect(sellFn).toHaveBeenCalled());
    expect(keys(invalidate)).not.toContain(key(mySecretsKey(ACTOR)));
    expect(client.getQueryData(dustBalanceKey(ME))).toBeUndefined();
  });
});

describe("a secret's terms being read while the collection changes", () => {
  const rare = secretCopy("rare", "Kit Moss", "rare", { cardId: "of-lake-house" });
  const common = secretCopy("common", "Kit Moss", "common", { cardId: "of-lake-house" });
  const last = { ...rare, lastCopy: true };
  const PAYS = SELL_BY_SECRET_TIER.rare;
  type Sheet = ReturnType<typeof within>;
  const go = (sheet: Sheet) => sheet.getByRole("button", { name: `Sell for ${PAYS} dust` });
  /** The call that sells the rare one, with the copies the sheet had said would stay. */
  const sale = (keeps: string[]) => [
    { data: { secretPullId: "rare", agreed: { finish: "rare", pays: PAYS, keeps } } },
  ];
  /** The rare one of the two on the counter, and its terms open. */
  async function reading() {
    holding({ secrets: [rare, common] });
    const shop = renderShop();
    const sheet = await at("Sell a secret");
    await pick(sheet, /Kit Moss/);
    // The copy that IS rare, and not the one whose line says that a rare one stays.
    await pick(sheet, /^Level \d of 5 ?Rare/);
    /** Something of theirs moved, and this phone asks again. */
    const moved = async (secrets: object[]) => {
      holding({ secrets });
      await act(() => shop.client.invalidateQueries());
    };
    return { sheet, moved };
  }
  beforeEach(() => {
    sellFn.mockResolvedValue({ ok: true, awarded: PAYS, tier: "rare", secretCardId: "x", balance: 1 }); // prettier-ignore
  });

  it("stops at the last copy once the other one is gone, and sells it after a word", async () => {
    const { sheet, moved } = await reading();
    expect(sheet.getByText("2 → 1")).toBeInTheDocument();
    expect(sheet.queryByText(/leaves your vault/)).toBeNull();
    // Beside the count, and with the button for whoever goes by ear.
    expect(go(sheet)).toBeEnabled();
    expect(go(sheet)).toHaveAccessibleDescription("You keep Common");

    await moved([last]);
    const warning = await sheet.findByRole("alert");
    expect(warning).toHaveTextContent("This is now your last copy of Kit Moss. If you sell it, it leaves your vault."); // prettier-ignore
    expect(sheet.getByText("1 → 0")).toBeInTheDocument();
    expect(sheet.queryByText("You keep")).toBeNull();
    expect(sheet.getByText("Last copy")).toBeInTheDocument();
    const stopped = sheet.getByRole("button", { name: "See the warning" });
    expect(stopped).toBeDisabled();
    expect(stopped).toHaveAccessibleDescription(/now your last copy/);

    await pick(sheet, "Got it");
    expect(sellFn).not.toHaveBeenCalled();
    await waitFor(() => expect(go(sheet)).toHaveFocus());
    expect(sheet.getByText(/^Last copy of/)).toHaveTextContent(/it leaves your vault/);
    await userEvent.click(go(sheet));
    await waitFor(() => expect(sellFn.mock.calls).toEqual([sale([])]));
  });

  it("takes the warning back when another copy comes in, and asks again when it goes", async () => {
    holding({ secrets: [last] });
    const { client } = renderShop();
    const sheet = await at("Sell a secret");
    await pick(sheet, /include last copies/i);
    await pick(sheet, /Kit Moss/);
    // Chosen as the last one, with the warning over the button: nothing is asked twice.
    expect(sheet.getByText(/^Last copy of/)).toBeInTheDocument();
    expect(go(sheet)).toBeEnabled();

    holding({ secrets: [rare, common] });
    await act(() => client.invalidateQueries());
    await waitFor(() => expect(sheet.queryByText(/leaves your vault/)).toBeNull());
    expect(sheet.getByRole("alert")).toHaveTextContent("You now keep Common.");
    await pick(sheet, "Got it");
    expect(go(sheet)).toBeEnabled();

    holding({ secrets: [last] });
    await act(() => client.invalidateQueries());
    expect(await sheet.findByRole("alert")).toHaveTextContent(/now your last copy/);
    expect(sheet.getByRole("button", { name: "See the warning" })).toBeDisabled();
  });

  it.each([
    [
      "is gone, for its twin",
      [{ ...last, pullId: "twin" }],
      "This copy is no longer in your vault.",
    ],
    ["went up for sale", [{ ...rare, committed: "market" }, common], "This copy is up for sale, so the house can’t take it."], // prettier-ignore
    ["went into an offer", [{ ...rare, committed: "offer" }, common], "This copy is in a pending offer, so the house can’t take it."], // prettier-ignore
  ])("sells nothing once the copy %s", async (_, secrets, says) => {
    const { sheet, moved } = await reading();
    await moved(secrets);
    expect(await sheet.findByRole("alert")).toHaveTextContent(says);
    expect(sheet.queryByRole("button", { name: /^Sell for/ })).toBeNull();
    expect(sheet.queryByText("Copies held")).toBeNull();
    await pick(sheet, "Pick another");
    expect(await sheet.findByRole("button", { name: /Kit Moss|last copies/ })).toBeInTheDocument();
    expect(sellFn).not.toHaveBeenCalled();
  });

  it("sells nothing while the collection cannot be read, and goes on once it can", async () => {
    const { sheet, moved } = await reading();
    sparesFn.mockRejectedValue(new Error("offline"));
    await userEvent.click(go(sheet));
    expect(await sheet.findByRole("alert")).toHaveTextContent("Could not check your copies just now, so nothing is sold."); // prettier-ignore
    expect(sheet.queryByRole("button", { name: /^Sell for/ })).toBeNull();
    expect(sellFn).not.toHaveBeenCalled();

    holding({ secrets: [rare, common] });
    await pick(sheet, "Try again");
    await waitFor(() => expect(go(sheet)).toBeEnabled());
    expect(sheet.queryByRole("alert")).toBeNull();
    await moved([rare, common]);
    expect(go(sheet)).toBeEnabled();
  });

  // Nothing tells this phone what another one sold. The server lets somebody's only secret go
  // without a word, and a sale to the house is final, so it is asked once more before that.
  it.each([
    ["the other copy went", [last], /now your last copy/, "Got it"],
    ["this copy went", [{ ...common, lastCopy: true }], /no longer in your vault/, "Pick another"],
    ["this copy went up for sale", [{ ...rare, committed: "market" }, common], /is up for sale/, "Pick another"], // prettier-ignore
    ["the other one went up for sale", [rare, { ...common, committed: "market" }], "You now keep Common (up for sale).", "Got it"], // prettier-ignore
    ["the other one went into an offer", [rare, { ...common, committed: "offer" }], "You now keep Common (in a pending offer).", "Got it"], // prettier-ignore
    ["the other one is another finish", [rare, { ...common, tier: "epic" }], "You now keep Epic.", "Got it"], // prettier-ignore
    ["a third came in", [rare, common, { ...common, pullId: "third" }], "You now keep 2 × Common.", "Got it"], // prettier-ignore
    ["what it pays changed", [{ ...rare, tier: "epic" }, common], "This one is now Epic.", "Got it"], // prettier-ignore
  ])(
    "asks once more before it sells, and stops when %s unheard",
    async (_, secrets, says, next) => {
      const { sheet } = await reading();
      holding({ secrets });
      await userEvent.click(go(sheet));
      expect(await sheet.findByRole("alert")).toHaveTextContent(says);
      await userEvent.tab();
      expect(sheet.getByRole("button", { name: next })).toHaveFocus();
      expect(sheet.queryByRole("button", { name: /^Sell for/ })).toBeNull();
      expect(sellFn).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
    },
  );

  it("says at the burn as well which copies stay", async () => {
    const twin = rosterCopy("second");
    const roster = [rosterCopy("first"), { ...twin, edition: "standard" }, { ...twin, copyId: "3", committed: "offer" }]; // prettier-ignore
    holding({ ownedRoster: roster, roster });
    renderShop();
    const sheet = await at("Burn a spare");
    await pick(sheet, /alice ace/i);
    await pick(sheet, /^Standard/);
    expect(sheet.getByText("You keep").parentElement).toHaveTextContent(
      "Gold and Gold (in a pending offer)",
    );
  });

  it.each([
    ["as they came the first time", (list: object[]) => list],
    ["in another order the next time", (list: object[]) => [...list].reverse()],
  ])("sells one of many with nothing changed, the copies listed %s", async (_, next) => {
    // The server promises no order, and the list on the screen has its own.
    const many = [rare, common, { ...rare, pullId: "listed", committed: "market" }, { ...common, pullId: "epic", tier: "epic" }, { ...rare, pullId: "third" }]; // prettier-ignore
    holding({ secrets: many });
    renderShop();
    const sheet = await at("Sell a secret");
    await pick(sheet, /Kit Moss/);
    await pick(sheet, /^Level \d of 5 ?Epic/);
    expect(sheet.getByText("You keep").parentElement).toHaveTextContent("Common, 2 × Rare and Rare (up for sale)"); // prettier-ignore
    holding({ secrets: next(many) });
    await userEvent.click(sheet.getByRole("button", { name: /^Sell for \d+ dust$/ }));
    await waitFor(() => expect(sellFn).toHaveBeenCalledTimes(1));
    const { secretPullId, agreed } = sellFn.mock.calls[0][0].data;
    expect(secretPullId).toBe("epic");
    // In any order here as well: the database sorts both before it compares them.
    expect(agreed.keeps.sort()).toEqual(["common", "rare", "rare", "rare:market"]);
  });

  it("shows what stays now, and sells that very copy once that has been read", async () => {
    const { sheet } = await reading();
    holding({ secrets: [rare, { ...common, committed: "market" }] });
    await userEvent.click(go(sheet));
    const alert = await sheet.findByRole("alert");
    expect(alert).toHaveTextContent("Your copies just changed. You now keep Common (up for sale).");
    expect(sheet.getByRole("button", { name: "See what changed" })).toBeDisabled();
    expect(sheet.getByText("2 → 1")).toBeInTheDocument();

    await pick(sheet, "Got it");
    expect(sheet.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(go(sheet)).toHaveFocus());
    expect(go(sheet)).toHaveAccessibleDescription("You keep Common (up for sale)");
    expect(sellFn).not.toHaveBeenCalled();
    await userEvent.click(go(sheet));
    await waitFor(() => expect(sellFn.mock.calls).toEqual([sale(["common:market"])]));
  });

  it("says so to somebody who had closed it by then", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { sheet } = await reading();
      let answer = (_: unknown) => {};
      sparesFn.mockReturnValue(new Promise((done) => (answer = done)));
      await userEvent.click(go(sheet));
      // It can only be closed once the answer is long overdue.
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      await userEvent.keyboard("{Escape}");
      await act(async () => answer({ participantId: ME, ownedRoster: [], roster: [], secrets: [last], blocked: [] })); // prettier-ignore
      await waitFor(() => expect(toast).toHaveBeenCalledWith("Not sold. Your copies just changed"));
      expect(sellFn).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("puts the new terms up when only the database saw the change, and sells on those", async () => {
    // Another phone sold the common one after this one had looked for the last time.
    const { sheet } = await reading();
    sellFn.mockImplementationOnce(async () => {
      holding({ secrets: [last] });
      return { ok: false, reason: "changed" };
    });
    await userEvent.click(go(sheet));
    expect(await sheet.findByRole("alert")).toHaveTextContent(/now your last copy of Kit Moss/);
    expect(sheet.getByRole("button", { name: "See the warning" })).toBeDisabled();
    expect(sellFn.mock.calls).toEqual([sale(["common"])]);

    await pick(sheet, "Got it");
    expect(sellFn).toHaveBeenCalledTimes(1);
    await userEvent.click(go(sheet));
    await waitFor(() => expect(sellFn.mock.calls).toEqual([sale(["common"]), sale([])]));
  });

  it("sells when it was another card of the same name that changed", async () => {
    const wags = { cardId: "of-wags", lastCopy: true };
    const { sheet } = await reading();
    holding({ secrets: [rare, common, secretCopy("w", "Kit Moss", "epic", wags)] });
    await userEvent.click(go(sheet));
    await waitFor(() => expect(sellFn.mock.calls).toEqual([sale(["common"])]));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(`Sold Kit Moss · +${PAYS} dust`));
  });
});

describe("toasts", () => {
  const COPY = "77777777-7777-4777-8777-777777777777";
  const PULL = "88888888-8888-4888-8888-888888888888";

  beforeEach(() => {
    holding({
      ownedRoster: [rosterCopy(COPY)],
      roster: [rosterCopy(COPY)],
      secrets: [secretCopy(PULL, "Gary The Grill", "rare")],
    });
  });

  // An old server answered `too_fresh` for listed pulls, which read as a bug; none since
  // 20260930120000.
  it.each([
    ["burn", millFn, "Burn a spare", /burn for/i],
    ["sale", sellFn, "Sell a secret", /sell for/i],
  ] as const)("say an older server's same-day %s refusal in words", async (_, fn, counter, go) => {
    fn.mockResolvedValue({ ok: false, reason: "too_fresh" });
    renderShop();
    const sheet = await at(counter);
    await pick(sheet, /alice ace|gary the grill/i);
    await pick(sheet, go);
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Today's pull can be dusted from tomorrow")); // prettier-ignore
  });

  it("name who was burned and for how much", async () => {
    millFn.mockResolvedValue({ ok: true, awarded: 40, balance: 90 });
    renderShop();
    const sheet = await at("Burn a spare");
    await pick(sheet, /alice ace/i);
    expect(sheet.getByText(/destroys this copy/i)).toBeInTheDocument();
    await pick(sheet, /burn for/i);
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Burned Alice Ace · +40 dust"));
    // The name is for the toast only. What reaches the server is the copy id and
    // nothing else: it is the client's word for who, and the server never needs it.
    expect(millFn).toHaveBeenCalledWith({ data: { cardCopyId: COPY, agreed: { finish: "gold", pays: 40, keeps: [] } } }); // prettier-ignore
  });

  it("say that nothing was burned when the copies had changed, and go back to the list", async () => {
    millFn.mockResolvedValue({ ok: false, reason: "changed" });
    renderShop();
    const sheet = await at("Burn a spare");
    await pick(sheet, /alice ace/i);
    await pick(sheet, /burn for/i);
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Not burned. Your copies just changed"));
    expect(await sheet.findByRole("button", { name: /alice ace/i })).toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: /burn for/i })).toBeNull();
  });

  it("name the secret sold and for how much", async () => {
    sellFn.mockResolvedValue({ ok: true, awarded: 120, balance: 200 });
    renderShop();
    const sheet = await at("Sell a secret");
    await pick(sheet, /gary the grill/i);
    await pick(sheet, /sell for/i);
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Sold Gary The Grill · +120 dust"));
    expect(sellFn).toHaveBeenCalledWith({ data: { secretPullId: PULL, agreed: { finish: "rare", pays: SELL_BY_SECRET_TIER.rare, keeps: [] } } }); // prettier-ignore
  });
});

describe("a failed spares read", () => {
  const COUNTERS = [
    ["Burn a spare", "Couldn't read your spares just now.", "No spares yet."],
    ["Sell a secret", "Couldn't read your secrets just now.", "No secrets yet."],
    ["Re-roll a finish", "Couldn't read your cards just now.", "No cards yet."],
  ] as const;

  it.each(COUNTERS)("says so at %s instead of reading as empty", async (counter, failed, empty) => {
    // spares runs retry:false, so one rejection is the whole outage.
    sparesFn.mockRejectedValue(new Error("boom"));
    renderShop();
    const sheet = await at(counter);
    expect(await sheet.findByText(failed)).toBeInTheDocument();
    expect(sheet.queryByText(empty)).toBeNull();

    sparesFn.mockClear();
    await pick(sheet, "Try again");
    await waitFor(() => expect(sparesFn).toHaveBeenCalledTimes(1));
  });

  it.each(COUNTERS)(
    "keeps the plain line at %s for a read that found nothing",
    async (counter, failed, empty) => {
      renderShop();
      const sheet = await at(counter);
      expect(await sheet.findByText(empty)).toBeInTheDocument();
      expect(sheet.queryByText(failed)).toBeNull();
    },
  );
});

describe("the secrets on the counter", () => {
  async function rows(...secrets: object[]) {
    holding({ secrets });
    renderShop();
    const sheet = await at("Sell a secret");
    await sheet.findAllByRole("listitem");
    return { sheet, items: sheet.getAllByRole("listitem") };
  }
  const v = SELL_BY_SECRET_TIER;

  it("puts one line to a card, best card first, and its copies behind it", async () => {
    // Interleaved on purpose: a flat sort by value would put Loose Leaf's rare
    // between two Gary copies.
    const { sheet, items } = await rows(
      secretCopy("p1", "Gary The Grill", "common"),
      secretCopy("p2", "Loose Leaf", "rare"),
      secretCopy("p3", "Gary The Grill", "legendary"),
      secretCopy("p4", "Sir Barks A Lot", "epic"),
      secretCopy("p5", "Gary The Grill", "rare"),
      secretCopy("p6", "Sir Barks A Lot", "common"),
    );
    expect(
      items.map((li) => /(Gary The Grill|Loose Leaf|Sir Barks A Lot)/.exec(li.textContent)?.[1]),
    ).toEqual(["Gary The Grill", "Sir Barks A Lot", "Loose Leaf"]);
    expect(items[0]).toHaveTextContent(`3 copies, 2 to spareup to+${v.legendary}`);
    await userEvent.click(within(items[0]).getByRole("button"));
    // The plainest first: it is the one most people let go of, and none of it comes back.
    const copies = within(sheet.getByRole("list", { name: "Your copies of Gary The Grill" }));
    expect(copies.getAllByRole("button").map((b) => b.textContent)).toEqual([
      `CommonYou keep Rare and Legendary+${v.common}`,
      `RareYou keep Common and Legendary+${v.rare}`,
      `LegendaryYou keep Common and Rare+${v.legendary}`,
    ]);
  });

  it("sells the copy that was tapped, not the first of its name", async () => {
    sellFn.mockResolvedValue({ ok: true, awarded: v.common, tier: "common", secretCardId: "x", balance: 1 }); // prettier-ignore
    const { sheet, items } = await rows(
      secretCopy("p1", "Gary The Grill", "legendary"),
      secretCopy("p2", "Gary The Grill", "common"),
    );
    await userEvent.click(within(items[0]).getByRole("button"));
    await pick(sheet, /Common.*You keep Legendary/);
    await pick(sheet, `Sell for ${v.common} dust`);
    await waitFor(() =>
      expect(sellFn).toHaveBeenCalledWith({
        data: {
          secretPullId: "p2",
          agreed: { finish: "common", pays: v.common, keeps: ["legendary"] },
        },
      }),
    );
  });

  it("keeps two cards that share a name apart, and one card's copies together", async () => {
    const { items } = await rows(
      secretCopy("p1", "Gary The Grill", "legendary", { cardId: "card-a" }),
      secretCopy("p2", "Gary The Grill", "epic", { cardId: "card-b" }),
      secretCopy("p3", "Gary The Grill", "common", { cardId: "card-a" }),
    );
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("2 copies");
    expect(items[1]).toHaveTextContent("Epic");
  });

  it("marks a last copy and the set on the row itself", async () => {
    const { sheet } = await rows(
      secretCopy("p1", "Gary The Grill", "legendary", { collection: "cornhole", lastCopy: true }),
      secretCopy("p2", "Loose Leaf", "rare"),
    );
    await pick(sheet, /include last copies/i);
    const row = (name: RegExp) => sheet.getByRole("button", { name });
    expect(row(/gary/i)).toHaveTextContent(/last copy/i);
    expect(row(/gary/i)).toHaveTextContent("Cornhole Collection");
    expect(row(/loose leaf/i)).not.toHaveTextContent(/last copy|collection/i);
  });
});

// A copy that is on the market or in an offer is still held. The house refuses it, so it is shown
// with the reason and not with a price.
describe("a copy that is spoken for", () => {
  const v = SELL_BY_SECRET_TIER;
  const mythic = (over: object = {}) => secretCopy("p-mythic", "Gary The Grill", "mythic", over);
  const rare = secretCopy("p-rare", "Gary The Grill", "rare");
  const counter = (name: RegExp) => screen.getByRole("button", { name });

  it("stays in the list, out of reach and out of the sum, until its listing comes down", async () => {
    holding({ secrets: [mythic({ committed: "market" }), rare] });
    const { client } = renderShop();
    // The most the counter pays is what can be sold today.
    await waitFor(() => expect(counter(/sell a secret/i)).toHaveTextContent(`up to+${v.rare}`));
    const sheet = await at("Sell a secret");
    expect(sheet.getByText("1 spare copy, of 1 card.")).toBeInTheDocument();
    const row = sheet.getByRole("button", { name: /Gary The Grill/ });
    expect(row).toHaveTextContent(`2 copies, 1 to spareup to+${v.rare}`);
    await userEvent.click(row);
    const list = () => within(sheet.getByRole("list", { name: "Your copies of Gary The Grill" }));
    expect(list().getAllByRole("listitem")).toHaveLength(2);
    expect(list().getAllByRole("button").map((b) => b.textContent)).toEqual([`RareYou keep Mythic (up for sale)+${v.rare}`]); // prettier-ignore
    expect(list().getByText("Mythic").closest("li")).toHaveTextContent(/^MythicUp for sale$/);

    // Taken off the market, on this phone or another: the next read has it back.
    holding({ secrets: [mythic(), rare] });
    await act(() => client.invalidateQueries());
    await waitFor(() => expect(list().getAllByRole("button")).toHaveLength(2));
    expect(sheet.getByRole("button", { name: /Gary The Grill/ })).toHaveTextContent(`up to+${v.mythic}`); // prettier-ignore
    expect(list().queryByText("Up for sale")).toBeNull();
  });

  it("is not burnt or re-rolled either, and a card with none free pays nothing", async () => {
    const pair = [
      { ...rosterCopy("c1"), committed: "offer" },
      { ...rosterCopy("c2"), committed: "market" },
    ];
    holding({ roster: pair, ownedRoster: pair, secrets: [mythic({ committed: "market", lastCopy: true })] }); // prettier-ignore
    const { unmount } = renderShop();
    const burn = await at("Burn a spare");
    expect(await burn.findByText("No spare copies free right now.")).toBeInTheDocument();
    const row = burn.getByRole("button", { name: /2 copies, none to spare/ });
    expect(row).not.toHaveTextContent(/\+/);
    await userEvent.click(row);
    const copies = within(burn.getByRole("list", { name: /Your copies of/ }));
    expect(copies.queryAllByRole("button")).toEqual([]);
    const [first, second] = copies.getAllByRole("listitem");
    expect(first).toHaveTextContent(/In a pending offer$/);
    expect(second).toHaveTextContent(/Up for sale$/);
    unmount();
    renderShop();
    await waitFor(() => expect(sparesFn).toHaveBeenCalledTimes(2));
    expect(counter(/burn a spare/i)).toHaveTextContent("—");
    expect(counter(/sell a secret/i)).toHaveTextContent("—");
    const roll = await at("Re-roll a finish");
    await userEvent.click(roll.getByRole("button", { name: /2 copies/ }));
    expect(within(roll.getByRole("list", { name: /Your copies of/ })).queryAllByRole("button")).toEqual([]); // prettier-ignore
  });

  it("is asked after again when the house says no, because the list was behind", async () => {
    holding({ secrets: [secretCopy("p-1", "Loose Leaf", "rare")] });
    sellFn.mockResolvedValue({ ok: false, reason: "staked" });
    renderShop();
    const sheet = await at("Sell a secret");
    await pick(sheet, /Loose Leaf/);
    const reads = sparesFn.mock.calls.length;
    holding({ secrets: [{ ...secretCopy("p-1", "Loose Leaf", "rare"), committed: "market" }] });
    await pick(sheet, `Sell for ${v.rare} dust`);
    await waitFor(() => expect(sparesFn.mock.calls.length).toBeGreaterThan(reads));
    // Back in the list at the line they came from, which has nothing left to press.
    await pick(sheet, "Pick another");
    const line = await sheet.findByText("Up for sale");
    expect(line.closest("[data-row]")).toHaveFocus();
    expect(sheet.queryByRole("button", { name: /Loose Leaf/ })).toBeNull();
  });
});

// A returning collector, at each of the three counters that take a card.
describe("a long list on the desk", () => {
  const { spares, secrets } = bigCollection();
  const known = (item: TradeItemView) =>
    item.kind === "secret" ? (secrets.find((c) => c.id === item.cardId)?.people ?? []) : ["Big Ox"];
  beforeEach(() => holding(spares));

  it("sells from the four that are spare before anybody's only copy", async () => {
    renderShop();
    const sheet = await at("Sell a secret");
    expect(await sheet.findByText("4 spare copies, of 4 cards.")).toBeInTheDocument();
    expect(sheet.getAllByRole("listitem")).toHaveLength(4);
    expect(sheet.getByText(/It leaves your vault/)).toBeInTheDocument();
  });

  it("finds a player by the team at the re-roll", async () => {
    renderShop(500, { knownAs: known });
    const sheet = await at("Re-roll a finish");
    expect(await sheet.findAllByRole("listitem")).toHaveLength(18);
    // A finish is not lost with the card, so there is nothing to keep apart here.
    expect(sheet.queryByRole("button", { name: /last copies/i })).toBeNull();
    await userEvent.type(sheet.getByRole("searchbox"), "ox");
    expect(sheet.getAllByRole("listitem")).toHaveLength(18);
    await userEvent.type(sheet.getByRole("searchbox"), "zz");
    expect(sheet.queryAllByRole("listitem")).toHaveLength(0);
  });

  it("finds the person on a secret", async () => {
    renderShop(500, { knownAs: known });
    const sheet = await at("Sell a secret");
    await sheet.findAllByRole("listitem");
    await userEvent.type(sheet.getByRole("searchbox"), secrets[38]!.people![0]!);
    expect(sheet.getByRole("button", { name: new RegExp(secrets[38]!.name) })).toBeInTheDocument();
  });
});

describe("the desk itself", () => {
  it("says at each counter the part that must be seen without a tap", () => {
    renderShop();
    expect(screen.getByRole("button", { name: /burn a spare/i })).toHaveTextContent(/always keep one/i); // prettier-ignore
    expect(screen.getByRole("button", { name: /sell a secret/i })).toHaveTextContent(/even your last/i); // prettier-ignore
    expect(screen.getByRole("button", { name: /re-roll a finish/i })).toHaveTextContent(/can go down/i); // prettier-ignore
    expect(screen.getByRole("button", { name: /bonus secret pull/i })).toHaveTextContent(String(DUST_PRICES.bonusPull)); // prettier-ignore
  });

  it("says the most a counter can pay for what you hold, and a dash for nothing", async () => {
    holding({ secrets: [secretCopy("p1", "A", "rare"), secretCopy("p2", "B", "epic")] });
    renderShop();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /sell a secret/i })).toHaveTextContent(
        `up to+${SELL_BY_SECRET_TIER.epic}`,
      ),
    );
    expect(screen.getByRole("button", { name: /burn a spare/i })).toHaveTextContent("—");
  });

  it("keeps the price table closed by default, with its rungs in the DOM, and opens it on click", async () => {
    renderShop();
    const summary = screen.getByText(/where dust comes from/i);
    const details = summary.closest("details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    // Closed content stays in the DOM (that is what a native disclosure is).
    expect(details.textContent).toContain("Mythic");
    expect(details.textContent).toContain("Common");
    // And it is still reachable as a heading.
    expect(screen.getByRole("heading", { name: /where dust comes from/i })).toBeTruthy();
    await userEvent.click(summary);
    expect(details.open).toBe(true);
  });
});

describe("sent here by a price that was too high", () => {
  it("lands on the first counter that pays", async () => {
    const spy = vi.mocked(HTMLElement.prototype.scrollIntoView);
    renderShop(10, { earning: true });
    const row = screen.getByRole("button", { name: /^burn a spare/i });
    await waitFor(() => expect(row).toHaveFocus());
    expect(spy.mock.contexts).toContain(row);
  });

  it("leaves the focus alone for anybody else", async () => {
    renderShop(10);
    await act(() => new Promise((done) => setTimeout(done, 60)));
    expect(document.body).toHaveFocus();
    expect(HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled();
  });
});
