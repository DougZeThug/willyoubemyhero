// The market panel's cache keys, spelled elsewhere and failing silently. Beyond bookkeeping: the
// shelf keys on the viewer (concealment varies), and each buy tap mints and rotates a request id.
import {
  cardPullCountsKey,
  collectionTrophiesKey,
  dustBalanceKey,
  marketListingsKey,
  myCardStatsKey,
  mySecretsKey,
  myStallKey,
  packStatusKey,
  tradeSparesKey,
} from "@/lib/query-keys";
import { rarityStyle } from "@/lib/card-rarity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { useState } from "react";
import type { TradeItemView } from "@/lib/trades";
import { bigCollection } from "@/test/big-collection";
import { createQueryWrapper } from "@/test/query";
import { useIsPresenting } from "@/hooks/use-presentation";
import { useTradeNudge } from "@/hooks/use-trade-nudge";
import { MarketPanel, type MarketPanelProps } from "./market-panel";
import { PresentationProvider } from "./presentation-mode";

const ME = "11111111-1111-4111-8111-111111111111";
const ACTOR = `m:${ME}`;
const EVENT = "22222222-2222-4222-8222-222222222222";
const THEM = "33333333-3333-4333-8333-333333333333";
const LISTING = "44444444-4444-4444-8444-444444444444";
const COPY = "55555555-5555-4555-8555-555555555555";

const browseFn = vi.hoisted(() => vi.fn());
const stallFn = vi.hoisted(() => vi.fn());
const buyFn = vi.hoisted(() => vi.fn());
const listFn = vi.hoisted(() => vi.fn());
const cancelFn = vi.hoisted(() => vi.fn());
const sparesFn = vi.hoisted(() => vi.fn());
const mineFn = vi.hoisted(() => vi.fn());

vi.mock("@/lib/market.functions", () => ({
  getMarketListings: "fn:browse",
  getMyStall: "fn:stall",
  buyMarketListing: "fn:buy",
  listCardForDust: "fn:list",
  cancelMarketListing: "fn:cancel",
}));
vi.mock("@/lib/trades.functions", () => ({ getTradeSpares: "fn:spares" }));

vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) =>
    ({
      "fn:browse": browseFn,
      "fn:stall": stallFn,
      "fn:buy": buyFn,
      "fn:list": listFn,
      "fn:cancel": cancelFn,
      "fn:spares": sparesFn,
      "fn:mine": mineFn,
    })[fn as string] ?? browseFn,
}));

vi.mock("sonner", () => ({ toast: vi.fn() }));

/** The server's poke, for whoever is listening for it. */
const nudged = vi.hoisted(() => ({ tell: () => {} }));
vi.mock("@/lib/nudge-channel", () => ({
  subscribeToNudges: (_topic: string, tell: () => void) => {
    nudged.tell = tell;
    return () => (nudged.tell = () => {});
  },
}));

// A card bought face down: which one it turned over, and nothing of the ceremony itself.
vi.mock("./bought-pull-reveal", () => ({
  BoughtPullReveal: (props: { card: { name: string }; onDone: () => void }) => (
    <button onClick={props.onDone}>turned over {props.card.name}</button>
  ),
}));
vi.mock("@/lib/secret-cards.functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/secret-cards.functions")>()),
  getMySecrets: "fn:mine",
}));

type Invalidate = { mock: { calls: [{ queryKey: unknown }][] } };

/** Every key the component asked to refresh, stringified so they compare by value. */
const keys = (invalidate: Invalidate) =>
  invalidate.mock.calls.map((c) => JSON.stringify(c[0].queryKey));

/** Whether a screen has taken the whole device, which is what holds a set's ceremony back. */
const Taken = () => <p>{useIsPresenting() ? "screen taken" : "screen free"}</p>;

/** The panel with its page around it: which half is showing, and the "List a spare" sheet. */
function Panel(props: Partial<MarketPanelProps>) {
  const [listing, setListing] = useState(false);
  useTradeNudge("of-mine", ME);
  return (
    <MarketPanel
      balance={500}
      participantId={ME}
      eventId={EVENT}
      nameFor={() => "Alice Ace"}
      nameOf={(id) => (id === THEM ? "Bob Bison" : "Someone")}
      lookup={() => ({ name: "Alice Ace", frontUrl: null, rarity: rarityStyle("base") })}
      backUrl={null}
      dustOn
      show="cards"
      listing={listing}
      onListing={setListing}
      {...props}
    />
  );
}

function renderPanel(props: Partial<MarketPanelProps> = {}) {
  const { wrapper: Wrapper, client } = createQueryWrapper();
  const invalidate = vi.spyOn(client, "invalidateQueries") as unknown as Invalidate;
  const { container, unmount } = render(
    <Wrapper>
      <PresentationProvider>
        <main>
          <Panel {...props} />
        </main>
        <Taken />
      </PresentationProvider>
    </Wrapper>,
  );
  return { client, invalidate, container, unmount };
}

const renderStall = (props: Partial<MarketPanelProps> = {}) =>
  renderPanel({ show: "stall", ...props });

/** A card on the shelf, by what its tile says. */
const tile = (what: RegExp = /120 dust/) => screen.findByRole("button", { name: what });

/** Pick a card off the shelf and read its terms. */
async function review(what?: RegExp) {
  await userEvent.click(await tile(what));
  return within(await screen.findByRole("dialog", { name: "Review purchase" }));
}

/** The whole way through: pick, read, buy. */
async function buyIt(what?: RegExp) {
  const sheet = await review(what);
  await userEvent.click(sheet.getByRole("button", { name: /^buy for/i }));
  await waitFor(() => expect(buyFn).toHaveBeenCalled());
  return sheet;
}

const rosterListing = {
  id: LISTING,
  sellerId: THEM,
  price: 120,
  createdAt: "2026-08-30T00:00:00Z",
  item: {
    kind: "roster" as const,
    eventParticipantId: "ep-1",
    edition: "gold" as const,
    assertedBy: "server" as const,
  },
};

const myListing = {
  ...rosterListing,
  sellerId: ME,
  status: "active" as const,
  buyerId: null,
  resolvedAt: null,
};

/** A listing of mine that Bob bought, for the settled half of the stall. */
const soldToBob = {
  ...rosterListing,
  sellerId: ME,
  status: "sold" as const,
  buyerId: THEM,
  resolvedAt: "2026-08-30T01:00:00Z",
};

const boughtRoster = {
  ok: true,
  price: 120,
  kind: "roster",
  eventParticipantId: "ep-1",
  edition: "gold",
  duplicate: false,
  completedCollection: null,
  balance: 380,
};

