// What the Trading Post says when a trade goes through, and who turns up to say it. The offers
// and their buttons are tested where they live; here the panel is a yes and a no.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppToaster } from "@/components/app-toaster";

const answerWith = vi.hoisted(() => vi.fn());
const search = vi.hoisted(() => ({ current: {} as { make?: 1; wishlist?: 1 } }));
const REVIEWED = vi.hoisted(() => ["proposer:roster:c-1:gold", "recipient:roster:c-2:standard"]);
const enter = vi.hoisted(() => vi.fn(() => ({ play: vi.fn(), leave: vi.fn() })));
vi.mock("@/lib/mascot/actor", () => ({ canDraw: () => true, atHand: () => true, enter }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { back: vi.fn() } }),
  useCanGoBack: () => false,
  createFileRoute: () => (options: Record<string, unknown>) => ({
    ...options,
    options,
    useSearch: () => search.current,
  }),
}));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: () => answerWith,
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  // The one read made here itself: who has claimed a card or signed in, the reader included.
  useQuery: () => ({
    data: ["me", "bob", "dana", "kit"].map((id) => ({ id, name: id, reachable: id !== "kit" })),
  }),
  useQueryClient: () => ({ invalidateQueries: vi.fn(() => Promise.resolve()) }),
}));
vi.mock("@/hooks/use-account", () => ({ useAuthUser: () => ({ user: null, loading: false }) }));
vi.mock("@/hooks/use-event-bundle", () => ({
  useEventBundle: () => ({ event: null, bundle: null, error: null, realtimeDegraded: false }),
}));
vi.mock("@/hooks/use-photo-urls", () => ({
  useEventCardUrls: () => ({ data: undefined }),
  useEventCardBack: () => ({ data: undefined }),
}));
const markSeen = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-trade-badge", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  markTradeOffersSeen: markSeen,
}));
const offers = vi.hoisted(() => ({ current: {} as object }));
vi.mock("@/hooks/use-trades", () => ({
  useTradeOffers: () => ({ data: undefined, ...offers.current }),
  useTradeFeed: () => ({ data: undefined, isPending: false, isError: false }),
  // A gold and a standard of one player, two of one secret and a secret held once.
  useTradeSpares: () => ({
    data: {
      roster: ["gold", "standard"].map((edition) => ({ copyId: edition, eventParticipantId: "ep-1", edition })), // prettier-ignore
      secrets: ["a", "a", "b"].map((cardId, i) => ({ pullId: `p-${i}`, cardId, name: "Kit Moss", tier: "rare", lastCopy: cardId === "b" })), // prettier-ignore
    },
  }),
}));
vi.mock("@/hooks/use-held", () => ({
  useMine: () => () => ({ count: 0, best: null }),
  useFaceOf: () => () => null,
}));
vi.mock("@/hooks/use-trade-ask", () => ({ useTradeAsk: () => null, useWaitingAsk: () => null }));
vi.mock("@/lib/member-token", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMemberSession: () => ({ participantId: "me" }),
}));
vi.mock("@/lib/card-confetti", () => ({ burst: vi.fn(() => Promise.resolve()) }));
vi.mock("@/lib/card-sfx", () => ({ cue: vi.fn() }));
vi.mock("@/hooks/use-back-step", () => ({ useBackStep: () => ({ up: false }) }));
vi.mock("@/hooks/use-wishlist", () => ({ useWishlist: () => ({}) }));
vi.mock("@/components/wishlist", () => ({ Wishlist: () => null, WishLine: () => null }));
vi.mock("@/components/trade-tray", () => ({ TradeTray: () => null }));
vi.mock("@/components/trade-builder", () => ({ TradeBuilder: () => null }));
vi.mock("@/components/collection-complete", () => ({
  CollectionComplete: ({ label }: { label: string }) => <p>{label} complete</p>,
}));
vi.mock("@/components/trade-offers", () => ({
  TradeOffersPanel: (on: {
    read: string;
    reachableCount: number | null;
    spareCount: number | null;
    onAccept: (id: string, reviewed: string[]) => void;
    onDecline: (id: string) => void;
  }) => (
    <>
      <p>read: {on.read}</p>
      <p>{`can be asked: ${on.reachableCount}, to spare: ${on.spareCount}`}</p>
      <button onClick={() => on.onAccept("offer-1", REVIEWED)}>Accept</button>
      <button onClick={() => on.onDecline("offer-1")}>Decline</button>
    </>
  ),
}));

import { OFFER_CHANGED, OFFER_UNREAD } from "@/lib/trades";
import { Route } from "./players.trade";

const TradePage = (Route as unknown as { component: () => React.JSX.Element }).component;

const page = (messages = true) => (
  <>
    <TradePage />
    {messages && <AppToaster offset={{ bottom: "0px" }} />}
  </>
);

async function press(name: "Accept" | "Decline", answer: object) {
  answerWith.mockResolvedValue(answer);
  const view = render(page());
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
    await Promise.resolve();
  });
  return view;
}

