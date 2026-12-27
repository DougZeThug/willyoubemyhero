// The shop's chrome: the header line and the unclaimed state. The panels have their own tests.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { Route } from "./players.shop";

const member = vi.hoisted(() => ({ current: null as { participantId: string } | null }));
const dustOn = vi.hoisted(() => ({ current: true }));
const balance = vi.hoisted(() => ({ current: null as number | null }));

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
vi.mock("@/hooks/use-market", () => ({ useMarketListings: () => ({ data: undefined }) }));
vi.mock("@/hooks/use-trade-nudge", () => ({ useTradeNudge: vi.fn() }));
vi.mock("@/lib/member.functions", () => ({ getClaimRoster: "fn:roster" }));
vi.mock("@/components/dust-shop", () => ({ DustShopPanel: () => <p>the desk</p> }));
vi.mock("@/components/market-panel", () => ({
  MarketPanel: (props: { show: string; listing?: boolean; onEarn?: () => void }) => (
    <p>
      the {props.show}
      {props.listing && ", listing"}
      <button onClick={props.onEarn}>Earn dust</button>
    </p>
  ),
}));

const Page = Route.options.component as () => ReactNode;

beforeEach(() => {
  member.current = null;
  dustOn.current = true;
  balance.current = null;
});

describe("the unclaimed shop", () => {
  it("does not count a balance nobody can have", () => {
    render(<Page />);
    expect(screen.getByText(/needs a claimed player/i)).toBeTruthy();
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

  it("reaches the Claim link with a pseudo-element hit area, not inline padding", () => {
    // jsdom has no layout; the class string is what can be pinned. min-h-11 here
    // would inflate the paragraph's line gap, which is why it is a ::before.
    render(<Page />);
    const link = screen.getByRole("link", { name: "Claim yours" });
    expect(link.className).toMatch(/\brelative\b/);
    expect(link.className).toMatch(/before:absolute/);
    expect(link.className).toMatch(/before:-inset-y-3.5/);
    expect(link.className).not.toMatch(/min-h-11/);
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

  it("sends somebody who is short to the desk, where dust is made", async () => {
    render(<Page />);
    await userEvent.click(screen.getByRole("button", { name: "Earn dust" }));
    expect(screen.getByText("the desk")).toBeInTheDocument();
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
