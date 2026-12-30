// Where a printed code leads. Whoever holds the phone is put on the list without a tap, as the
// person they turn out to be, and is told what that is worth at this moment.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { ReactNode } from "react";
import { createQueryWrapper } from "@/test/query";
import { setAccountSyncState } from "@/lib/account-sync-state";
import { clearGuestToken, setGuestToken } from "@/lib/guest-token";
import { clearMemberToken, setMemberToken } from "@/lib/member-token";
import { leagueDay } from "@/lib/league-day";
import type { PackStep } from "@/lib/pack";
import { mySecretsKey, packStatusKey } from "@/lib/query-keys";
import { Route } from "./party";

const search = vi.hoisted(() => vi.fn(() => ({ pass: "TESTC0DE99" }) as { pass?: string }));
const navigate = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({ user: null as { id: string } | null, loading: false }));
const step = vi.hoisted(() => ({ now: { kind: "open" } as unknown }));
const fns = vi.hoisted(() => ({
  checkInToParty: vi.fn(),
  startGuestSession: vi.fn(),
  getMySecrets: vi.fn(),
}));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Link: ({
    to,
    search: at,
    children,
  }: {
    to: string;
    search?: Record<string, string>;
    children: ReactNode;
  }) =>
    // prettier-ignore
    <a href={at?.next ? `${to}?next=${at.next}` : to}>{children}</a>,
  createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, options: opts, useSearch: search, useNavigate: () => navigate }), // prettier-ignore
}));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@/lib/party.functions", () => ({ checkInToParty: fns.checkInToParty }));
vi.mock("@/lib/guest.functions", () => ({ startGuestSession: fns.startGuestSession }));
vi.mock("@/lib/secret-cards.functions", () => ({ getMySecrets: fns.getMySecrets }));
vi.mock("@/hooks/use-account", () => ({ useAuthUser: () => auth }));
vi.mock("@/hooks/use-pack-today", () => ({ usePackToday: () => ({ step: step.now as PackStep }) }));
vi.mock("@/hooks/use-active-event", () => ({ useActiveEvent: () => ({ data: { id: "event" } }) }));
vi.mock("@/hooks/use-photo-urls", () => ({ useEventCardBack: () => ({ data: null }) }));
vi.mock("@/components/bought-pull-reveal", () => ({
  BoughtPullReveal: (props: {
    card: { name: string };
    duplicate: boolean;
    mark: string;
    onDone: () => void;
  }) =>
    // prettier-ignore
    <div role="dialog" aria-label={props.mark}>
      {props.card.name} {props.duplicate ? "again" : "for the first time"}
      <button onClick={props.onDone}>Done</button>
    </div>,
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

const SOON = Date.now() + 60 * 60_000;
const guestToken = `g.guest-1.${SOON}.sig`;
const aliceToken = `m.p-alice.${SOON}.sig`;
const onTheList = () => screen.findByRole("heading", { name: "You're on the list" });

function mount({ wrapper, client } = createQueryWrapper()) {
  const Page = (Route as unknown as { component: () => ReactNode }).component;
  render(<Page />, { wrapper });
  return client;
}

beforeEach(() => {
  localStorage.clear();
  for (const fn of [navigate, ...Object.values(fns)]) fn.mockReset();
  vi.mocked(toast).mockClear();
  fns.checkInToParty.mockResolvedValue({ ok: true, lateCardIds: [], promise: null });
  fns.startGuestSession.mockResolvedValue({ ok: true, token: guestToken });
  search.mockReturnValue({ pass: "TESTC0DE99" });
  step.now = { kind: "open" };
  auth.user = null;
  auth.loading = false;
  setAccountSyncState({ status: "idle", userId: null, message: null });
});
afterEach(() => {
  act(() => {
    clearMemberToken();
    clearGuestToken();
  });
});

describe("scanning it", () => {
  it("puts a phone that has never been here on the list, and offers it a name", async () => {
    mount();
    expect(await onTheList()).toBeVisible();
    expect(fns.startGuestSession).toHaveBeenCalledTimes(1);
    expect(fns.checkInToParty).toHaveBeenCalledWith({ data: { pass: "TESTC0DE99" } });
    expect(screen.getByRole("link", { name: "Open today's pack" })).toHaveAttribute(
      "href",
      "/players/pack",
    );
    // The way back is the pack, where being on the list is worth something.
    expect(screen.getByRole("link", { name: /Collect as a friend/ })).toHaveAttribute(
      "href",
      "/auth?next=/players/pack",
    );
  });

  it("asks nothing more of somebody who has a name", async () => {
    setMemberToken(aliceToken, "Alice");
    mount();
    expect(await onTheList()).toBeVisible();
    expect(fns.startGuestSession).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: /Collect as a friend/ })).toBeNull();
  });

  it("asks about the pack again, which holds something else for them now", async () => {
    setMemberToken(aliceToken, "Alice");
    const client = mount();
    client.setQueryData(packStatusKey("m:p-alice"), { line: "Five of ours." });
    await onTheList();
    expect(client.getQueryState(packStatusKey("m:p-alice"))?.isInvalidated).toBe(true);
  });

  // A guest made here would be thrown away a second later, and the player not be on the list.
  it("waits until an account that is signed in has its player on this phone", async () => {
    auth.user = { id: "user-alice" };
    mount();
    expect(await screen.findByText("Putting you on the list…")).toBeVisible();
    act(() => setAccountSyncState({ status: "syncing", userId: "user-alice", message: null }));
    expect(fns.startGuestSession).not.toHaveBeenCalled();
    expect(fns.checkInToParty).not.toHaveBeenCalled();
    act(() => {
      setMemberToken(aliceToken, "Alice");
      setAccountSyncState({ status: "ready", userId: "user-alice", message: null });
    });
    expect(await onTheList()).toBeVisible();
    expect(fns.checkInToParty).toHaveBeenCalledTimes(1);
  });

  // Better on the list as a guest than not at all: the link brings their place along.
  it("does not keep out somebody whose account could not be linked", async () => {
    auth.user = { id: "user-alice" };
    setGuestToken(guestToken);
    mount();
    act(() => setAccountSyncState({ status: "error", userId: "user-alice", message: "no luck" }));
    expect(await onTheList()).toBeVisible();
    act(() => {
      setMemberToken(aliceToken, "Alice");
      setAccountSyncState({ status: "ready", userId: "user-alice", message: null });
    });
    await waitFor(() => expect(fns.checkInToParty).toHaveBeenCalledTimes(2));
  });

  it("offers no second try as a guest while the account is still on its way", async () => {
    setGuestToken(guestToken);
    fns.checkInToParty.mockRejectedValue(new Error("offline"));
    mount();
    expect(await screen.findByRole("button", { name: /Try again/ })).toBeVisible();
    act(() => setAccountSyncState({ status: "syncing", userId: "user-alice", message: null }));
    expect(screen.queryByRole("button", { name: /Try again/ })).toBeNull();
    expect(screen.getByText("Putting you on the list…")).toBeVisible();
  });

  it("checks them in once more under the name they take", async () => {
    setGuestToken(guestToken);
    mount();
    await onTheList();
    act(() => setMemberToken(aliceToken, "Alice"));
    await waitFor(() => expect(fns.checkInToParty).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: /Collect as a friend/ })).toBeNull(),
    );
  });
});

