// The shop's chrome: the header line and the unclaimed state. The panels have their own tests.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { DUST_PRICES, SELL_BY_SECRET_TIER } from "@/lib/dust";
import { Route } from "./players.shop";

const member = vi.hoisted(() => ({ current: null as { participantId: string } | null }));
const dustOn = vi.hoisted(() => ({ current: true }));
const balance = vi.hoisted(() => ({ current: null as number | null }));
const shelf = vi.hoisted(() => ({
  current: { data: undefined as { listings: object[] } | undefined, isError: false },
}));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    Link: (props: { to: string; className?: string; children: ReactNode }) => (
      <a href={props.to} className={props.className}>
        {props.children}
      </a>
    ),
  };
});
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useQuery: () => ({ data: undefined }),
}));
vi.mock("@/hooks/use-event-bundle", () => ({
  useEventBundle: () => ({
    event: { id: "e1", dust_enabled: dustOn.current },
    bundle: null,
    loading: false,
    error: null,
    realtimeDegraded: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/lib/member-token", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMemberSession: () => member.current,
}));
vi.mock("@/hooks/use-account", () => ({ useAuthUser: () => ({ user: null, loading: false }) }));
vi.mock("@/hooks/use-daily-secret", () => ({
  useSecretActor: () => null,
  useMySecrets: () => ({ data: undefined }),
}));
vi.mock("@/hooks/use-my-collection", () => ({
  useMyCollection: () => ({ collection: {}, ready: true }),
}));
vi.mock("@/hooks/use-dust", () => ({
  useDustBalance: () => ({
    data: balance.current == null ? undefined : { balance: balance.current },
  }),
}));
vi.mock("@/hooks/use-photo-urls", () => ({
  useEventCardBack: () => ({ data: undefined }),
  useEventCardUrls: () => ({ data: undefined }),
}));
vi.mock("@/hooks/use-market", () => ({ useMarketListings: () => shelf.current }));
vi.mock("@/hooks/use-trade-nudge", () => ({ useTradeNudge: vi.fn() }));
vi.mock("@/lib/member.functions", () => ({ getClaimRoster: "fn:roster" }));
vi.mock("@/components/dust-shop", () => ({
  DustShopPanel: ({ earning }: { earning?: boolean }) => (
    <p>the desk{earning && ", for what pays"}</p>
  ),
}));
vi.mock("@/components/market-panel", () => ({
  MarketPanel: (props: {
    show: string;
    listing?: boolean;
    onList?: () => void;
    onEarn?: (from: number) => void;
  }) => (
    <p>
      the {props.show}
      {props.listing && ", listing"}
      <button onClick={() => props.onEarn?.(1492)}>Earn dust</button>
      {props.onList && <button onClick={props.onList}>List a spare</button>}
    </p>
  ),
}));

const Page = Route.options.component as () => ReactNode;

beforeEach(() => {
  member.current = null;
  dustOn.current = true;
  balance.current = null;
  shelf.current = { data: undefined, isError: false };
});

describe("the unclaimed shop", () => {
  it("does not count a balance nobody can have", () => {
    render(<Page />);
    expect(screen.getByRole("heading", { name: "Sell spare cards for Dust" })).toBeTruthy();
    expect(screen.queryByText("Counting…")).toBeNull();
  });

  it("still counts while a claimed player's balance is in the air", () => {
    member.current = { participantId: "p-alice" };
    render(<Page />);
    expect(screen.getByText("Counting…")).toBeTruthy();
  });

  it("still says dust is off for a guest, which is not about a balance", () => {
    dustOn.current = false;
    render(<Page />);
    expect(screen.getByText("The commissioner has not switched dust on yet.")).toBeTruthy();
  });

  it("heads the page with Market alone", () => {
    render(<Page />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^market$/i);
  });

  it("shows what selling buys, in the desk's own prices", () => {
    render(<Page />);
    expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "You sell 5 Rare secrets you have twice30 Dust each+150",
      "You buy a bonus secret pullOne more surprise card, on top of your free pack−150",
      "Dust left over0",
    ]);
    expect(5 * SELL_BY_SECRET_TIER.rare - DUST_PRICES.bonusPull).toBe(0);
  });

  it("has one way on, and the player code under it", () => {
    render(<Page />);
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual(["Save your cards and sell", "I have a player code"]); // prettier-ignore
  });
});