/** One spare roster copy of mine, in the given finish, to list. */
function spareOf(edition: string) {
  sparesFn.mockResolvedValue({
    participantId: ME,
    ownedRoster: [],
    roster: [
      { copyId: COPY, eventParticipantId: "ep-1", edition, viewerOwns: true, assertedBy: "server" },
    ],
    secrets: [],
    blocked: [],
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  // vaul's Drawer claims the pointer on press, and jsdom has no pointer capture (as
  // card-prompt-studio).
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  browseFn.mockResolvedValue({ listings: [rosterListing], nudgeTopic: null });
  stallFn.mockResolvedValue({ active: [], recent: [] });
  sparesFn.mockResolvedValue({
    participantId: ME,
    ownedRoster: [],
    roster: [],
    secrets: [],
    blocked: [],
  });
});

afterEach(() => {
  delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

describe("the shelf query", () => {
  it("is keyed on the viewer, because concealment is per-reader", async () => {
    // A shared key would serve one member another member's de-concealed view out
    // of the cache — the name and art of a secret they have never pulled.
    const { client } = renderPanel();
    await tile();
    const cached = client.getQueryCache().findAll({ queryKey: marketListingsKey(ME) });
    expect(cached).toHaveLength(1);
    expect(marketListingsKey(ME)).not.toEqual(marketListingsKey(THEM));
  });
});

describe("buying", () => {
  it("refreshes everything a sale moves, with the secrets keyed on the actor, and writes the balance in", async () => {
    // Secret queries key on "m:<uuid>"; a bare participant id matches nothing, silently.
    buyFn.mockResolvedValue(boughtRoster);
    const { client, invalidate } = renderPanel();
    await buyIt();
    const refreshed = keys(invalidate);
    for (const key of [
      marketListingsKey(ME),
      myStallKey(ME),
      ["dust-spares", ME],
      tradeSparesKey(ME),
      myCardStatsKey(EVENT, ME),
      // A buyer who held none of that card now holds one, so the public
      // "Held by N" has genuinely risen.
      cardPullCountsKey(EVENT),
      mySecretsKey(ACTOR),
      packStatusKey(ACTOR),
    ]) {
      expect(refreshed).toContain(JSON.stringify(key));
    }

    // The new balance is written in rather than refetched: the response already
    // carries it, and a refetch would race the invalidations above.
    await waitFor(() => expect(client.getQueryData(dustBalanceKey(ME))).toEqual({ balance: 380 }));
    expect(keys(invalidate)).not.toContain(JSON.stringify(dustBalanceKey(ME)));
  });

  it("refreshes the trophies only when a set actually closed", async () => {
    buyFn.mockResolvedValue({
      ...boughtRoster,
      kind: "secret",
      eventParticipantId: null,
      edition: null,
    });
    const { invalidate } = renderPanel();
    await buyIt();
    expect(keys(invalidate)).not.toContain(JSON.stringify(collectionTrophiesKey()));
  });

  it.each([
    ["the shelf still has it", [rosterListing], /looks like that did not go through.*only once/i],
    ["it has left the shelf", [], /left the shelf/i],
  ])("never calls an unanswered purchase a failure before looking: %s", async (_, left, says) => {
    buyFn.mockRejectedValue(new Error("no signal"));
    const onVault = vi.fn();
    renderPanel({ onVault });
    const sheet = await review();
    let look = (_shelf: object) => {};
    browseFn.mockReturnValueOnce(new Promise((resolve) => (look = resolve)));
    await userEvent.click(sheet.getByRole("button", { name: "Buy for 120 dust" }));
    // While the shelf is being asked there is nothing to press again.
    expect(await sheet.findByText(/may have gone through/i)).toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: /^buy for/i })).toBeNull();

    look({ listings: left, nudgeTopic: null });
    expect(await sheet.findByText(says)).toBeInTheDocument();
    expect(!!sheet.queryByRole("button", { name: /^buy for/i })).toBe(left.length > 0);
    if (left.length > 0) return;
    await userEvent.click(sheet.getByRole("button", { name: "Look in your Vault" }));
    expect(onVault).toHaveBeenCalled();
  });

  it("sends one request id per purchase, so a lost response cannot charge twice", async () => {
    // The answer never arrives, and the buyer goes to look at another section to find out
    // whether it went through. That takes the panel away and brings a new one back.
    buyFn.mockRejectedValue(new Error("no signal"));
    const { unmount } = renderPanel();
    await buyIt();
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith("No answer came back for that purchase"),
    );
    unmount();

    buyFn.mockResolvedValue(boughtRoster);
    const again = renderPanel();
    await buyIt();
    await waitFor(() => expect(buyFn).toHaveBeenCalledTimes(2));
    const sent = () => buyFn.mock.calls.map((c) => c[0].data.requestId);
    expect(sent()[0]).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(sent()[1]).toBe(sent()[0]);

    // That one landed. The next is a purchase of its own.
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Alice Ace is yours — 120 dust"));
    again.unmount();
    renderPanel();
    await buyIt();
    await waitFor(() => expect(buyFn).toHaveBeenCalledTimes(3));
    expect(sent()[2]).not.toBe(sent()[0]);
  });

  it("puts the terms away when the card has gone to somebody else", async () => {
    buyFn.mockResolvedValue({ ok: false, reason: "resolved" });
    renderPanel();
    await buyIt();
    expect(toast).toHaveBeenCalledWith("Somebody got there first");
    // Closed, and not gone: its way out is an animation, which never ends in jsdom.
    expect(screen.getByRole("dialog", { hidden: true })).toHaveAttribute("data-state", "closed");
  });

  it("stays on the terms while the money is in the air, and takes no second tap", async () => {
    // Closed then, the sheet would hide whether the purchase went through.
    let settle: (v: unknown) => void = () => undefined;
    buyFn.mockImplementation(() => new Promise((resolve) => (settle = resolve)));
    renderPanel();
    const sheet = await buyIt();
    expect(sheet.getByRole("button", { name: "Buying…" })).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Review purchase" })).toHaveAttribute(
      "data-state",
      "open",
    );

    settle({ ok: false, reason: "insufficient" });
    expect(await sheet.findByRole("button", { name: "Buy for 120 dust" })).toBeEnabled();
  });

  it("moves no balance and refreshes no collection when the buy was refused", async () => {
    buyFn.mockResolvedValue({ ok: false, reason: "insufficient" });
    const { client, invalidate } = renderPanel();
    await buyIt();
    expect(client.getQueryData(dustBalanceKey(ME))).toBeUndefined();
    expect(keys(invalidate)).not.toContain(JSON.stringify(myCardStatsKey(EVENT, ME)));
  });

  it("asks for nothing until the terms have been read", async () => {
    // A purchase cannot be taken back, so the tile opens it and only the sheet does it.
    renderPanel({ heldOf: () => 1 });
    const sheet = await review();
    expect(buyFn).not.toHaveBeenCalled();
    expect(sheet.getByText("From Bob Bison")).toBeInTheDocument();
    expect(sheet.getByText("1 → 2")).toBeInTheDocument();
    expect(sheet.getByText("500 → 380")).toBeInTheDocument();
    expect(sheet.getByRole("button", { name: "Buy for 120 dust" })).toBeEnabled();
  });

  it("says how far off a price is instead of offering a button you cannot press", async () => {
    // More use than a toast that says no, and the RPC would refuse it anyway.
    const onEarn = vi.fn();
    renderPanel({ balance: 10, onEarn });
    expect(await tile()).toHaveTextContent("110 more to go");
    vi.stubGlobal("scrollY", 640);
    const sheet = await review();
    expect(sheet.getByText("You need 110 more dust for this one.")).toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: /^buy/i })).toBeNull();
    // An open sheet holds the page still, and an iPhone says that it is at its top meanwhile.
    vi.stubGlobal("scrollY", 0);
    await userEvent.click(sheet.getByRole("button", { name: "Earn dust" }));
    vi.unstubAllGlobals();
    expect(onEarn).toHaveBeenCalledExactlyOnceWith(640);
  });
});