describe("answering a trade", () => {
  beforeEach(() => vi.clearAllMocks());
  // A message outlives the screen it was said on, so it would be in the next test as well.
  afterEach(() => {
    toast.dismiss();
  });

  it("says it went through, with the mascot on the message to nod at it", async () => {
    await press("Accept", { ok: true, completedCollections: [] });
    const message = await screen.findByText("Trade done");
    expect(message.querySelector(".nf-cameo-trade")).not.toBeNull();
    expect(enter).toHaveBeenCalledExactlyOnceWith(expect.anything(), "corner", "swap", expect.anything()); // prettier-ignore
  });

  it("does not have him nod again when the message comes back from under a full screen", async () => {
    const { rerender } = await press("Accept", { ok: true, completedCollections: [] });
    await screen.findByText("Trade done");
    // He has to have turned up for it to be a second time.
    await act(() => new Promise((r) => setTimeout(r, 10)));
    rerender(page(false));
    expect(screen.queryByText("Trade done")).toBeNull();
    rerender(page());
    expect(await screen.findByText("Trade done")).toBeInTheDocument();
    expect(enter).toHaveBeenCalledOnce();
  });

  it("leaves the screen to the set it finished", async () => {
    const done = { participantId: "me", collection: "pets", label: "Pets", size: 4 };
    await press("Accept", { ok: true, completedCollections: [done] });
    expect(await screen.findByText("Pets complete")).toBeInTheDocument();
    expect(enter).not.toHaveBeenCalled();
  });

  it("has nobody nod at an offer that fell through", async () => {
    await press("Accept", { ok: false, reason: "voided" });
    expect(await screen.findByText("One of those cards has already moved on")).toBeInTheDocument();
    expect(enter).not.toHaveBeenCalled();
  });

  it("sends the deal that was looked at along with the yes", async () => {
    await press("Accept", { ok: true, completedCollections: [] });
    expect(answerWith).toHaveBeenCalledExactlyOnceWith({
      data: { offerId: "offer-1", reviewed: REVIEWED },
    });
  });

  it.each([
    ["incomplete", OFFER_UNREAD],
    ["changed", OFFER_CHANGED],
    ["resolved", "That offer was already settled"],
  ])("says why nothing moved when the answer is %s", async (reason, line) => {
    await press("Accept", { ok: false, reason });
    expect(await screen.findByText(line)).toBeInTheDocument();
    expect(screen.queryByText("Trade done")).toBeNull();
    expect(enter).not.toHaveBeenCalled();
  });

  it("has nobody nod at a no", async () => {
    await press("Decline", { ok: true });
    expect(await screen.findByText("Declined")).toBeInTheDocument();
    expect(enter).not.toHaveBeenCalled();
  });
});

it("counts the others an offer can reach, and pairs of copies as one spare each", () => {
  render(page());
  expect(screen.getByText("can be asked: 2, to spare: 2")).toBeInTheDocument();
});

describe("what it knows of the offers", () => {
  const state = { isError: false, isPending: false, isFetching: false, isPaused: false };
  afterEach(() => {
    offers.current = {};
  });

  it.each([
    ["ready", {}],
    ["loading", { isPending: true, isFetching: true }],
    ["failed", { isError: true }],
    // Asked again, and with no signal at all: a read that waits doesn't fail by itself.
    ["loading", { isError: true, isFetching: true }],
    ["failed", { isPending: true, isPaused: true }],
  ])("is %s for %o", (read, over) => {
    offers.current = { ...state, ...over };
    render(page());
    expect(screen.getByText(`read: ${read}`)).toBeInTheDocument();
  });
});

describe("what counts as having seen an offer", () => {
  const waiting = (...ids: string[]) => {
    offers.current = { data: { inbox: ids.map((id) => ({ id })), outbox: [] }, isPending: false, isError: false, isFetching: false, isPaused: false }; // prettier-ignore
  };
  const hide = (hidden: boolean) => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
  };
  const turnTo = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));
  beforeEach(() => markSeen.mockClear());
  afterEach(() => {
    offers.current = {};
    search.current = {};
    vi.restoreAllMocks();
  });

  it("keeps an incoming offer unread beneath a direct wishlist link", () => {
    search.current = { wishlist: 1 };
    waiting("one");
    render(page());
    expect(markSeen).not.toHaveBeenCalled();
  });
  it("is the Inbox on the screen, and nothing needs a tap", () => {
    waiting("one", "two");
    render(page());
    expect(markSeen).toHaveBeenLastCalledWith(["one", "two"]);
  });

  it("is not an offer that comes in under the Feed, until the Inbox is turned to", () => {
    waiting("one");
    const { rerender } = render(page());
    turnTo("Feed");
    markSeen.mockClear();
    waiting("one", "two");
    rerender(page());
    expect(markSeen).not.toHaveBeenCalled();
    turnTo("Sent");
    expect(markSeen).not.toHaveBeenCalled();
    turnTo("Inbox");
    expect(markSeen).toHaveBeenLastCalledWith(["one", "two"]);
  });

  it("is not one that comes in while somebody puts an offer of their own together", () => {
    search.current = { make: 1 };
    waiting("one");
    const { rerender } = render(page());
    expect(markSeen).not.toHaveBeenCalled();
    search.current = {};
    rerender(page());
    expect(markSeen).toHaveBeenLastCalledWith(["one"]);
  });

  it("is not one that comes in with the phone in a pocket", () => {
    hide(true);
    waiting("one");
    render(page());
    expect(markSeen).not.toHaveBeenCalled();
    hide(false);
    expect(markSeen).toHaveBeenLastCalledWith(["one"]);
  });
});
