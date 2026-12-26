// The dust shop's cache keys, spelled elsewhere and once wrong here. Also the last-copy confirm:
// SQL lets any secret sell, so it alone guards a vanished mythic.
import {
  collectionTrophiesKey,
  dustBalanceKey,
  mySecretsKey,
  packStatusKey,
  tradeSparesKey,
} from "@/lib/query-keys";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
function renderShop(given: number | null = DUST_PRICES.bonusPull) {
  const { wrapper: Wrapper, client } = createQueryWrapper();
  const invalidate = vi.spyOn(client, "invalidateQueries") as unknown as Invalidate;
  render(
    <Wrapper>
      <DustShopPanel
        balance={given ?? undefined}
        participantId={ME}
        eventId={EVENT}
        nameFor={() => "Alice Ace"}
      />
    </Wrapper>,
  );
  return { client, invalidate };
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
const withConfirm = (answer: boolean) => vi.spyOn(window, "confirm").mockReturnValue(answer);

beforeEach(() => {
  vi.clearAllMocks();
  holding({});
});

describe("buying a pull", () => {
  async function buy(answer: object) {
    buyFn.mockResolvedValue(answer);
    const shop = renderShop();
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

  it("shows the card it bought with its introduction, whose sound the tap has woken", async () => {
    resetIntroductions();
    vi.mocked(cardAudio).mockReturnValue(null);
    const card = { id: "sc-new", name: "Pickles", flavour: null, foil: "rosette", borderFx: "spin", collection: null, artUrl: null, backUrl: null, tier: "common", firstPulledOn: "2026-07-28", count: 1, ownerCount: 1 }; // prettier-ignore
    mineFn.mockResolvedValue({ cards: [{ ...card, intro: "/new.intro.webp" }], pulled: 1 });
    await buy(bought({ duplicate: false, cardId: "sc-new" }));
    expect(cardAudio).toHaveBeenCalledBefore(buyFn);
    const film = await screen.findByRole("dialog", { name: "Your new card" }, { timeout: secretLadder("common").ms + 2_000 }); // prettier-ignore
    expect(engine.film.play).toHaveBeenCalled();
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

describe("re-rolling a finish", () => {
  const ONLY_COPY = "55555555-5555-4555-8555-555555555555";

  it("offers a card you hold only one of, with a fresh request id per tap, and refreshes on landing", async () => {
    // Held once, so it is absent from `roster` — and present in `ownedRoster`,
    // which is the whole reason that field exists.
    holding({ ownedRoster: [rosterCopy(ONLY_COPY, "client")] });
    rerollFn.mockResolvedValue({ ok: true, price: DUST_PRICES.reroll, from: "gold", to: "platinum", eventParticipantId: "ep-1", balance: 10 }); // prettier-ignore
    const { invalidate, client } = renderShop();
    // The burn list is spares only and stays empty; the re-roll list is not.
    await tap(/re-roll/i);
    expect(screen.queryByRole("button", { name: /burn/i })).toBeNull();
    await waitFor(() => expect(rerollFn).toHaveBeenCalledTimes(1));
    expect(keys(invalidate)).toContain(key(SPARES_KEY));
    expect(client.getQueryData(dustBalanceKey(ME))).toEqual({ balance: 10 });

    // One gamble is never replayed.
    await tap(/re-roll/i);
    await waitFor(() => expect(rerollFn).toHaveBeenCalledTimes(2));
    const sent = rerollFn.mock.calls.map((c) => (c[0] as { data: { requestId: string; cardCopyId: string } }).data); // prettier-ignore
    expect(sent[0].requestId).not.toBe(sent[1].requestId);
    // And both name the copy, which is the half the RPC actually acts on.
    expect(sent.map((d) => d.cardCopyId)).toEqual([ONLY_COPY, ONLY_COPY]);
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
    withSecret();
    sellFn.mockResolvedValue(sold);
    const { invalidate, client } = renderShop();
    await tap(new RegExp(`sell \\+${SELL_BY_SECRET_TIER.legendary}`, "i"));
    await waitFor(() => expect(sellFn).toHaveBeenCalled());
    expect(sellFn).toHaveBeenCalledWith({ data: { secretPullId: PULL } });
    const seen = keys(invalidate);
    expect(seen).toContain(key(SPARES_KEY));
    expect(seen).toContain(key(mySecretsKey(ACTOR)));
    expect(seen).toContain(key(packStatusKey(ACTOR)));
    expect(seen).not.toContain(key(mySecretsKey(ME)));
    // Written straight in, never refetched — same rule as every other mutation.
    expect(client.getQueryData(dustBalanceKey(ME))).toEqual({ balance: 320 });
  });

  // There is no last-copy rule in SQL — any secret sells, which is the feature —
  // so this confirm is the only thing between a thumb and a vanished mythic.
  it.each([
    ["warns before a last copy leaves, and stops on no", true, false, true, 0],
    ["sells the last copy once it has been confirmed", true, true, true, 1],
    ["asks nothing before selling a copy you hold more than one of", false, true, false, 1],
  ])("%s", async (_, lastCopy, answer, asked, sales) => {
    withSecret({ lastCopy });
    const confirmSpy = withConfirm(answer);
    sellFn.mockResolvedValue(sold);
    try {
      renderShop();
      await tap(/sell \+/i);
      await waitFor(() => expect(sellFn).toHaveBeenCalledTimes(sales));
      expect(confirmSpy.mock.calls.length > 0).toBe(asked);
    } finally {
      confirmSpy.mockRestore();
    }
  });

  it("refreshes nothing when the sale was refused", async () => {
    withSecret();
    sellFn.mockResolvedValue({ ok: false, reason: "staked" });
    const { invalidate, client } = renderShop();
    await tap(/sell \+/i);
    await waitFor(() => expect(sellFn).toHaveBeenCalled());
    expect(keys(invalidate)).not.toContain(key(mySecretsKey(ACTOR)));
    expect(client.getQueryData(dustBalanceKey(ME))).toBeUndefined();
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
    ["burn", millFn, /burn \+/i],
    ["sale", sellFn, /sell \+/i],
  ])("say an older server's same-day %s refusal in words", async (_, fn, button) => {
    fn.mockResolvedValue({ ok: false, reason: "too_fresh" });
    renderShop();
    await tap(button);
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Today's pull can be dusted from tomorrow")); // prettier-ignore
  });

  it("name who was burned and for how much", async () => {
    millFn.mockResolvedValue({ ok: true, awarded: 40, balance: 90 });
    renderShop();
    await tap(/burn \+/i);
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Burned Alice Ace · +40 dust"));
    // The name is for the toast only. What reaches the server is the copy id and
    // nothing else: it is the client's word for who, and the server never needs it.
    expect(millFn).toHaveBeenCalledWith({ data: { cardCopyId: COPY } });
  });

  it("name the secret sold and for how much", async () => {
    sellFn.mockResolvedValue({ ok: true, awarded: 120, balance: 200 });
    renderShop();
    await tap(/sell \+/i);
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Sold Gary The Grill · +120 dust"));
    expect(sellFn).toHaveBeenCalledWith({ data: { secretPullId: PULL } });
  });

  it("name who was re-rolled, and both finishes", async () => {
    rerollFn.mockResolvedValue({ ok: true, from: "gold", to: "platinum", balance: 10 });
    renderShop();
    await tap(/re-roll/i);
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Alice Ace: Gold → Platinum"));
  });
});

describe("a failed spares read", () => {
  it("says so in all three lists instead of reading as empty, and Try again asks once more", async () => {
    // spares runs retry:false, so one rejection is the whole outage. Before this
    // the three lists fell through to "No spares yet." and friends.
    sparesFn.mockRejectedValue(new Error("boom"));
    renderShop();

    expect(await screen.findByText("Couldn't read your spares just now.")).toBeTruthy();
    expect(screen.getByText("Couldn't read your secrets just now.")).toBeTruthy();
    expect(screen.getByText("Couldn't read your cards just now.")).toBeTruthy();
    expect(screen.queryByText("No spares yet.")).toBeNull();
    expect(screen.queryByText("No secrets yet.")).toBeNull();

    sparesFn.mockClear();
    await userEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]);
    await waitFor(() => expect(sparesFn).toHaveBeenCalledTimes(1));
  });

  it("keeps the plain empty lines for a read that succeeded with nothing", async () => {
    renderShop();
    expect(await screen.findByText("No spares yet.")).toBeTruthy();
    expect(screen.queryByText(/Couldn't read/)).toBeNull();
  });
});

describe("sell a secret: duplicates grouped by name", () => {
  /** Hold these secrets, render, and hand back the Sell section once its buttons are up. */
  async function sellSection(...secrets: object[]) {
    holding({ secrets });
    renderShop();
    const heading = await screen.findByRole("heading", { name: /sell a secret/i });
    const section = heading.closest("section") as HTMLElement;
    const buttons = await within(section).findAllByRole("button", { name: /sell \+/i });
    return { section, buttons };
  }

  it("orders groups by their best copy and copies inside a group by value", async () => {
    // Interleaved on purpose: a flat sort by value would put Loose Leaf's rare
    // between two Gary copies.
    const { section, buttons } = await sellSection(
      secretCopy("p1", "Gary The Grill", "common"),
      secretCopy("p2", "Loose Leaf", "rare"),
      secretCopy("p3", "Gary The Grill", "legendary"),
      secretCopy("p4", "Sir Barks A Lot", "epic"),
      secretCopy("p5", "Gary The Grill", "rare"),
      secretCopy("p6", "Sir Barks A Lot", "common"),
    );
    const text = (el: Element) => el.textContent ?? "";
    const names = within(section)
      .getAllByText(/^(Gary The Grill|Loose Leaf|Sir Barks A Lot)$/)
      .map(text);
    expect(names).toEqual(["Gary The Grill", "Sir Barks A Lot", "Loose Leaf"]);
    const v = SELL_BY_SECRET_TIER;
    expect(buttons.map((b) => Number(/\d+/.exec(text(b))?.[0]))).toEqual([
      v.legendary,
      v.rare,
      v.common,
      v.epic,
      v.common,
      v.rare,
    ]);
  });

  it("keeps a single copy as a plain row with no count", async () => {
    const { section } = await sellSection(secretCopy("p1", "Loose Leaf", "rare"));
    expect(within(section).queryByText(/×/)).toBeNull();
    expect(within(section).getByText("Loose Leaf").closest("li")?.className).toMatch(/flex-wrap/);
  });

  it("shows a duplicate's name once with ×N and a Sell at each copy's own price", async () => {
    const { section, buttons } = await sellSection(
      secretCopy("p1", "Gary The Grill", "legendary"),
      secretCopy("p2", "Gary The Grill", "common"),
    );
    expect(within(section).getAllByText("Gary The Grill")).toHaveLength(1);
    expect(within(section).getByText("×2")).toBeTruthy();
    expect(buttons.map((b) => b.textContent)).toEqual([
      `Sell +${SELL_BY_SECRET_TIER.legendary}`,
      `Sell +${SELL_BY_SECRET_TIER.common}`,
    ]);
    sellFn.mockResolvedValue({ ok: true, awarded: 1, tier: "common", secretCardId: "x", balance: 1 }); // prettier-ignore
    await userEvent.click(buttons[1]);
    await waitFor(() => expect(sellFn).toHaveBeenCalledWith({ data: { secretPullId: "p2" } }));
  });

  it("still confirms before selling a last copy inside a group", async () => {
    const confirmSpy = withConfirm(false);
    try {
      const { buttons } = await sellSection(
        secretCopy("p1", "Gary The Grill", "legendary", { lastCopy: true }),
        secretCopy("p2", "Gary The Grill", "common"),
      );
      await userEvent.click(buttons[0]);
      expect(confirmSpy).toHaveBeenCalled();
      expect(sellFn).not.toHaveBeenCalled();
    } finally {
      confirmSpy.mockRestore();
    }
  });

  it("counts copies in the badge, and describes each grouped Sell by name and level", async () => {
    const { buttons } = await sellSection(
      secretCopy("p1", "Gary The Grill", "legendary"),
      secretCopy("p2", "Gary The Grill", "common"),
      secretCopy("p3", "Loose Leaf", "rare"),
    );
    // Copies, not names.
    expect(screen.getByRole("heading", { name: /sell a secret/i }).parentElement?.textContent).toMatch(/3/); // prettier-ignore
    const [legendary, common, single] = buttons;
    const describedBy = (b: HTMLElement) =>
      (b.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ");
    expect(describedBy(legendary)).toBe("Gary The Grill Legendary");
    expect(describedBy(common)).toBe("Gary The Grill Common");
    // Singles not at all.
    expect(single.hasAttribute("aria-describedby")).toBe(false);
    // The visible label stays the accessible name the tests and e2e look up.
    expect(legendary.textContent).toBe(`Sell +${SELL_BY_SECRET_TIER.legendary}`);
  });

  it.each([
    ["apart two different cards that share a name", "card-b", "Gary The Grill", 2, null],
    [
      "together copies of one card id even when the name text differs",
      "card-a",
      "Gary the Grill",
      1,
      "×2",
    ],
  ])("groups by card id, keeping %s", async (_, secondId, secondName, nameRows, badge) => {
    const { section } = await sellSection(
      secretCopy("p1", "Gary The Grill", "legendary", { cardId: "card-a" }),
      secretCopy("p2", secondName, "common", { cardId: secondId }),
    );
    expect(within(section).getAllByText(/^Gary the Grill$/i)).toHaveLength(nameRows);
    expect(within(section).queryByText(/×/)?.textContent ?? null).toBe(badge);
  });

  it("shows a shared set once under the name, differing sets per copy", async () => {
    const { section } = await sellSection(
      secretCopy("p1", "Gary The Grill", "legendary", { collection: "cornhole" }),
      secretCopy("p2", "Gary The Grill", "common", { collection: "cornhole" }),
      secretCopy("p3", "Sir Barks A Lot", "epic", { collection: "cornhole" }),
      secretCopy("p4", "Sir Barks A Lot", "common", { collection: "pets" }),
    );
    expect(within(section).getAllByText("Cornhole Collection")).toHaveLength(2);
  });
});

describe("narrow-phone layout", () => {
  it("shows the set chip outside the Sell button and apart from the last-copy tag", async () => {
    // The chip lives under the whole row so it is not squeezed beside Sell on a
    // narrow phone; jsdom has no layout, so what is checkable is who contains it.
    holding({ secrets: [secretCopy("p1", "Gary The Grill", "legendary", { collection: "cornhole", lastCopy: true })] }); // prettier-ignore
    renderShop();
    const last = await screen.findByText("last copy");
    const chip = screen.getByText("Cornhole Collection");
    expect(chip).toBeVisible();
    expect(screen.getByRole("button", { name: /sell \+/i }).contains(chip)).toBe(false);
    expect(last.parentElement?.contains(chip)).toBe(false);
  });

  it("leaves no empty chip line under a secret that is not filed in a set", async () => {
    holding({ secrets: [secretCopy("p2", "Loose Leaf", "rare")] });
    renderShop();
    await screen.findByRole("button", { name: /sell \+/i });
    expect(screen.queryByText(/collection/i)).toBeNull();
  });
});

describe("the settle list", () => {
  const ROLL = "99999999-9999-4999-8999-999999999999";
  const withCards = (n: number) =>
    holding({
      ownedRoster: Array.from({ length: n }, (_, i) => rosterCopy(i === 0 ? ROLL : `copy-${i}`)),
    });
  const rerolls = () => screen.getAllByRole("button", { name: /re-roll/i });
  const NO_TOGGLE = { name: /show (all|less)/i };

  it("shows no button at 3 cards or fewer", async () => {
    withCards(3);
    renderShop();
    expect(await screen.findAllByRole("button", { name: /re-roll/i })).toHaveLength(3);
    expect(screen.queryByRole("button", NO_TOGGLE)).toBeNull();
  });

  it("shows 3 rows and Show all N past 3, reveals every row, flips to Show less, and folds back", async () => {
    withCards(5);
    renderShop();
    expect(await screen.findAllByRole("button", { name: /re-roll/i })).toHaveLength(3);
    const all = screen.getByRole("button", { name: "Show all 5" });
    expect(all).toHaveAttribute("aria-expanded", "false");
    // The total is in the badge.
    expect(screen.getByRole("heading", { name: /settle a finish/i }).parentElement?.textContent).toMatch(/5/); // prettier-ignore
    await userEvent.click(all);
    expect(rerolls()).toHaveLength(5);
    const less = screen.getByRole("button", { name: "Show less" });
    expect(less).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(less.getAttribute("aria-controls") ?? "")).toBeTruthy();
    await userEvent.click(less);
    expect(rerolls()).toHaveLength(3);
  });

  it("drops the button when a refetch leaves 3 or fewer", async () => {
    withCards(4);
    const { client } = renderShop();
    await tap("Show all 4");
    withCards(3);
    await client.invalidateQueries({ queryKey: SPARES_KEY });
    await waitFor(() => expect(screen.queryByRole("button", NO_TOGGLE)).toBeNull());
    expect(rerolls()).toHaveLength(3);
  });

  it("counts the shortfall when the balance is under the price and there are rows", async () => {
    withCards(1);
    renderShop(DUST_PRICES.reroll - 7);
    expect(await screen.findByText("7 more to re-roll")).toBeTruthy();
    expect(screen.getByRole("button", { name: /re-roll/i })).toBeDisabled();
  });

  it.each([
    ["once the price is covered", 1, DUST_PRICES.reroll],
    ["when there is nothing to re-roll", 0, 0],
    ["while the balance is still unknown", 1, null],
  ])("says nothing about a shortfall %s", async (_, rows, balance) => {
    withCards(rows);
    renderShop(balance);
    await (rows ? screen.findByRole("button", { name: /re-roll/i }) : screen.findByText("No cards yet.")); // prettier-ignore
    expect(screen.queryByText(/more to re-roll/)).toBeNull();
  });
});

describe("the static copy", () => {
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

  it("puts the shortfall and the free-pull fact on one line when short", () => {
    renderShop(DUST_PRICES.bonusPull - 30);
    expect(screen.getByText("30 more to go · doesn't touch tomorrow's free one")).toBeTruthy();
    expect(screen.queryByText("Doesn't touch tomorrow's free one.")).toBeNull();
  });

  it("drops the shortfall once affordable, keeping the facts that must be seen without a tap", () => {
    renderShop();
    expect(screen.getByText("Doesn't touch tomorrow's free one.")).toBeTruthy();
    expect(screen.queryByText(/more to go/)).toBeNull();
    expect(screen.getByText(/you always keep one/i)).toBeTruthy();
    expect(screen.getByText(/includes your only copy/i)).toBeTruthy();
    expect(screen.getByText(/it can go down/i)).toBeTruthy();
    expect(screen.getByText(/doesn't touch tomorrow's free one/i)).toBeTruthy();
  });
});
