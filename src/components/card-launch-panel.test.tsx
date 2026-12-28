// The launch switch in Admin. What it says before anything is planned matters as much as the
// switch: it is the only place that shows a promise that cannot be kept.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { createQueryWrapper } from "@/test/query";
import type { CardLaunch } from "@/lib/card-launch";
import { CardLaunchPanel } from "./card-launch-panel";

const fns = vi.hoisted(() => ({
  getCardLaunch: vi.fn(),
  setCardLaunch: vi.fn(),
  launchCardsNow: vi.fn(),
  uploadLaunchCardBack: vi.fn(),
  deleteLaunchCardBack: vi.fn(),
  listSecretCards: vi.fn(),
}));
vi.mock("@/lib/card-launch.functions", () => fns);
vi.mock("@/lib/secret-cards.functions", () => ({ listSecretCards: fns.listSecretCards }));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@/lib/image-encode", () => ({
  encodeUploadImageVariants: async () => ({ thumb: "t", medium: "m", large: "l" }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const LAUNCH = "2999-01-01T05:01:00+00:00";
const PARTY = {
  day: "2999-01-01",
  cardCount: 5,
  promisedSet: "party",
  sets: ["party", "pets"],
  title: "Happy New Year",
};

const plan = (over: Partial<CardLaunch> = {}): CardLaunch => ({
  ready: true,
  goesLiveAt: LAUNCH,
  backUrl: null,
  packs: [],
  ...over,
});
const card = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  active: true,
  weight: 100,
  hasArt: true,
  hasDepth: true,
  hasIntro: false,
  collection: "pets",
  waiting: true,
  ...over,
});

function mount(launch: CardLaunch, cards: object[] = []) {
  fns.getCardLaunch.mockResolvedValue(launch);
  fns.listSecretCards.mockResolvedValue({
    cards,
    collections: [
      { id: "party", label: "Garden Party" },
      { id: "pets", label: "Pets" },
    ],
  });
  render(<CardLaunchPanel />, { wrapper: createQueryWrapper().wrapper });
}

beforeEach(() => {
  for (const fn of Object.values(fns)) fn.mockReset().mockResolvedValue({ ok: true });
});

describe("what is planned", () => {
  it("says when, and what is waiting", async () => {
    mount(plan(), [card("a"), card("b", { hasIntro: true }), card("c", { waiting: false })]);
    expect(await screen.findByText("January 1, 2999 at 12:01 AM, New York time")).toBeVisible();
    expect(await screen.findByText(/^2 cards are waiting: 2 with depth, 1 with an introduction\./)).toBeVisible(); // prettier-ignore
  });

  it("warns about a waiting card that has no art, which would stay out", async () => {
    mount(plan(), [card("a"), card("b", { hasArt: false })]);
    expect(await screen.findByText(/^1 waiting card without art/)).toBeVisible();
  });

  it("says that a new card is dealt at once when nothing is planned", async () => {
    mount(plan({ goesLiveAt: null }));
    expect(await screen.findByText(/go into packs as soon as they are added/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /into packs now/ })).toBeNull();
  });

  it("offers nothing to press before the script has been run", async () => {
    mount(plan({ ready: false, goesLiveAt: null }));
    expect(await screen.findByText(/has not been run in Lovable yet/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save time" })).toBeNull();
  });
});

describe("the launch itself, on a page that was left open", () => {
  afterEach(() => vi.useRealTimers());
  it("says by itself that the cards are out", async () => {
    const at = Date.parse("2999-01-01T05:01:00Z");
    vi.useFakeTimers({ now: at - 60_000, shouldAdvanceTime: true });
    mount(plan(), [card("a")]);
    expect(await screen.findByText(/^1 card is waiting/)).toBeVisible();
    fns.getCardLaunch.mockResolvedValue(plan({ goesLiveAt: null }));
    expect(fns.listSecretCards).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(62_000));
    await waitFor(() => expect(fns.listSecretCards).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/is waiting/)).toBeNull();
  });
});

describe("the special pack", () => {
  it("counts what it will be dealt from", async () => {
    mount(plan({ packs: [PARTY] }), [
      card("a", { collection: "party" }),
      card("b"),
      card("c"),
      // In no pack, so in neither count.
      card("d", { active: false }),
      card("e", { collection: "wags" }),
    ]);
    expect(await screen.findByText("January 1: 5 cards in every pack")).toBeVisible();
    expect(await screen.findByText(/At least one from Garden Party \(1 card there now\)\. The rest from 2 sets with 3 cards/)).toBeVisible(); // prettier-ignore
  });

  it("says so when its sets do not fill a pack", async () => {
    mount(plan({ packs: [PARTY] }), [card("a")]);
    expect(await screen.findByText(/That does not fill a pack, so other cards join in/)).toBeVisible(); // prettier-ignore
  });

  it("warns while the promised set is empty", async () => {
    mount(plan({ packs: [PARTY] }), [card("a")]);
    expect(await screen.findByText(/Garden Party is still empty/)).toBeVisible();
  });
});

describe("changing it", () => {
  it("saves the wall clock as typed, whatever this phone's zone is", async () => {
    mount(plan());
    const field = await screen.findByLabelText("Goes live, New York time");
    expect(field).toHaveValue("2999-01-01T00:01");
    fireEvent.change(field, { target: { value: "2999-01-01T00:05" } });
    await userEvent.click(screen.getByRole("button", { name: "Save time" }));
    await waitFor(() =>
      expect(fns.setCardLaunch).toHaveBeenCalledWith({
        data: { newYorkTime: "2999-01-01T00:05" },
      }),
    );
  });

  it("asks before it puts cards into packs early, and does nothing on a no", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    fns.launchCardsNow.mockResolvedValue({ ok: true, cards: 2 });
    mount(plan(), [card("a"), card("b")]);
    const button = await screen.findByRole("button", { name: "Put them into packs now" });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(ask).toHaveBeenCalledWith(expect.stringMatching(/^Put 2 cards into packs now\?/));
    expect(fns.launchCardsNow).not.toHaveBeenCalled();
    ask.mockReturnValue(true);
    await userEvent.click(button);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("2 cards went into packs"));
  });

  it("keeps a new card back waiting, and can take it away again", async () => {
    mount(plan({ backUrl: "https://signed/back" }));
    expect(await screen.findByAltText("The card back waiting for the launch")).toBeVisible();
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await userEvent.upload(input, new File(["x"], "back.png", { type: "image/png" }));
    await waitFor(() =>
      expect(fns.uploadLaunchCardBack).toHaveBeenCalledWith({
        data: { dataUrls: { thumb: "t", medium: "m", large: "l" } },
      }),
    );
    await userEvent.click(await screen.findByRole("button", { name: /remove/i }));
    await waitFor(() => expect(fns.deleteLaunchCardBack).toHaveBeenCalledOnce());
  });
});
