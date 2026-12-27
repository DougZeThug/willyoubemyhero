// What the Trading Post says when a trade goes through, and who turns up to say it. The offers
// and their buttons are tested where they live; here the panel is one button that accepts.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppToaster } from "@/components/app-toaster";

const accept = vi.hoisted(() => vi.fn());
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
    useSearch: () => ({}),
  }),
}));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: () => accept,
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useQuery: () => ({ data: [] }),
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
vi.mock("@/hooks/use-trades", () => ({
  useTradeOffers: () => ({ data: undefined }),
  useTradeFeed: () => ({ data: undefined, isPending: false, isError: false }),
}));
vi.mock("@/hooks/use-held", () => ({ useHeld: () => () => 0 }));
vi.mock("@/hooks/use-trade-ask", () => ({ useTradeAsk: () => null }));
vi.mock("@/lib/member-token", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMemberSession: () => ({ participantId: "me" }),
}));
vi.mock("@/lib/card-confetti", () => ({ burst: vi.fn(() => Promise.resolve()) }));
vi.mock("@/lib/card-sfx", () => ({ cue: vi.fn() }));
vi.mock("@/components/trade-tray", () => ({ TradeTray: () => null }));
vi.mock("@/components/collection-complete", () => ({
  CollectionComplete: ({ label }: { label: string }) => <p>{label} complete</p>,
}));
vi.mock("@/components/trade-offers", () => ({
  TradeOffersPanel: ({ onAccept }: { onAccept: (id: string) => void }) => (
    <button onClick={() => onAccept("offer-1")}>Accept</button>
  ),
}));

import { Route } from "./players.trade";

const TradePage = (Route as unknown as { component: () => React.JSX.Element }).component;

async function acceptIt(answer: object) {
  accept.mockResolvedValue(answer);
  render(
    <>
      <TradePage />
      <AppToaster offset={{ bottom: "0px" }} />
    </>,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await Promise.resolve();
  });
}

describe("accepting a trade", () => {
  beforeEach(() => vi.clearAllMocks());
  // A message outlives the screen it was said on, so it would be in the next test as well.
  afterEach(() => void toast.dismiss());

  it("says so, with the mascot on the message to nod at it", async () => {
    await acceptIt({ ok: true, completedCollections: [] });
    const message = await screen.findByText("Trade done");
    expect(message.querySelector(".nf-cameo-trade")).not.toBeNull();
    expect(enter).toHaveBeenCalledExactlyOnceWith(expect.anything(), "corner", "swap", expect.anything()); // prettier-ignore
  });

  it("leaves the screen to the set it finished", async () => {
    const done = { participantId: "me", collection: "pets", label: "Pets", size: 4 };
    await acceptIt({ ok: true, completedCollections: [done] });
    expect(await screen.findByText("Pets complete")).toBeInTheDocument();
    expect(enter).not.toHaveBeenCalled();
  });

  it("has nobody nod at an offer that fell through", async () => {
    await acceptIt({ ok: false, reason: "voided" });
    expect(await screen.findByText("One of those cards has already moved on")).toBeInTheDocument();
    expect(enter).not.toHaveBeenCalled();
  });
});