describe("what it says about the pack", () => {
  it.each([
    [{ kind: "early", opensAt: "2027-06-01T04:01:00Z" }, /opens at 12:01 AM\.$/, "To the pack"],
    [{ kind: "early", opensAt: null }, /Your draw is safe/, "To the pack"],
    [{ kind: "spent", elsewhere: false }, /The next one is yours at midnight\.$/, "To your vault"],
    [{ kind: "finish", left: 2 }, /any pack you open/, "Finish today's pack"],
    [{ kind: "checking" }, /any pack you open/, "To the pack"],
  ])("%o", async (now, line, go) => {
    step.now = now;
    mount();
    expect(await screen.findByText(line)).toBeVisible();
    expect(screen.getByRole("link", { name: go })).toBeVisible();
  });
});

describe("what it says of a day that promises some", () => {
  const today = leagueDay();
  const told = (day: string, now: unknown = { kind: "open" }) => {
    step.now = now;
    fns.checkInToParty.mockResolvedValue({ ok: true, lateCardIds: [], promise: { day, cards: 5, promised: 3 } }); // prettier-ignore
    mount();
  };
  const sure = (whose: string) => `${whose} holds five cards, and at least three of them are from the party. They can be in any pack after it, too.`; // prettier-ignore
  const dayAfter = (day: string) => new Date(Date.parse(day) + 864e5).toISOString().slice(0, 10);

  it("says it of the pack that is there to open", async () => {
    told(today);
    expect(await screen.findByText(sure("Today's pack"))).toBeVisible();
  });

  it("says when that one opens, as long as it is shut", async () => {
    told(today, { kind: "early", opensAt: "2027-06-01T04:01:00Z" });
    expect(await screen.findByText(`${sure("Today's pack")} Today's pack opens at 12:01 AM.`)).toBeVisible(); // prettier-ignore
  });

  it("says it of tomorrow's the night before, whatever became of today's", async () => {
    told(dayAfter(today), { kind: "spent", elsewhere: false });
    expect(await screen.findByText(sure("Tomorrow's pack"))).toBeVisible();
    expect(screen.queryByText(/any pack you open from now on/)).toBeNull();
  });

  it("no longer says it of a pack that has been opened, nor of a day gone by", async () => {
    told(today, { kind: "spent", elsewhere: false });
    expect(
      await screen.findByText(/any pack you open from now on.*yours at midnight/),
    ).toBeVisible();
    cleanup();
    told("2026-06-01");
    expect(await screen.findByText(/any pack you open from now on\.$/)).toBeVisible();
  });
});