describe("a secret sold face down", () => {
  const hidden = {
    ...rosterListing,
    item: {
      kind: "secret" as const,
      name: "Secret card",
      artUrl: null,
      tier: "epic",
      concealed: true,
    },
  };
  const owned = (id: string, name: string) => ({ id, name });
  const boughtSecret = { ...boughtRoster, kind: "secret", eventParticipantId: null, edition: null };

  /** Buy the hidden card with this vault before and after. */
  async function turnOver(before: object[] | null, after: object[]) {
    browseFn.mockResolvedValue({ listings: [hidden], nudgeTopic: null });
    buyFn.mockResolvedValue(boughtSecret);
    // No cards after: the vault has not answered yet.
    if (after.length) mineFn.mockResolvedValue({ cards: after, pulled: after.length });
    else mineFn.mockReturnValue(new Promise(() => undefined));
    const { client } = renderPanel();
    if (before) client.setQueryData(mySecretsKey(ACTOR), { cards: before, pulled: before.length });
    const sheet = await review();
    expect(sheet.getByText(/stays face down until it is yours/i)).toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: /^buy for/i }));
  }

  it("turns over the one card that was not there before", async () => {
    await turnOver([owned("a", "Gary")], [owned("a", "Gary"), owned("b", "Pickles")]);
    // The screen is taken from the purchase until the card has been seen, so a set it
    // finishes is not celebrated over a card still lying on its face.
    const card = await screen.findByText("turned over Pickles");
    expect(screen.getByText("screen taken")).toBeInTheDocument();
    await userEvent.click(card);
    expect(screen.getByText("screen free")).toBeInTheDocument();
  });

  it("has taken the screen before anybody knows which card it is", async () => {
    await turnOver([owned("a", "Gary")], []);
    expect(await screen.findByText("screen taken")).toBeInTheDocument();
  });

  it.each<[string, object[] | null, object[]]>([
    ["when the vault was never read", null, [owned("a", "Gary")]],
    ["when two cards are new", [], [owned("a", "Gary"), owned("b", "Pickles")]],
    ["when it was another copy of one you had", [owned("a", "Gary")], [owned("a", "Gary")]],
  ])("leaves it to the vault to tell %s", async (_, before, after) => {
    await turnOver(before, after);
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith("Bought for 120 dust — it is in your vault"),
    );
    expect(screen.queryByText(/turned over/)).toBeNull();
    // And gives the screen back, or the dock would stay away for good.
    expect(screen.getByText("screen free")).toBeInTheDocument();
  });
});

describe("listing and taking down", () => {
  it("refreshes the stall and the spares after a listing", async () => {
    spareOf("gold");
    listFn.mockResolvedValue({ ok: true, listingId: LISTING, price: 40 });
    const { invalidate } = renderStall();

    await userEvent.click(await screen.findByRole("button", { name: /list a spare/i }));
    await userEvent.click(await screen.findByRole("button", { name: /alice ace/i }));
    await userEvent.click(await screen.findByRole("button", { name: /list for/i }));

    await waitFor(() => expect(listFn).toHaveBeenCalled());
    const refreshed = keys(invalidate);
    expect(refreshed).toContain(JSON.stringify(myStallKey(ME)));
    expect(refreshed).toContain(JSON.stringify(["dust-spares", ME]));
  });

  it("starts the price at what the house would pay", async () => {
    // A hint against shelving a platinum for three, never a rule.
    spareOf("platinum");
    renderStall();
    await userEvent.click(await screen.findByRole("button", { name: /list a spare/i }));
    await userEvent.click(await screen.findByRole("button", { name: /alice ace/i }));
    expect(await screen.findByLabelText(/your price/i)).toHaveValue(100);
  });

  it("refreshes the stall after taking a listing down", async () => {
    stallFn.mockResolvedValue({ active: [myListing], recent: [] });
    cancelFn.mockResolvedValue({ ok: true });
    const { invalidate } = renderStall();
    await userEvent.click(await screen.findByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(cancelFn).toHaveBeenCalledWith({ data: { listingId: LISTING } }));
    expect(keys(invalidate)).toContain(JSON.stringify(myStallKey(ME)));
  });
});

describe("the settled half of a stall", () => {
  it("is where a quiet sale is visible at all", async () => {
    // A sale writes no row into `trades` and reaches no public feed, so without
    // this list a seller learns about it as "huh, I have more dust".
    stallFn.mockResolvedValue({ active: [], recent: [soldToBob] });
    renderStall();
    expect(await screen.findByText(/to Bob Bison$/)).toBeInTheDocument();
    expect(await screen.findByText(/^sold$/i)).toBeInTheDocument();
  });
});

describe("while the commissioner has dust switched off", () => {
  it("still offers the way to take a listing back down, and nothing else", async () => {
    // cancel_market_listing is ungated so switching dust off cannot strand cards; hiding the panel
    // broke that.
    stallFn.mockResolvedValue({ active: [myListing], recent: [] });
    cancelFn.mockResolvedValue({ ok: true });
    renderStall({ dustOn: false });
    const takeDown = await screen.findByRole("button", { name: "Withdraw" });

    // Both would answer `disabled`, so neither is offered, nor fetched.
    expect(screen.queryByRole("button", { name: /buy/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /list a spare/i })).not.toBeInTheDocument();
    expect(browseFn).not.toHaveBeenCalled();
    expect(sparesFn).not.toHaveBeenCalled();

    await userEvent.click(takeDown);
    await waitFor(() => expect(cancelFn).toHaveBeenCalledWith({ data: { listingId: LISTING } }));
  });

  it("renders nothing at all once the stall comes back empty on both halves", async () => {
    // Nothing up or settled: the route's own line already explains the screen.
    stallFn.mockResolvedValue({ active: [], recent: [] });
    const { container } = renderStall({ dustOn: false });
    await waitFor(() => expect(container.querySelector("main")).toBeEmptyDOMElement());
  });

  it("keeps the Lately strip once the shelf is empty but a sale has settled", async () => {
    // Settled sales are visible only here; gating on `active` hid a sale that landed while dust was
    // off.
    stallFn.mockResolvedValue({ active: [], recent: [soldToBob] });
    renderStall({ dustOn: false });

    expect(await screen.findByText(/to Bob Bison$/)).toBeInTheDocument();
    expect(await screen.findByText(/^sold$/i)).toBeInTheDocument();
    // "these are still yours to take back" describing an empty shelf is the copy
    // half of the same bug — the guard alone would have left it standing.
    expect(screen.queryByText(/still yours to take back/i)).not.toBeInTheDocument();
    expect(screen.getByText(/nothing of yours is on it/i)).toBeInTheDocument();
  });

  it("keeps the rule of the market in front of whoever is about to list", async () => {
    renderStall();
    expect(
      await screen.findByRole("heading", { name: "Nothing on your stall" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/you always keep one/i)).toBeInTheDocument();
    expect(screen.getByText(/between you and the buyer/i)).toBeInTheDocument();
  });

  it("says it is counting rather than going blank while the stall loads", async () => {
    // This path exists so a seller can always take a listing back down, so a
    // blank frame here — then a pop-in — reads as "my cards are gone".
    let settle: (v: { active: unknown[]; recent: unknown[] }) => void = () => {};
    stallFn.mockReturnValue(
      new Promise<{ active: unknown[]; recent: unknown[] }>((r) => {
        settle = r;
      }),
    );
    renderStall({ dustOn: false });
    expect(await screen.findByText(/counting your stall/i)).toBeInTheDocument();
    settle({ active: [], recent: [] });
  });
});

describe("the finish, wherever it has to be read", () => {
  // Suppressing the shelf's duplicate finish in itemMeta stripped it from stall rows, which have no
  // tile.
  it("keeps a settled finish on a stall row, which has no tile to carry it", async () => {
    stallFn.mockResolvedValue({ active: [myListing], recent: [] });
    renderStall();
    // Wait for the row itself — the heading is painted before the query lands,
    // so scoping to it any earlier reads "Counting your stall…".
    const takeDown = await screen.findByRole("button", { name: "Withdraw" });
    const stall = takeDown.closest("li");
    expect(within(stall as HTMLElement).getByText("Gold")).toBeInTheDocument();
  });

  it("prints a settled finish once on the shelf, under the card", async () => {
    renderPanel();
    expect(within(await tile()).getAllByText("Gold")).toHaveLength(1);
  });
});

describe("provenance on the shelf", () => {
  it.each([
    // editionLabel is null for standard — which every adopted copy is — so the
    // first draft of this badge read "null · unsettled".
    [
      "labels a client-asserted standard copy 'unsettled' and nothing else",
      "standard",
      "unsettled",
    ],
    ["keeps the finish beside the word when there is one", "gold", "Gold · unsettled"],
  ] as const)("%s", async (_, edition, label) => {
    browseFn.mockResolvedValue({
      listings: [
        {
          ...rosterListing,
          item: { ...rosterListing.item, edition, assertedBy: "client" as const },
        },
      ],
      nudgeTopic: null,
    });
    renderPanel();
    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.queryByText(/null/)).toBeNull();
  });
});