describe("the three rooms", () => {
  beforeEach(() => {
    member.current = { participantId: "p-alice" };
    balance.current = 1240;
  });
  const rooms = () => within(screen.getByRole("group", { name: "Market sections" }));
  const go = (name: string) => userEvent.click(rooms().getByRole("button", { name }));

  // Other people first, then your own stall, then the house.
  it("opens on what other people sell, and has the balance beside all three", async () => {
    render(<Page />);
    const names = rooms().getAllByRole("button");
    expect(names.map((t) => t.textContent)).toEqual(["Cards", "My stall", "Dust desk"]);
    const money = screen.getByRole("complementary", { name: "Your balance" });
    expect(screen.getByText("the cards")).toBeInTheDocument();
    expect(money).toHaveTextContent("1,240 dust");
    await go("My stall");
    expect(screen.getByText("the stall")).toBeInTheDocument();
    await go("Dust desk");
    expect(screen.getByText("the desk")).toBeInTheDocument();
    expect(money).toHaveTextContent("1,240 dust");
    await userEvent.click(screen.getByRole("button", { name: "Back to cards" }));
    expect(screen.getByText("the cards")).toBeInTheDocument();
  });

  it("goes straight to pricing a spare from the shelf", async () => {
    render(<Page />);
    await userEvent.click(screen.getByRole("button", { name: "List a spare" }));
    expect(screen.getByText("the stall, listing")).toBeInTheDocument();
  });

  it("has that one way there, beside the balance or under the empty shelf", async () => {
    const aside = () => within(screen.getByRole("complementary", { name: "Your balance" }));
    const ways = () => screen.getAllByRole("button", { name: "List a spare" });
    shelf.current = { data: { listings: [{}] }, isError: false };
    const { rerender } = render(<Page />);
    expect(ways()).toEqual([aside().getByRole("button")]);
    // A shelf that could not be read is not an empty one, whatever was on it before.
    shelf.current = { data: { listings: [] }, isError: true };
    rerender(<Page />);
    expect(ways()).toEqual([aside().getByRole("button")]);

    shelf.current = { data: { listings: [] }, isError: false };
    rerender(<Page />);
    expect(ways()).toHaveLength(1);
    expect(aside().queryByRole("button")).toBeNull();
    await userEvent.click(ways()[0]!);
    expect(screen.getByText("the stall, listing")).toBeInTheDocument();
    expect(aside().getByRole("button", { name: "Back to cards" })).toBeInTheDocument();
  });

  it("sends somebody who is short to the desk, where dust is made", async () => {
    render(<Page />);
    await userEvent.click(screen.getByRole("button", { name: "Earn dust" }));
    expect(screen.getByText("the desk, for what pays")).toBeInTheDocument();
  });

  describe("coming back from there", () => {
    const scrollTo = vi.fn();
    beforeEach(() => {
      vi.stubGlobal("scrollTo", scrollTo.mockClear());
      shelf.current = { data: { listings: [{}] }, isError: false };
    });
    afterEach(() => void vi.unstubAllGlobals());
    const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

    it("finds the shelf where it was left", async () => {
      render(<Page />);
      await press("Earn dust");
      expect(scrollTo).not.toHaveBeenCalled();
      await press("Back to cards");
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 1492);
    });

    it("waits for a shelf that could not be read again meanwhile", async () => {
      const { rerender } = render(<Page />);
      await press("Earn dust");
      shelf.current = { ...shelf.current, isError: true };
      await press("Back to cards");
      expect(scrollTo).not.toHaveBeenCalled();
      shelf.current = { ...shelf.current, isError: false };
      rerender(<Page />);
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 1492);
    });

    it("does not put anybody back who went on from the desk by themselves", async () => {
      render(<Page />);
      await press("Earn dust");
      await go("My stall");
      await go("Cards");
      // The desk is only the desk when it is turned to without a price in mind.
      await go("Dust desk");
      expect(screen.getByText("the desk")).toBeInTheDocument();
      await press("Back to cards");
      expect(scrollTo).not.toHaveBeenCalled();
    });
  });

  // The one part that outlives the switch, or a card on the shelf would be stranded there.
  it("leaves only the stall when dust is switched off", () => {
    dustOn.current = false;
    render(<Page />);
    expect(screen.getByText("the stall")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Market sections" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Your balance" })).toBeNull();
  });
});