describe("a pack opened before they got here", () => {
  beforeEach(() => {
    setMemberToken(aliceToken, "Alice");
    step.now = { kind: "spent", elsewhere: false };
    fns.checkInToParty.mockResolvedValue({ ok: true, lateCardIds: ["late"], promise: null });
  });

  it("is made good with a card that is turned over here", async () => {
    fns.getMySecrets.mockResolvedValue({
      cards: [
        { id: "old", name: "Old one", count: 1 },
        { id: "late", name: "Late one", count: 1 },
      ],
      pulled: 2,
    });
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "Turn it over" }));
    expect(await screen.findByRole("dialog", { name: "From the party" })).toHaveTextContent(
      "Late one for the first time",
    );
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("link", { name: "To your vault" })).toBeVisible();
  });

  it("is turned over one after the other when it was more than one", async () => {
    fns.checkInToParty.mockResolvedValue({
      ok: true,
      lateCardIds: ["b", "a", "gone"],
      promise: null,
    });
    fns.getMySecrets.mockResolvedValue({
      cards: [
        { id: "a", name: "First by name", count: 1 },
        { id: "b", name: "First drawn", count: 1 },
      ],
      pulled: 2,
    });
    mount();
    expect(await screen.findByText(/3 of the party's cards were missing/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Turn them over" }));
    const room = () => screen.queryByRole("dialog", { name: "From the party" });
    await waitFor(() => expect(room()).toHaveTextContent("First drawn"));
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(room()).toHaveTextContent("First by name");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(room()).toBeNull();
  });

  it("is in the vault for somebody who goes there without turning it over", async () => {
    const app = createQueryWrapper();
    app.client.setQueryData(mySecretsKey("m:p-alice"), { cards: [], pulled: 0 });
    mount(app);
    await onTheList();
    expect(app.client.getQueryState(mySecretsKey("m:p-alice"))?.isInvalidated).toBe(true);
  });

  it("can be asked for again when the phone lost its signal", async () => {
    fns.getMySecrets.mockRejectedValue(new Error("offline"));
    mount();
    const turn = await screen.findByRole("button", { name: "Turn it over" });
    await userEvent.click(turn);
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringMatching(/Try again/)));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(turn).toHaveAttribute("aria-disabled", "false"));
  });

  it("says so when they have let go of it in the meantime", async () => {
    fns.getMySecrets.mockResolvedValue({ cards: [], pulled: 0 });
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "Turn it over" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringMatching(/let go of/)));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("when it does not work", () => {
  it.each([
    ["unknown", "Not one of our codes"],
    ["over", "The list is closed"],
  ])("says why: %s", async (reason, title) => {
    fns.checkInToParty.mockResolvedValue({ ok: false, reason });
    mount();
    expect(await screen.findByRole("heading", { name: title })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "You're on the list" })).toBeNull();
  });

  it("does not claim they are on it, and tries again", async () => {
    fns.checkInToParty.mockRejectedValueOnce(new Error("offline"));
    mount();
    expect(await screen.findByText(/You are not on the list yet/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /Try again/ }));
    expect(await onTheList()).toBeVisible();
  });

  it("tries again for a phone that could not even be made a guest", async () => {
    fns.startGuestSession.mockRejectedValueOnce(new Error("offline"));
    mount();
    await userEvent.click(await screen.findByRole("button", { name: /Try again/ }));
    expect(await onTheList()).toBeVisible();
  });
});

describe("typing the code", () => {
  const field = () => screen.getByRole("textbox", { name: "Party code" });

  it("is asked of somebody who came without one, and makes nobody of them", async () => {
    search.mockReturnValue({});
    mount();
    expect(await screen.findByRole("heading", { name: "Got the code?" })).toBeVisible();
    // What it is for, how, and nothing about whose party it was or what is planned for its guests.
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Got the code\?Check in to unlock party cards in your packs\. ?Type it in here, or point your camera at the printed one\.$/,
    );
    expect(screen.getByRole("button", { name: "Put me on the list" })).toBeDisabled();
    expect(fns.startGuestSession).not.toHaveBeenCalled();
    expect(fns.checkInToParty).not.toHaveBeenCalled();
  });

  it("goes on as if it had been scanned, however it was typed", async () => {
    search.mockReturnValue({});
    mount();
    await userEvent.type(field(), " testc-0de 99{Enter}");
    expect(navigate).toHaveBeenCalledWith({ search: { pass: "TESTC0DE99" } });
  });

  it("leaves a wrong one there to be put right", async () => {
    fns.checkInToParty.mockResolvedValue({ ok: false, reason: "unknown" });
    mount();
    await screen.findByRole("heading", { name: "Not one of our codes" });
    expect(screen.queryByText(/unlock party cards/)).toBeNull();
    expect(field()).toHaveValue("TESTC0DE99");
    await userEvent.type(field(), "{Backspace}8{Enter}");
    expect(navigate).toHaveBeenCalledWith({ search: { pass: "TESTC0DE98" } });
  });
});