describe("an empty shelf", () => {
  it("has the way to put something there under its invitation, where the page hands it one", async () => {
    browseFn.mockResolvedValue({ listings: [], nudgeTopic: null });
    const onList = vi.fn();
    renderPanel({ onList });
    const said = await screen.findByText("Put a spare on the shelf and name your price.");
    const way = within(said.parentElement!).getByRole("button", { name: "List a spare" });
    expect(said.nextElementSibling).toBe(way);
    await userEvent.click(way);
    expect(onList).toHaveBeenCalledTimes(1);
  });
});

describe("failed reads", () => {
  it("says the market failed rather than that nothing is for sale, and Try again refetches", async () => {
    browseFn.mockRejectedValue(new Error("boom"));
    renderPanel();
    expect(await screen.findByText("Couldn't read the market just now.")).toBeTruthy();
    expect(screen.queryByText("Nothing for sale right now")).toBeNull();

    browseFn.mockClear();
    browseFn.mockResolvedValue({ listings: [], nudgeTopic: null });
    const section = screen.getByText("Couldn't read the market just now.").closest("div");
    await userEvent.click(
      within(section as HTMLElement).getByRole("button", { name: "Try again" }),
    );
    await waitFor(() => expect(browseFn).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Nothing for sale right now")).toBeTruthy();
  });

  it("says the stall failed rather than that nothing is up", async () => {
    stallFn.mockRejectedValue(new Error("boom"));
    renderStall();
    expect(await screen.findByText("Couldn't read your stall just now.")).toBeTruthy();
    expect(screen.queryByText(/^Nothing on your stall/)).toBeNull();
    stallFn.mockClear();
    const box = screen.getByText("Couldn't read your stall just now.").closest("div");
    await userEvent.click(within(box as HTMLElement).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(stallFn).toHaveBeenCalledTimes(1));
  });

  it("with dust off, still shows the stall error and retry, and does not claim it is empty", async () => {
    stallFn.mockRejectedValue(new Error("boom"));
    renderStall({ dustOn: false });
    expect(await screen.findByText("Couldn't read your stall just now.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText(/Nothing of yours is on it/)).toBeNull();
  });

  it("claims there is nothing spare only once somebody has looked", async () => {
    // The page's own button opens the drawer while the first answer is still on its way.
    let answer = (_: unknown) => {};
    sparesFn.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderStall({ listing: true });
    expect(await screen.findByText("Counting your cards…")).toBeInTheDocument();
    expect(screen.queryByText(/nothing spare/i)).toBeNull();
    answer({ participantId: "p-me", roster: [], secrets: [], blocked: [], ownedRoster: [] });
    expect(await screen.findByText(/nothing spare to sell yet/i)).toBeInTheDocument();
  });

  it("says the spares failed inside the List drawer", async () => {
    // The List button is disabled while spares load and enabled once it settles —
    // an error included — so the drawer is reachable with nothing to pick from.
    sparesFn.mockRejectedValue(new Error("boom"));
    renderStall();
    await userEvent.click(await screen.findByRole("button", { name: /list a spare/i }));
    expect(await screen.findByText("Couldn't read your spares just now.")).toBeTruthy();
    expect(screen.queryByText(/nothing spare to sell yet/i)).toBeNull();
    sparesFn.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(sparesFn).toHaveBeenCalledTimes(1));
  });
});

// 105 rows used to stand here, 97 of them somebody's only copy and the first real spare in 39th
// place. It starts with what is spare now.
describe("a returning collector's spares", () => {
  const { spares, secrets } = bigCollection();
  const card = (place: number) => secrets[place]!;
  beforeEach(() => {
    HTMLElement.prototype.scrollIntoView = vi.fn();
    sparesFn.mockResolvedValue(spares);
  });
  afterEach(() => {
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  });
  const knownAs = (item: TradeItemView): string[] =>
    item.kind === "secret" ? (secrets.find((c) => c.id === item.cardId)?.aliases ?? []) : [];

  async function opened() {
    renderStall({ knownAs });
    await userEvent.click(await screen.findByRole("button", { name: /list a spare/i }));
    return within(await screen.findByRole("dialog", { name: "List a spare" }));
  }
  const cards = (sheet: ReturnType<typeof within>) =>
    sheet.queryAllByRole("button", { expanded: false });

  it("starts with the four that can go and leave one behind", async () => {
    const sheet = await opened();
    expect(sheet.getByText("4 spare copies, of 4 cards.")).toBeInTheDocument();
    expect(cards(sheet)).toHaveLength(4);
    for (const row of cards(sheet)) expect(row).toHaveTextContent("2 copies, 1 to spare");
    expect(sheet.queryByText("Last copy")).toBeNull();
    // Another set than the next one, so two cards of one name can be told apart.
    expect(cards(sheet)[0]).toHaveTextContent(/Sunday Club|Loose Change|Founders Cookout/);
  });

  it("asks which copy goes, and says which one stays", async () => {
    const sheet = await opened();
    await userEvent.click(sheet.getByRole("button", { name: new RegExp(card(38).name) }));
    const copies = within(sheet.getByRole("list", { name: `Your copies of ${card(38).name}` }));
    await userEvent.click(copies.getByRole("button", { name: /^.*Rare.*You keep Mythic/ }));

    const price = within(await screen.findByRole("dialog", { name: "Set a price" }));
    expect(price.getByText("You keep").nextSibling).toHaveTextContent("Mythic");
    expect(price.queryByText(/leaves your vault/)).toBeNull();
    listFn.mockResolvedValue({ ok: true, listingId: LISTING, price: 9 });
    await userEvent.click(price.getByRole("button", { name: /list for/i }));
    const rare = spares.secrets.find((s) => s.cardId === card(38).id && s.tier === "rare")!;
    expect(listFn).toHaveBeenCalledWith({
      data: { kind: "secret", pullId: rare.pullId, price: expect.any(Number) },
    });
  });

  it("offers both of two that are alike, each as itself", async () => {
    const sheet = await opened();
    await userEvent.click(sheet.getByRole("button", { name: new RegExp(card(69).name) }));
    const copies = within(sheet.getByRole("list", { name: `Your copies of ${card(69).name}` }));
    expect(copies.getAllByRole("button")).toHaveLength(2);
    await userEvent.click(copies.getByRole("button", { name: /copy 2/ }));
    const price = within(await screen.findByRole("dialog", { name: "Set a price" }));
    listFn.mockResolvedValue({ ok: true, listingId: LISTING, price: 9 });
    await userEvent.click(price.getByRole("button", { name: /list for/i }));
    const [, second] = spares.secrets.filter((s) => s.cardId === card(69).id);
    expect(listFn.mock.lastCall![0].data.pullId).toBe(second!.pullId);
  });

  it("lets last copies in only when asked, and warns before one is priced", async () => {
    const sheet = await opened();
    const include = sheet.getByRole("button", { name: /include last copies/i });
    expect(include).toHaveAttribute("aria-pressed", "false");
    expect(sheet.getByText(/then it leaves your vault/)).toBeInTheDocument();
    await userEvent.click(include);
    const last = within(sheet.getByRole("region", { name: "Last copies" }));
    expect(last.getAllByText("Last copy")).toHaveLength(97);
    await userEvent.click(last.getByRole("button", { name: new RegExp(`${card(0).name}.*Last copy`) })); // prettier-ignore
    expect(await screen.findByText(/When it sells, it leaves your vault/)).toBeInTheDocument();
  });

  it("finds a card by its team, and says where the match is when no spare is one", async () => {
    const sheet = await opened();
    const field = sheet.getByRole("searchbox", { name: "Find a card" });
    await userEvent.type(field, "salt pepper");
    expect(sheet.getByText("No spare goes by that.")).toBeInTheDocument();
    const include = sheet.getByRole("button", { name: /include last copies/i });
    expect(include).toHaveTextContent("12");
    await userEvent.click(include);
    expect(sheet.getAllByText("Last copy")).toHaveLength(12);
    await userEvent.clear(field);
    await userEvent.type(field, "zzz");
    expect(sheet.getByText("None of these cards goes by that.")).toBeInTheDocument();
  });

  it("comes back from the price to the card it was left at", async () => {
    const sheet = await opened();
    await userEvent.type(sheet.getByRole("searchbox"), card(38).name);
    await userEvent.click(sheet.getByRole("button", { name: new RegExp(`${card(38).name}.*2 copies`) })); // prettier-ignore
    await userEvent.click(sheet.getByRole("button", { name: /You keep Rare/ }));
    const price = within(await screen.findByRole("dialog", { name: "Set a price" }));
    await userEvent.click(price.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("searchbox")).toHaveValue(card(38).name);
    const row = screen.getByRole("button", { expanded: true });
    expect(row).toHaveTextContent(card(38).name);
    expect(row).toHaveFocus();
    expect(listFn).not.toHaveBeenCalled();
  });

  it("explains the choice to somebody without a single spare", async () => {
    sparesFn.mockResolvedValue({ ...spares, secrets: spares.secrets.filter((s) => s.lastCopy) });
    const sheet = await opened();
    expect(sheet.getByText("No spare copies yet.")).toBeInTheDocument();
    expect(sheet.getByRole("button", { name: /include last copies/i })).toBeInTheDocument();
    expect(cards(sheet)).toHaveLength(0);
  });

  it("stays as short for a Vault that has grown by fifty", async () => {
    sparesFn.mockResolvedValue(bigCollection(169).spares);
    expect(cards(await opened())).toHaveLength(4);
  });
});

describe("a spare that is spoken for", () => {
  const held = (pullId: string, tier: string, committed?: "market" | "offer") => ({ pullId, cardId: "card-1", name: "Porch Lights", artUrl: null, tier, collection: null, lastCopy: false, viewerOwns: true, ...(committed && { committed }) }); // prettier-ignore
  const mine = (over: object) =>
    sparesFn.mockResolvedValue({ participantId: ME, ownedRoster: [], roster: [], secrets: [], blocked: [], ...over }); // prettier-ignore
  const picker = async () => {
    await userEvent.click(await screen.findByRole("button", { name: /list a spare/i, hidden: true })); // prettier-ignore
    return within(await screen.findByRole("dialog", { name: "List a spare" }));
  };
  const copiesOf = async (sheet: ReturnType<typeof within>, name: string) => {
    const row = sheet.getByRole("button", { name: new RegExp(name) });
    if (row.getAttribute("aria-expanded") === "false") await userEvent.click(row);
    return within(sheet.getByRole("list", { name: `Your copies of ${name}` }));
  };

  it("is shown beside the one that can go, and can go itself once it is withdrawn", async () => {
    mine({ secrets: [held("p-mythic", "mythic", "market"), held("p-rare", "rare")] });
    stallFn.mockResolvedValue({ active: [myListing], recent: [] });
    renderStall();
    const sheet = await picker();
    expect(sheet.getByText("1 spare copy, of 1 card.")).toBeInTheDocument();
    const copies = await copiesOf(sheet, "Porch Lights");
    expect(copies.getAllByRole("listitem")).toHaveLength(2);
    expect(copies.getByText("Mythic").closest("li")).toHaveTextContent(/^MythicUp for sale$/);
    const [rare, ...others] = copies.getAllByRole("button");
    expect(others).toEqual([]);
    // It is still theirs, and may be gone tomorrow: the row says both, and so does the price.
    expect(rare).toHaveTextContent(/^RareYou keep Mythic \(up for sale\)/);
    await userEvent.click(rare!);
    const price = within(await screen.findByRole("dialog", { name: "Set a price" }));
    expect(price.getByText(/^You keep/).parentElement).toHaveTextContent(/^You keep ?Mythic \(up for sale\)$/); // prettier-ignore
    listFn.mockResolvedValue({ ok: true, listingId: LISTING, price: 9 });
    await userEvent.click(price.getByRole("button", { name: /list for/i }));
    expect(listFn).toHaveBeenCalledWith({ data: { kind: "secret", pullId: "p-rare", price: expect.any(Number) } }); // prettier-ignore

    // Withdrawn: the spares are read again, and this time both of them are free.
    mine({ secrets: [held("p-mythic", "mythic"), held("p-rare", "rare")] });
    stallFn.mockResolvedValue({ active: [], recent: [] });
    cancelFn.mockResolvedValue({ ok: true });
    // In jsdom the sheet that closed still covers the page for the accessibility tree.
    const withdraw = { name: "Withdraw", hidden: true };
    await userEvent.click(await screen.findByRole("button", withdraw));
    await waitFor(() => expect(screen.queryByRole("button", withdraw)).toBeNull());
    const again = await copiesOf(await picker(), "Porch Lights");
    expect(again.getAllByRole("button")).toHaveLength(2);
  });

  it("may be listed out of an offer, but never the last player card that stays", async () => {
    const copy = (copyId: string, eventParticipantId: string, committed?: string) => ({ copyId, eventParticipantId, edition: "gold", viewerOwns: true, assertedBy: "server", ...(committed && { committed }) }); // prettier-ignore
    mine({
      roster: [copy("a1", "ep-1", "offer"), copy("a2", "ep-1")],
      secrets: [held("p-offered", "epic", "offer"), held("p-rare", "rare")],
    });
    renderStall();
    const sheet = await picker();
    expect((await copiesOf(sheet, "Porch Lights")).getAllByRole("button")).toHaveLength(2);
    const player = await copiesOf(sheet, "Alice Ace");
    expect(player.queryAllByRole("button")).toEqual([]);
    expect(player.getByText("In a pending offer")).toBeInTheDocument();
    expect(player.getByText("You keep this one")).toBeInTheDocument();
  });

  it("offers neither of the other two while the third is up for sale and in an offer", async () => {
    // The server counts that one twice and answers last_copy for both, so a price would be typed
    // for nothing.
    const copy = (copyId: string, over = {}) => ({ copyId, eventParticipantId: "ep-1", edition: "gold", viewerOwns: true, assertedBy: "server", ...over }); // prettier-ignore
    mine({ roster: [copy("a1", { committed: "market", commitments: 2 }), copy("a2"), copy("a3")] });
    renderStall();
    const copies = await copiesOf(await picker(), "Alice Ace");
    expect(copies.queryAllByRole("button")).toEqual([]);
    expect(copies.getAllByText("Can go once an offer or a sale ends")).toHaveLength(2);
  });

  it("counts no more to spare than the stall will take, and leaves the choice of which", async () => {
    const copy = (copyId: string, over = {}) => ({ copyId, eventParticipantId: "ep-1", edition: "gold", viewerOwns: true, assertedBy: "server", ...over }); // prettier-ignore
    mine({ roster: [copy("a1", { committed: "market", commitments: 2 }), copy("a2"), copy("a3"), copy("a4")] }); // prettier-ignore
    renderStall();
    const sheet = await picker();
    expect(sheet.getByText("1 spare copy, of 1 card.")).toBeInTheDocument();
    expect(sheet.getByRole("button", { name: /Alice Ace/ })).toHaveTextContent("4 copies, 1 to spare"); // prettier-ignore
    expect((await copiesOf(sheet, "Alice Ace")).getAllByRole("button")).toHaveLength(3);
  });
});

describe("pricing a spare", () => {
  async function staged() {
    await userEvent.click(await screen.findByRole("button", { name: /list a spare/i }));
    await userEvent.click(await screen.findByRole("button", { name: /alice ace/i }));
    return within(await screen.findByRole("dialog", { name: "Set a price" }));
  }

  // The name and the finish can both be the same, and then the picture was all there was to go by.
  describe("for two cards of one name", () => {
    const copy = (pullId: string, collection: string | null, tier = "rare", over = {}) => ({ pullId, cardId: `of-${collection}`, name: "Bean Ashby", artUrl: null, tier, collection, lastCopy: false, viewerOwns: true, ...over }); // prettier-ignore
    const gold = { copyId: "a1", eventParticipantId: "ep-1", edition: "gold", viewerOwns: true, assertedBy: "server" }; // prettier-ignore
    beforeEach(() => {
      sparesFn.mockResolvedValue({
        participantId: ME,
        ownedRoster: [],
        roster: [gold, { ...gold, copyId: "a2", edition: "standard" }],
        secrets: [
          copy("pets-rare", "pets"),
          copy("pets-common", "pets", "common"),
          copy("wags-rare", "wags"),
          copy("wags-legendary", "wags", "legendary"),
          copy("wags-rare-too", "wags"),
          copy("loose", null, "rare", { lastCopy: true }),
        ],
        blocked: [],
      });
      renderStall();
    });
    /** To the price of the first copy like that. */
    async function priced(card: RegExp, which: RegExp) {
      const list = within(await screen.findByRole("dialog", { name: "List a spare" }));
      const row = await list.findByRole("button", { name: card });
      if (row.getAttribute("aria-expanded") === "false") await userEvent.click(row);
      await userEvent.click(list.getAllByRole("button", { name: which })[0]!);
      const sheet = within(await screen.findByRole("dialog", { name: "Set a price" }));
      return { sheet, go: sheet.getByRole("button", { name: /^List for/ }) };
    }
    const opened = () =>
      screen.findByRole("button", { name: /list a spare/i }).then(userEvent.click);

    it.each([
      ["one set", /Bean Ashby ?Pets/, "Pets · Rare", "Common", "pets-rare"],
      ["the other", /Bean Ashby ?WAGs/, "WAGs · Rare", "Rare and Legendary", "wags-rare"],
    ])("says in words that it is the one from %s", async (_, card, print, keeps, pullId) => {
      await opened();
      const { sheet, go } = await priced(card, /^Level \d of 5 ?Rare/);
      expect(sheet.getByText("Bean Ashby")).toBeInTheDocument();
      expect(sheet.getByText((_, e) => e?.id.endsWith("-print") ?? false)).toHaveTextContent(new RegExp(`^${print}$`)); // prettier-ignore
      // The same is said of the button that does it, to whoever never sees the card.
      expect(go).toHaveAccessibleDescription(`Bean Ashby ${print} You keep ${keeps}`);
      listFn.mockResolvedValue({ ok: true, listingId: LISTING, price: 9 });
      await userEvent.click(go);
      expect(listFn).toHaveBeenCalledWith({ data: { kind: "secret", pullId, price: expect.any(Number) } }); // prettier-ignore
    });

    it("names a player's card for what it is, and one in no set by its finish alone", async () => {
      await opened();
      const { sheet, go } = await priced(/Alice Ace/, /^Gold/);
      expect(go).toHaveAccessibleDescription("Alice Ace Player card · Gold You keep Standard");
      await userEvent.click(sheet.getByRole("button", { name: "Back" }));
      await userEvent.click(screen.getByRole("button", { name: /include last copies/i }));
      const { go: last } = await priced(/Bean Ashby.*Last copy/, /Last copy/);
      expect(last).toHaveAccessibleDescription(
        "Bean Ashby Rare Last copy of Bean Ashby. When it sells, it leaves your vault.",
      );
    });

    it("starts at its top, however far down the list the card was", async () => {
      await opened();
      const page = () => screen.getByRole("dialog").querySelector(".overflow-y-auto")!;
      page().scrollTop = 400;
      const { sheet } = await priced(/Bean Ashby ?WAGs/, /^Level \d of 5 ?Rare/);
      expect(page().scrollTop).toBe(0);
      // A price that is typed does not start it over.
      page().scrollTop = 90;
      await userEvent.type(sheet.getByLabelText(/your price/i), "1");
      expect(page().scrollTop).toBe(90);
    });

    it("lists nothing when the keyboard shuts it", async () => {
      await opened();
      await priced(/Bean Ashby ?Pets/, /^Level \d of 5 ?Rare/);
      const sheet = screen.getByRole("dialog");
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(sheet).toHaveAttribute("data-state", "closed"));
      expect(listFn).not.toHaveBeenCalled();
    });
  });

  it("does not open the keyboard over the card it is about", async () => {
    spareOf("gold");
    renderStall();
    const sheet = await staged();
    expect(document.activeElement).not.toBe(sheet.getByLabelText(/your price/i));
  });

  it("goes back to the cards without listing anything", async () => {
    spareOf("gold");
    renderStall();
    const sheet = await staged();
    await userEvent.click(sheet.getByRole("button", { name: /pick another|back/i }));
    expect(await screen.findByRole("dialog", { name: "List a spare" })).toBeInTheDocument();
    expect(listFn).not.toHaveBeenCalled();
  });

  it("refuses a price that is no price", async () => {
    spareOf("gold");
    renderStall();
    const sheet = await staged();
    await userEvent.clear(sheet.getByLabelText(/your price/i));
    expect(sheet.getByRole("button", { name: "Name a price" })).toBeDisabled();
  });

  it.each(["0", "1.5", "10000", "-3"])(
    "says what a price can be when %s is typed",
    async (typed) => {
      spareOf("gold");
      renderStall();
      const sheet = await staged();
      const box = sheet.getByLabelText(/your price/i);
      await userEvent.clear(box);
      // Empty is on its way to a price, and nothing to be told off for.
      expect(box).not.toBeInvalid();
      expect(sheet.queryByRole("alert")).toBeNull();

      await userEvent.type(box, typed);
      const rule = "Enter a whole number from 1 to 9,999 dust.";
      expect(sheet.getByRole("alert")).toHaveTextContent(rule);
      expect(box).toBeInvalid();
      expect(box).toHaveAccessibleDescription(rule);
      expect(sheet.getByRole("button", { name: "Name a price" })).toBeDisabled();

      await userEvent.clear(box);
      expect(sheet.queryByRole("alert")).toBeNull();
      for (const good of ["1", "9999"]) {
        await userEvent.clear(box);
        await userEvent.type(box, good);
        expect(sheet.queryByRole("alert")).toBeNull();
        expect(box).not.toBeInvalid();
        expect(sheet.getByRole("button", { name: `List for ${good} dust` })).toBeEnabled();
      }
      expect(listFn).not.toHaveBeenCalled();
    },
  );
});

describe("a price being named while the collection changes", () => {
  const secret = (pullId: string, tier: string, over = {}) => ({ pullId, cardId: "of-lake-house", name: "Kit Moss", artUrl: null, tier, collection: "lake-house", lastCopy: false, viewerOwns: true, ...over }); // prettier-ignore
  const player = (copyId: string, over = {}) => ({ copyId, eventParticipantId: "ep-1", edition: "gold", viewerOwns: true, assertedBy: "server", ...over }); // prettier-ignore
  const holds = (over: object) =>
    sparesFn.mockResolvedValue({ participantId: ME, ownedRoster: [], roster: [], secrets: [], blocked: [], ...over }); // prettier-ignore
  /** Something of theirs moved, and this phone is told to go and ask. */
  async function moved(over: object) {
    holds(over);
    await act(async () => nudged.tell());
  }
  const rare = secret("rare", "rare");
  const common = secret("common", "common", { committed: "market" });

  /** The copy that IS rare, and not the one whose line says that a rare one stays. */
  const RARE = /^Level \d of 5 ?Rare/;
  /** To the price of one copy, with thirty typed as the price. */
  async function pricing(card: RegExp, which?: RegExp) {
    await userEvent.click(await screen.findByRole("button", { name: /list a spare/i }));
    const list = within(await screen.findByRole("dialog", { name: "List a spare" }));
    const row = await list.findByRole("button", { name: card });
    if (row.getAttribute("aria-expanded") === "false") await userEvent.click(row);
    if (which) await userEvent.click(list.getAllByRole("button", { name: which })[0]!);
    const sheet = within(await screen.findByRole("dialog", { name: "Set a price" }));
    await userEvent.clear(price(sheet));
    await userEvent.type(price(sheet), "30");
    return sheet;
  }
  type Sheet = ReturnType<typeof within>;
  const price = (sheet: Sheet) => sheet.getByLabelText(/your price/i);
  const go = (sheet: Sheet) => sheet.getByRole("button", { name: /^List for 30 dust$/ });
  const listed = (pullId: string) => ({ data: { kind: "secret", pullId, price: 30 } });
  beforeEach(() => listFn.mockResolvedValue({ ok: true, listingId: LISTING, price: 30 }));

  it("stops at the last copy once the one that was to stay is sold, and keeps the price", async () => {
    holds({ secrets: [rare, common] });
    renderStall();
    const sheet = await pricing(/Kit Moss/, RARE);
    expect(sheet.getByText(/^You keep/).parentElement).toHaveTextContent("Common (up for sale)");
    expect(go(sheet)).toBeEnabled();

    await moved({ secrets: [{ ...rare, lastCopy: true }] });
    const warning = await sheet.findByRole("alert");
    expect(warning).toHaveTextContent("This is now your last copy of Kit Moss. When it sells, it leaves your vault."); // prettier-ignore
    expect(sheet.queryByText(/^You keep/)).toBeNull();
    expect(sheet.getByText("Last copy")).toBeInTheDocument();
    expect(price(sheet)).toHaveValue(30);
    const stopped = sheet.getByRole("button", { name: "See the warning" });
    expect(stopped).toBeDisabled();
    expect(stopped).toHaveAccessibleDescription(/Kit Moss .*Rare This is now your last copy/);

    await userEvent.click(sheet.getByRole("button", { name: "Got it" }));
    expect(listFn).not.toHaveBeenCalled();
    await waitFor(() => expect(go(sheet)).toHaveFocus());
    expect(sheet.getByText(/When it sells, it leaves your vault/)).toBeInTheDocument();
    await userEvent.click(go(sheet));
    expect(listFn).toHaveBeenCalledWith(listed("rare"));
  });

  it("takes the warning back when another copy comes in, and asks again when that one goes", async () => {
    holds({ secrets: [{ ...rare, lastCopy: true }] });
    renderStall();
    await userEvent.click(await screen.findByRole("button", { name: /list a spare/i }));
    await userEvent.click(await screen.findByRole("button", { name: /include last copies/i }));
    await userEvent.keyboard("{Escape}");
    const sheet = await lastOnePriced();
    // Chosen as the last one, with the warning over the button: nothing is asked twice.
    expect(sheet.getByText(/^Last copy of/)).toBeInTheDocument();
    expect(go(sheet)).toBeEnabled();

    await moved({ secrets: [rare, { ...common, committed: undefined }] });
    await waitFor(() => expect(sheet.queryByText(/leaves your vault/)).toBeNull());
    expect(sheet.getByText(/^You keep/).parentElement).toHaveTextContent(/^You keep ?Common$/);
    expect(go(sheet)).toBeEnabled();

    await moved({ secrets: [{ ...rare, lastCopy: true }] });
    expect(await sheet.findByRole("alert")).toHaveTextContent(/now your last copy/);
    expect(sheet.getByRole("button", { name: "See the warning" })).toBeDisabled();
  });

  /** The same way in, past the button that lets last copies into the list. */
  async function lastOnePriced() {
    await userEvent.click(await screen.findByRole("button", { name: /list a spare/i, hidden: true })); // prettier-ignore
    const list = within(await screen.findByRole("dialog", { name: "List a spare" }));
    const include = list.queryByRole("button", { name: /include last copies/i });
    if (include) await userEvent.click(include);
    await userEvent.click(await list.findByRole("button", { name: /Kit Moss/ }));
    const sheet = within(await screen.findByRole("dialog", { name: "Set a price" }));
    await userEvent.clear(price(sheet));
    await userEvent.type(price(sheet), "30");
    return sheet;
  }

  it("never puts the other of two that are alike in the place of one that is gone", async () => {
    const twin = secret("rare-too", "rare");
    holds({ secrets: [rare, twin] });
    renderStall();
    const sheet = await pricing(/Kit Moss/, RARE);
    await moved({ secrets: [{ ...twin, lastCopy: true }] });
    expect(await sheet.findByRole("alert")).toHaveTextContent("This copy is no longer in your vault."); // prettier-ignore
    expect(sheet.queryByRole("button", { name: /^List for/ })).toBeNull();
    await userEvent.click(sheet.getByRole("button", { name: "Pick another copy" }));
    expect(await screen.findByRole("dialog", { name: "List a spare" })).toBeInTheDocument();
    expect(listFn).not.toHaveBeenCalled();
  });

  it("does not list a copy again that went up for sale from another phone", async () => {
    holds({ secrets: [rare, secret("common", "common")] });
    renderStall();
    const sheet = await pricing(/Kit Moss/, RARE);
    await moved({ secrets: [{ ...rare, committed: "market" }, secret("common", "common")] });
    expect(await sheet.findByRole("alert")).toHaveTextContent("This copy is already up for sale."); // prettier-ignore
    expect(sheet.getByRole("button", { name: "Pick another copy" })).toBeEnabled();
  });

  it("keeps the one player card that is left, whatever was being asked for it", async () => {
    holds({ roster: [player("a1"), player("a2", { edition: "standard" })] });
    renderStall();
    const sheet = await pricing(/Alice Ace/, /^Gold/);
    const { copyId, eventParticipantId, edition } = player("a1");
    await moved({
      blocked: [{ item: { kind: "roster", copyId, eventParticipantId, edition }, reason: "only-copy" }], // prettier-ignore
    });
    expect(await sheet.findByRole("alert")).toHaveTextContent("A player card always leaves one with you, so this copy can’t go up now."); // prettier-ignore
    expect(sheet.queryByRole("button", { name: /^List for/ })).toBeNull();
    expect(listFn).not.toHaveBeenCalled();
  });

  it("goes by the print and not by its name when two sets have one", async () => {
    const wags = { cardId: "of-wags", collection: "wags" };
    holds({ secrets: [rare, secret("common", "common"), secret("w-rare", "rare", wags), secret("w-epic", "epic", wags)] }); // prettier-ignore
    renderStall();
    const sheet = await pricing(/Kit Moss ?Lake House/i, RARE);
    // The other set is down to one, and that is not this card's business.
    await moved({ secrets: [rare, secret("common", "common"), secret("w-rare", "rare", { ...wags, lastCopy: true })] }); // prettier-ignore
    await waitFor(() => expect(sparesFn).toHaveBeenCalledTimes(2));
    expect(sheet.queryByRole("alert")).toBeNull();
    expect(go(sheet)).toHaveAccessibleDescription(/Kit Moss .*Rare You keep Common$/);
    await userEvent.click(go(sheet));
    expect(listFn).toHaveBeenCalledWith(listed("rare"));
  });

  it("lists nothing while the collection cannot be read, and goes on once it can", async () => {
    holds({ secrets: [rare, common] });
    renderStall();
    const sheet = await pricing(/Kit Moss/, RARE);
    sparesFn.mockRejectedValue(new Error("offline"));
    await act(async () => nudged.tell());
    expect(await sheet.findByRole("alert")).toHaveTextContent("Could not check your copies just now, so nothing is listed."); // prettier-ignore
    expect(sheet.queryByRole("button", { name: /^List for/ })).toBeNull();

    holds({ secrets: [rare, common] });
    await userEvent.click(sheet.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(go(sheet)).toBeEnabled());
    expect(price(sheet)).toHaveValue(30);
    expect(sheet.queryByRole("alert")).toBeNull();
  });

  // The poke is a courtesy and can get lost. The server lets somebody's only secret go without a
  // word, so what was read here is held against a fresh answer before anything is sent.
  it.each([
    [
      "the other copy went",
      { secrets: [{ ...rare, lastCopy: true }] },
      /now your last copy/,
      "Got it",
    ],
    ["this copy went", { secrets: [secret("common", "common")] }, /no longer in your vault/, "Pick another copy"], // prettier-ignore
  ])("asks once more before it lists, and stops when %s unheard", async (_, over, says, next) => {
    holds({ secrets: [rare, common] });
    renderStall();
    const sheet = await pricing(/Kit Moss/, RARE);
    holds(over);
    await userEvent.click(go(sheet));
    const alert = await sheet.findByRole("alert");
    expect(alert).toHaveTextContent(says);
    // What there is to do about it comes next, or is that button now: the one that was pressed.
    if (next === "Got it") await userEvent.tab();
    expect(sheet.getByRole("button", { name: next })).toHaveFocus();
    expect(listFn).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(price(sheet)).toHaveValue(30);
  });

  it("stops when what stays behind has changed unheard, and lists at the next press", async () => {
    holds({ secrets: [rare, common] });
    renderStall();
    const sheet = await pricing(/Kit Moss/, RARE);
    holds({ secrets: [rare, { ...common, committed: "offer" }] });
    await userEvent.click(go(sheet));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Your copies just changed. Check what you keep, then list it")); // prettier-ignore
    expect(listFn).not.toHaveBeenCalled();
    expect(sheet.getByText(/^You keep/).parentElement).toHaveTextContent("in a pending offer");
    await userEvent.click(go(sheet));
    expect(listFn).toHaveBeenCalledWith(listed("rare"));
  });

  // Going back is open while the collection is asked, so another card can be on the step by then.
  it.each([
    ["that it was not listed", { secrets: [secret("w-rare", "rare", { cardId: "of-wags", name: "Bean Ashby" })] }, "Not listed. Your copies just changed"], // prettier-ignore
    ["that it is up", {}, "Up for 30 dust"],
  ])("says %s to somebody who is pricing another card by then", async (_, over, says) => {
    const bean = secret("w-rare", "rare", { cardId: "of-wags", name: "Bean Ashby" });
    const all = { secrets: [rare, common, bean, { ...bean, pullId: "w-too" }] };
    holds(all);
    renderStall();
    const sheet = await pricing(/Kit Moss/, RARE);
    let answer = (_: unknown) => {};
    sparesFn.mockReturnValue(new Promise((done) => (answer = done)));
    await userEvent.click(go(sheet));
    await userEvent.click(sheet.getByRole("button", { name: "Back" }));
    const list = within(await screen.findByRole("dialog", { name: "List a spare" }));
    await userEvent.click(list.getByRole("button", { name: /Bean Ashby/ }));
    await userEvent.click(list.getAllByRole("button", { name: RARE })[0]!);
    await act(async () => answer({ participantId: ME, ownedRoster: [], roster: [], blocked: [], ...all, ...over })); // prettier-ignore
    await waitFor(() => expect(toast).toHaveBeenCalledWith(says));
    const other = screen.getByRole("dialog", { name: "Set a price" });
    expect(other).toHaveAttribute("data-state", "open");
    expect(within(other).getByText("Bean Ashby")).toBeInTheDocument();
  });

  it("says so to somebody who had closed it by then", async () => {
    holds({ secrets: [rare, common] });
    renderStall();
    const sheet = await pricing(/Kit Moss/, RARE);
    let answer = (_: unknown) => {};
    sparesFn.mockReturnValue(new Promise((done) => (answer = done)));
    await userEvent.click(go(sheet));
    await userEvent.keyboard("{Escape}");
    await act(async () => answer({ participantId: ME, ownedRoster: [], roster: [], secrets: [], blocked: [] })); // prettier-ignore
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Not listed. Your copies just changed"));
    expect(listFn).not.toHaveBeenCalled();
  });
});
