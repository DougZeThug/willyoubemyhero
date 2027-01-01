// The profile screen, home to what used to be four places. Pinned: who the phone is, whether dust
// shows, and the three device settings with no other home.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import YouPage from "./you";
import { EVENT_ID, makeBundle, makeParticipant, resetFixtureIds } from "@/test/fixtures";
import { STREAK_MILESTONES } from "@/lib/streaks";
import { isHapticsOff, setCardSfxMuted, setHapticsOff } from "@/lib/card-sfx";
import { isTiltWanted, setTiltWanted } from "@/lib/gyro";
import { setAccountSyncState } from "@/lib/account-sync-state";
import { WAS_MEMBER_KEY } from "@/lib/member-token";
import { showcaseOwner } from "@/lib/showcase";
import { STORAGE_KEYS } from "@/lib/storage-keys";

const useMemberSession = vi.fn();
const useStreakStatus = vi.fn();
const useSecretActor = vi.fn();
const useQuery = vi.fn();
const requestGyroAccess = vi.fn();
const navigate = vi.fn();
const useMySecrets = vi.fn();
const useMyCollection = vi.fn();
const useEventBundle = vi.fn();

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    Link: (props: { to: string; children: ReactNode }) => <a href={props.to}>{props.children}</a>,
    useNavigate: () => navigate,
  };
});

const pulls = vi.hoisted(() => ({
  summary: null as import("@/lib/pull-activity").PullSummary | null,
  show: vi.fn(),
  settingsFromHere: vi.fn(),
}));
vi.mock("@/hooks/use-pull-activity", () => ({
  usePullActivity: () => ({
    summary: pulls.summary,
    newPull: Boolean(pulls.summary?.eligible && pulls.summary.indicator && pulls.summary.unread),
  }),
}));
vi.mock("@/hooks/use-pull-layers", () => ({ usePullLayers: () => pulls }));
vi.mock("@/hooks/use-quiet-stage", () => import("@/test/quiet-stage"));
vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});

vi.mock("@tanstack/react-query", () => ({
  useQuery: (...args: unknown[]) => useQuery(...args),
  useQueryClient: () => ({
    cancelQueries: vi.fn(() => Promise.resolve()),
    clear: vi.fn(),
    getQueryData: vi.fn(),
  }),
}));

/** Five on the roster, the last of them the player this phone is signed in as. */
const ROSTER = Array.from({ length: 5 }, (_, i) =>
  makeParticipant(i === 4 ? { participant_id: "p-me" } : {}),
);

vi.mock("@/hooks/use-event-bundle", () => ({ useEventBundle: () => useEventBundle() }));

/** What the hook hands back once the bundle has settled. */
const settledBundle = (over: Record<string, unknown> = {}) => ({
  event: { id: EVENT_ID, name: "Draft Combine", year: 2026, active: true, dust_enabled: false },
  bundle: makeBundle({ participants: ROSTER }),
  error: null,
  loading: false,
  failedTables: [] as string[],
  realtimeDegraded: false,
  refetch: vi.fn(() => Promise.resolve()),
  ...over,
});

vi.mock("@/hooks/use-back-step", () => import("@/test/back-step"));
vi.mock("@/hooks/use-trades", () => ({ useTradeSpares: () => ({ data: undefined }) }));
vi.mock("@/hooks/use-daily-secret", () => ({
  useSecretActor: () => useSecretActor(),
  useMySecrets: () => useMySecrets(),
}));
vi.mock("@/hooks/use-secret-collections", () => ({
  useSecretCollections: () => undefined,
  useSetName: () => () => null,
  useCardLabels: () => (card: { name: string }) => card.name,
}));
const trophies = vi.hoisted(() => ({ current: [] as unknown[] }));
vi.mock("@/hooks/use-collection-trophies", () => ({
  useCollectionTrophies: () => ({ data: { trophies: trophies.current } }),
}));
// Only the hook is stubbed; streakHistoryKey stays real so this key matches the one the claim
// invalidates.
vi.mock("@/hooks/use-streak", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-streak")>()),
  useStreakStatus: () => useStreakStatus(),
}));
const dust = vi.hoisted(() => ({ balance: 140 }));
vi.mock("@/hooks/use-dust", () => ({ useDustBalance: () => ({ data: dust }) }));
vi.mock("@/hooks/use-my-collection", () => ({ useMyCollection: () => useMyCollection() }));
vi.mock("@/hooks/use-account", () => ({
  useAuthUser: () => ({ user: null, loading: false }),
  signOutAccount: vi.fn(),
}));

// Partial: the page reads the hook and the WAS_MEMBER_KEY constant from here.
vi.mock("@/lib/member-token", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useMemberSession: () => useMemberSession() };
});

// Partial for the same reason: the tilt row calls the permission request, but
// the store beside it is the real one — that is half of what is being asserted.
vi.mock("@/lib/gyro", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, requestGyroAccess: () => requestGyroAccess() };
});

vi.mock("lucide-react", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const stubs: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(actual)) {
    stubs[name] =
      typeof value === "function"
        ? (props: Record<string, unknown>) => <svg data-lucide-stub={name} {...props} />
        : value;
  }
  return stubs;
});

const streak = {
  kind: "member" as const,
  current: 4,
  startedOn: "2026-08-21",
  lastOpenedOn: "2026-08-24",
  openedToday: true,
  today: "2026-08-24",
  canClaim: true,
  milestones: STREAK_MILESTONES.map((rung) => ({
    days: rung.days,
    label: rung.label,
    blurb: rung.blurb,
    tierFloor: rung.tierFloor,
    earned: rung.days <= 4,
    claimed: false,
  })),
};

/** What the hook hands back once it trusts its own answer. */
const COLLECTION = {
  // One spare among three, whatever the copies come to.
  collection: Object.fromEntries(
    [1, 3, 1].map((count, i) => [ROSTER[i].id, { count, pulledAt: 1, tier: "base" }]),
  ),
  collectedCount: 3,
  packsOpened: 7,
  dupes: 2,
  firstPackOn: null,
  ready: true,
  countKnown: true,
  recount: vi.fn(),
  statsKnown: true,
  isMember: true,
  markCollected: vi.fn(),
};

/** Two secrets, one of them twice. */
const secret = (id: string, name: string, count: number) => ({
  id,
  name,
  flavour: null,
  foil: "rosette",
  borderFx: "spin",
  collection: "pets",
  artUrl: null,
  backUrl: null,
  tier: "rare",
  firstPulledOn: "2026-08-20",
  count,
  ownerCount: 1,
});
const SECRETS = [secret("sec-gary", "Gary The Grill", 2), secret("sec-gazebo", "The Gazebo", 1)];

beforeEach(() => {
  pulls.summary = null;
  resetFixtureIds();
  useMySecrets.mockReturnValue({ data: { cards: SECRETS, pulled: 2 } });
  // The breadcrumb outlives its token by design, so it also outlives a test.
  localStorage.removeItem(WAS_MEMBER_KEY);
  localStorage.removeItem(STORAGE_KEYS.showcase);
  setAccountSyncState({ status: "idle", userId: null, message: null });
  useMyCollection.mockReturnValue(COLLECTION);
  useEventBundle.mockReturnValue(settledBundle());
  useMemberSession.mockReturnValue({ participantId: "p-me", name: "Bob Blitz", expiresAt: 0, token: "t" }); // prettier-ignore
  useStreakStatus.mockReturnValue({ data: streak, isPending: false });
  useSecretActor.mockReturnValue("m:me");
  useQuery.mockReturnValue({ data: [], isPending: false });
  requestGyroAccess.mockResolvedValue("granted");
  setCardSfxMuted(false);
  setHapticsOff(false);
  setTiltWanted(false);
});

// The streak drawer: vaul claims the pointer on press and jsdom has no pointer capture.
beforeAll(() => {
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
});
afterAll(() => {
  delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
});

/** A phone with nobody claimed on it, signed in on before when `breadcrumb` says so. */
function signedOut(breadcrumb: boolean) {
  useMemberSession.mockReturnValue(null);
  if (breadcrumb) localStorage.setItem(WAS_MEMBER_KEY, "1");
}

const MEMBER =
  "Your player code is claimed on this phone. Your cards are filed under your name, so they follow you to another one.";
const FRIEND =
  "Your cards are filed under your name, so they follow you to another phone. A code opens the collection of the player it was given to.";
const RETURNING =
  "This phone has been signed in before. Your cards are on your name, not on the handset — put the code back in to see them.";
const NOBODY_CAN_SAY = "Your cards are filed under your name, so they follow you to another phone.";
const FRESH = "For the people on the roster. The commissioner gives the codes out.";

/** One number on the pass, by the word under it. */
const fact = (label: string) =>
  within(screen.getByRole("region", { name: "Collector pass" })).getByText(label).nextElementSibling
    ?.textContent;
const openStreak = () => userEvent.click(screen.getByRole("button", { name: /daily streak/i }));

describe("/you", () => {
  it("says when the first pack was, under the pass", () => {
    useMyCollection.mockReturnValue({ ...COLLECTION, firstPackOn: "2026-07-28" });
    render(<YouPage />);
    expect(screen.getByText("7 packs opened · your first on 28 Jul")).toBeInTheDocument();
  });

  it("shows a member phone everything that is theirs, and nothing that is not", () => {
    render(<YouPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Bob Blitz" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /switch player/i })).toHaveAttribute("href", "/claim");
    expect(screen.getByText(MEMBER)).toBeInTheDocument();
    // Three players and two secrets, every card held weighing the same.
    expect(fact("Prints")).toBe("5");
    // Cards you could trade, the same ones "Spares only" lays out, and not three copies.
    expect(fact("Spares")).toBe("2");
    expect(fact("Day streak")).toBe("4");
    // With no day on record nothing is made up for it.
    expect(screen.getByText("7 packs opened")).toBeInTheDocument();
    // The one rule this whole feature keeps. "across N sets" is a fact about
    // your collection; "of N" would be a fact about the catalogue.
    expect(screen.queryByText(/of \d+ secrets/i)).not.toBeInTheDocument();
    // No dust section while the commissioner has dust switched off.
    expect(screen.queryByText(/burn spares into dust/i)).not.toBeInTheDocument();
    for (const rung of STREAK_MILESTONES) expect(screen.getByText(rung.label)).toBeInTheDocument();
    // The admin door, where the League hub keeps it.
    expect(screen.getByRole("link", { name: /admin/i })).toHaveAttribute("href", "/admin");
  });

  it("does not tell a friend who only saved a name about a player code of theirs", () => {
    // Signed in the same way, and nobody on the roster.
    useMemberSession.mockReturnValue({ participantId: "p-friend", name: "Fay", expiresAt: 0, token: "t" }); // prettier-ignore
    render(<YouPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Fay" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /use a player code/i })).toHaveAttribute(
      "href",
      "/claim",
    );
    expect(screen.getByText(FRIEND)).toBeInTheDocument();
    expect(screen.queryByText(MEMBER)).toBeNull();
    expect(screen.queryByRole("link", { name: /switch player/i })).toBeNull();
  });

  it.each([
    ["is still on its way", { bundle: undefined, loading: true }],
    [
      "would not come",
      {
        bundle: makeBundle({ participants: [], failed: ["event_participants"] }),
        failedTables: ["event_participants"],
      },
    ],
  ])("says neither that a name has a code nor that it has none while the roster %s", (_, over) => {
    useEventBundle.mockReturnValue(settledBundle(over));
    render(<YouPage />);
    expect(screen.getByRole("link", { name: /^player code/i })).toHaveAttribute("href", "/claim");
    expect(screen.getByText(NOBODY_CAN_SAY)).toBeInTheDocument();
    for (const guess of [MEMBER, FRIEND]) expect(screen.queryByText(guess)).toBeNull();
  });

  it("has the owner's own line over the display, and over a card picked up from it", async () => {
    const owner = showcaseOwner("m:me", EVENT_ID);
    const pins = { [owner]: ["s:sec-gary", "s:sec-gazebo"] };
    const lines = { [owner]: "My emergency contacts" };
    localStorage.setItem(STORAGE_KEYS.showcase, JSON.stringify({ v: 1, pins, lines }));
    render(<YouPage />);
    const display = within(screen.getByRole("region", { name: "On display" }));
    expect(display.getByRole("heading")).toHaveTextContent("My emergency contacts");
    await userEvent.click(display.getByRole("button", { name: "Look at The Gazebo" }));
    const stage = screen.getByTestId("quiet-stage");
    expect(stage).toHaveAccessibleName("The Gazebo");
    expect(stage).toHaveTextContent("My emergency contacts");
  });

  it("still lets the display be changed when none of the cards on it could be read", async () => {
    localStorage.setItem(
      STORAGE_KEYS.showcase,
      JSON.stringify({ v: 1, pins: { [showcaseOwner("m:me", EVENT_ID)]: ["s:sec-gary", "s:sec-gazebo"] } }), // prettier-ignore
    );
    const refetch = vi.fn();
    useMySecrets.mockReturnValue({ data: undefined, isLoading: false, isError: true, refetch });
    render(<YouPage />);
    const display = within(screen.getByRole("region", { name: "On display" }));
    expect(display.getByRole("heading", { name: "Couldn't get your cards out" })).toBeVisible();
    await userEvent.click(display.getByRole("button", { name: "Edit showcase" }));
    const sheet = within(screen.getByRole("dialog", { name: "Edit showcase" }));
    expect(sheet.getAllByRole("button", { name: /could not be read/ })).toHaveLength(2);
    await userEvent.click(sheet.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
    // And whatever was changed is answered for there, with the way back.
    await userEvent.click(sheet.getByRole("button", { name: "Add a title" }));
    await userEvent.type(sheet.getByRole("textbox"), "The lawyers");
    await userEvent.click(sheet.getByRole("button", { name: /^Save display/ }));
    // The page is out of reach for the moment the sheet takes to go.
    expect(display.getByRole("status", { hidden: true })).toHaveTextContent("Showcase saved");
    expect(display.getByRole("button", { name: "Undo", hidden: true })).toBeInTheDocument();
  });

  it("says in the open sheet that the roster broke, rather than that it is on its way", async () => {
    const { rerender } = render(<YouPage />);
    await userEvent.click(screen.getByRole("button", { name: "Edit showcase" }));
    const refetch = vi.fn(() => Promise.resolve());
    const broken = {
      bundle: makeBundle({ participants: [], failed: ["event_participants"] }),
      failedTables: ["event_participants"],
      refetch,
    };
    useEventBundle.mockReturnValue(settledBundle({ ...broken, loading: true }));
    rerender(<YouPage />);
    const sheet = within(screen.getByRole("dialog", { name: "Edit showcase" }));
    expect(sheet.queryByRole("button", { name: "Try again" })).toBeNull();
    useEventBundle.mockReturnValue(settledBundle(broken));
    rerender(<YouPage />);
    expect(sheet.queryByText("Loading…")).toBeNull();
    await userEvent.click(sheet.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("cannot say how many spares there are while the secrets are still coming", () => {
    useMySecrets.mockReturnValue({ data: undefined, isLoading: true });
    render(<YouPage />);
    expect(fact("Spares")).toBe("–");
  });

  it("puts a displayed card on the quiet stage, over a pass nobody can reach", async () => {
    render(<YouPage />);
    await userEvent.click(screen.getByRole("button", { name: "Look at Gary The Grill" }));
    const stage = screen.getByTestId("quiet-stage");
    expect(stage).toHaveAccessibleName("Gary The Grill");
    expect(screen.getByText("Bob Blitz").closest("[inert]")).not.toBeNull();
    // The details lie over it, and the way back is the stage at the card that is up by then.
    await userEvent.click(within(stage).getByRole("button", { name: "Details" }));
    const viewer = screen.getByTestId("card-viewer");
    expect(viewer).toHaveAccessibleName("Gary The Grill");
    await userEvent.click(within(viewer).getByRole("button", { name: /^Back/ }));
    expect(screen.getByTestId("quiet-stage")).toHaveAccessibleName("Gary The Grill");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("offers a phone with nobody on it both ways to a name", () => {
    signedOut(false);
    useMyCollection.mockReturnValue({ ...COLLECTION, collection: {}, collectedCount: 0 });
    useMySecrets.mockReturnValue({ data: { cards: [], pulled: 0 } });
    render(<YouPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Guest" })).toBeInTheDocument();
    expect(screen.getByText(FRESH)).toBeInTheDocument();
    // Beside the friend's way in, and the same size, before any list of names.
    const doors = within(screen.getByRole("region", { name: "Save your collection" }));
    expect(doors.getByRole("link", { name: /collect as a friend/i })).toHaveAttribute(
      "href",
      "/auth",
    );
    expect(doors.getByRole("link", { name: /i have a player code/i })).toHaveAttribute(
      "href",
      "/claim",
    );
    // With nothing to put on it, nobody is asked to arrange a display.
    expect(screen.queryByRole("region", { name: "On display" })).toBeNull();
  });

  // Who this phone is, in one sentence. The order is the point: a member who also
  // has the breadcrumb is a member, not a returning visitor.
  it.each([
    ["a signed-out phone that has been signed in before", () => signedOut(true), RETURNING, MEMBER],
    [
      "a member, even with the breadcrumb",
      () => localStorage.setItem(WAS_MEMBER_KEY, "1"),
      MEMBER,
      RETURNING,
    ],
  ] satisfies [string, () => void, string, string][])(
    "tells %s who they are",
    (_, setup, says, not) => {
      // prettier-ignore
      setup();
      render(<YouPage />);
      expect(screen.getByText(says)).toBeInTheDocument();
      expect(screen.queryByText(not)).toBeNull();
    },
  );

  it.each([
    // `ready` is the collection's flag and the roster is a second request, so the
    // line used to say "Roster 3 / 0" over a bundle that simply had not answered.
    [
      "the bundle is still loading",
      false,
      () => useEventBundle.mockReturnValue(settledBundle({ bundle: undefined, loading: true })),
    ],
    [
      "the roster table failed to read",
      false,
      () =>
        useEventBundle.mockReturnValue(
          settledBundle({
            bundle: makeBundle({ participants: [], failed: ["event_participants"] }),
            failedTables: ["event_participants"],
          }),
        ),
    ],
    // The vault's gate: the local store belongs to the handset, so mid-link it shows the last
    // person's count.
    [
      "the account is still being linked",
      true,
      () => setAccountSyncState({ status: "syncing", userId: "auth-2", message: null }),
    ],
    // Between one sign-out and the next claim there is no stats query and nothing clears the local
    // store.
    [
      "a signed-out phone has been signed in",
      true,
      () => {
        signedOut(true);
        useMyCollection.mockReturnValue({ ...COLLECTION, isMember: false });
      },
    ],
    [
      "the collection itself is unsettled",
      false,
      () => useMyCollection.mockReturnValue({ ...COLLECTION, ready: false }),
    ],
  ] satisfies [string, boolean, () => void][])(
    "states no collection number while %s",
    (what, packsToo, setup) => {
      // prettier-ignore
      setup();
      render(<YouPage />);
      // Nobody is counting for a phone somebody signed out of; the way back in is under the pass.
      // And a read that broke says so instead, with a way to ask again: see below.
      if (/^a signed-out|failed/.test(what))
        expect(screen.queryByText("Counting your cards…")).not.toBeInTheDocument();
      else expect(screen.getByText("Counting your cards…")).toBeInTheDocument();
      // A dash, because a zero is a number and nobody has counted.
      expect(fact("Prints")).toBe("–");
      if (packsToo) expect(screen.queryByText(/packs opened/i)).not.toBeInTheDocument();
    },
  );

  it.each([
    [
      "the moment the account link lands",
      () => setAccountSyncState({ status: "ready", userId: "auth-2", message: null }),
    ],
    // No breadcrumb, so there is no earlier person for the store to belong to.
    // A guest's cards are a guest's cards.
    [
      "a guest's own cards on a phone nobody has claimed on",
      () => {
        signedOut(false);
        useMyCollection.mockReturnValue({ ...COLLECTION, isMember: false });
      },
    ],
  ] satisfies [string, () => void][])("counts %s", (_, setup) => {
    // prettier-ignore
    setup();
    render(<YouPage />);
    expect(fact("Prints")).toBe("5");
  });

  it("does not claim no packs were opened when the stats never answered", () => {
    // `ready` settles on a failed read where 0 is unknown, so it must not say "No packs opened
    // yet."
    useMyCollection.mockReturnValue({ ...COLLECTION, packsOpened: 0, dupes: 0, statsKnown: false });
    const { rerender } = render(<YouPage />);
    expect(fact("Prints")).toBe("5");
    // Counted off the cards that are there, as the binder does, so the stats have no say in it.
    expect(fact("Spares")).toBe("2");
    expect(screen.queryByText(/no packs opened yet/i)).not.toBeInTheDocument();

    // Once the stats have answered with none, it says so.
    useMyCollection.mockReturnValue({ ...COLLECTION, packsOpened: 0, dupes: 0, statsKnown: true });
    rerender(<YouPage />);
    expect(screen.getByText(/no packs opened yet/i)).toBeInTheDocument();
  });

  it("never makes a nought of special prints that have not come through", async () => {
    // Three special prints and no roster ones: everything this person owns is in one answer.
    useMyCollection.mockReturnValue({ ...COLLECTION, collection: {}, collectedCount: 0, dupes: 0 });
    const refetch = vi.fn();
    useMySecrets.mockReturnValue({ data: undefined, isError: false, refetch });
    const { rerender } = render(<YouPage />);
    expect(fact("Prints")).toBe("–");
    expect(fact("Spares")).toBe("–");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();

    useMySecrets.mockReturnValue({ data: undefined, isError: true, refetch });
    rerender(<YouPage />);
    expect(fact("Prints")).toBe("–");
    expect(screen.getByText("Couldn't count your cards just now.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();

    useMySecrets.mockReturnValue({ data: { cards: SECRETS, pulled: 2 }, isError: false, refetch });
    rerender(<YouPage />);
    expect(fact("Prints")).toBe("2");
  });

  it.each([
    [
      "the league itself could not be read",
      { event: undefined, bundle: undefined, error: new Error("offline") },
    ],
    [
      "the league came without its roster",
      {
        bundle: makeBundle({ participants: [], failed: ["event_participants"] }),
        failedTables: ["event_participants"],
      },
    ],
  ])("does not go on counting when %s", async (_, broken) => {
    const refetch = vi.fn(() => Promise.resolve());
    useEventBundle.mockReturnValue(settledBundle({ ...broken, refetch }));
    const { rerender } = render(
      <main tabIndex={-1}>
        <YouPage />
      </main>,
    );
    expect(fact("Prints")).toBe("–");
    expect(screen.queryByText("Counting your cards…")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();

    // The button goes away with its reason, and does not take the keyboard's place with it.
    useEventBundle.mockReturnValue(settledBundle());
    rerender(
      <main tabIndex={-1}>
        <YouPage />
      </main>,
    );
    expect(fact("Prints")).not.toBe("–");
    expect(screen.getByRole("main")).toHaveFocus();
  });

  it("keeps the last count when a later read of the special prints breaks", () => {
    useMySecrets.mockReturnValue({
      data: { cards: SECRETS, pulled: 2 },
      isError: true,
      refetch: vi.fn(),
    });
    render(<YouPage />);
    expect(fact("Prints")).toBe("5");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("tells somebody with nothing that they have nothing", () => {
    useMyCollection.mockReturnValue({ ...COLLECTION, collection: {}, collectedCount: 0, dupes: 0 });
    useMySecrets.mockReturnValue({ data: { cards: [], pulled: 0 } });
    render(<YouPage />);
    expect(fact("Prints")).toBe("0");
    expect(fact("Spares")).toBe("0");
  });

  it("counts a guest's spares off the cards on the phone, with no stats to go by", () => {
    signedOut(false);
    useMyCollection.mockReturnValue({ ...COLLECTION, isMember: false, statsKnown: false });
    render(<YouPage />);
    expect(fact("Spares")).toBe("2");
  });

  it("asks again for a roster count that never came", async () => {
    const recount = vi.fn();
    useMyCollection.mockReturnValue({ ...COLLECTION, countKnown: false, recount });
    render(<YouPage />);
    expect(fact("Prints")).toBe("–");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(recount).toHaveBeenCalledOnce();
  });

  it("points the dust chip at the shop once the switch is on", () => {
    useEventBundle.mockReturnValue(
      settledBundle({
        event: { id: EVENT_ID, name: "Draft Combine", active: true, dust_enabled: true },
      }),
    );
    render(<YouPage />);
    expect(screen.getByRole("link", { name: /140 dust/i })).toHaveAttribute(
      "href",
      "/players/shop",
    );
  });

  describe("the Clubhouse", () => {
    const clubhouse = () => screen.getByRole("region", { name: "Clubhouse" });
    const season = (over: Record<string, unknown>) =>
      useEventBundle.mockReturnValue(
        settledBundle({ event: { id: EVENT_ID, name: "Draft Combine", active: true, ...over } }),
      );
    afterEach(() => {
      dust.balance = 140;
    });

    it("is not there at all for somebody with no row in it", () => {
      signedOut(false);
      season({ dust_enabled: false, nav_hidden: ["board", "league"] });
      render(<YouPage />);
      expect(screen.queryByRole("region", { name: "Clubhouse" })).toBeNull();
      expect(screen.queryByRole("heading", { name: "Clubhouse" })).toBeNull();
      expect(screen.getByRole("region", { name: "Personal" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /^Party code/ })).toHaveAttribute("href", "/party");
    });

    it("is there for an account with no dust, who has still to find out what earns it", () => {
      dust.balance = 0;
      season({ dust_enabled: true, nav_hidden: ["board", "league"] });
      render(<YouPage />);
      const rows = within(clubhouse()).getAllByRole("link");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toHaveTextContent(/^0 dust/);
    });

    it("has the season's rows while there is a season", () => {
      season({ dust_enabled: true, nav_hidden: [] });
      render(<YouPage />);
      expect(
        within(clubhouse())
          .getAllByRole("link")
          .map((row) => row.getAttribute("href")),
      ).toEqual(["/players/shop", "/leaderboard", "/league", "/awards"]);
    });
  });

  it("waits for the streak status instead of reporting an empty streak", () => {
    useStreakStatus.mockReturnValue({ data: undefined, isPending: true, isError: false });
    render(<YouPage />);
    expect(screen.getByText("Reading your streak…")).toBeInTheDocument();
    expect(screen.queryByText(/open a pack to start a streak/i)).not.toBeInTheDocument();
  });

  it("reports a failed streak read and lets the player retry", async () => {
    const refetch = vi.fn();
    useStreakStatus.mockReturnValue({ data: undefined, isPending: false, isError: true, refetch });
    render(<YouPage />);
    expect(screen.getByText("Could not read it")).toBeInTheDocument();
    expect(fact("Day streak")).toBe("–");
    await openStreak();
    expect(await screen.findByText("Could not read your streak.")).toBeInTheDocument();
    expect(screen.queryByText(/open a pack to start a streak/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("shows the empty state for a settled zero or when there is no actor", async () => {
    useStreakStatus.mockReturnValue({ data: { ...streak, current: 0 }, isPending: false });
    const { rerender } = render(<YouPage />);
    expect(screen.getByText("Start a streak")).toBeInTheDocument();
    await openStreak();
    expect(await screen.findByText(/open a pack to start a streak/i)).toBeInTheDocument();
    useSecretActor.mockReturnValue(null);
    useStreakStatus.mockReturnValue({ data: undefined, isPending: true });
    rerender(<YouPage />);
    expect(screen.getByText(/open a pack to start a streak/i)).toBeInTheDocument();
    expect(screen.queryByText("Reading your streak…")).not.toBeInTheDocument();
  });

  it("has every streak reward on one ribbon, in words and in order", async () => {
    render(<YouPage />);
    const shelf = within(screen.getByRole("region", { name: "Milestones" }));
    expect(shelf.getByText("1 earned")).toBeInTheDocument();
    expect(shelf.queryByRole("heading", { name: "Complete sets" })).toBeNull();
    expect(shelf.getAllByRole("listitem").map((li) => li.lastChild?.textContent)).toEqual([
      "Three Days Waiting",
      "One Week 3 more days",
      "Two Weeks 10 more days",
      "Thirty Days 26 more days",
      "Sixty Days 56 more days",
    ]);
    await userEvent.click(shelf.getByRole("button", { name: "What each one pays" }));
    expect(await screen.findByRole("dialog", { name: "Daily streak" })).toBeVisible();
  });

  it("gives every finished set an emblem, the size it was finished with and the day", () => {
    const set = { participantId: "p-me", size: 9, completedOn: "2026-12-04", via: "pull" };
    trophies.current = [
      { ...set, collection: "pets", label: "Pets" },
      { ...set, collection: "porch", label: "Porch Lights", via: "backfill" },
    ];
    render(<YouPage />);
    const shelf = within(screen.getByRole("region", { name: "Milestones" }));
    expect(shelf.getByText("3 earned")).toBeInTheDocument();
    const [sets] = shelf.getAllByRole("list");
    expect(sets.querySelectorAll(".nf-medal > .nf-emblem")).toHaveLength(2);
    // The size it had that day, whatever has joined the set since. One without a day says no day.
    const [pets, porch] = within(sets).getAllByRole("listitem");
    expect(pets).toHaveTextContent(/Pets Completed with 9 · 4 Dec$/);
    expect(porch).toHaveTextContent(/Porch Lights Completed with 9$/);
    trophies.current = [];
  });

  it("keeps a medal a broken streak once paid for", () => {
    const [first] = STREAK_MILESTONES;
    useStreakStatus.mockReturnValue({
      data: {
        ...streak,
        current: 0,
        milestones: streak.milestones.map((m) => ({ ...m, earned: false })),
      },
      isPending: false,
    });
    useQuery.mockReturnValue({ data: [{ milestone: first.days }], isPending: false });
    render(<YouPage />);
    const shelf = screen.getByRole("region", { name: "Milestones" });
    expect(within(shelf).getByText("1 earned")).toBeInTheDocument();
    // Gold, but the gold ribbon does not reach it: this run has yet to start.
    const [three, week] = within(shelf).getAllByRole("listitem");
    expect(three).toHaveTextContent("Three Days Earned");
    expect(week.lastChild).toHaveTextContent(/^One Week$/);
    expect(three.parentElement?.style.getPropertyValue("--at")).toBe("0");
  });

  it("mutes the sound, and gives haptics the switch they have never had anywhere", async () => {
    render(<YouPage />);
    const sound = screen.getByRole("button", { name: /sound/i });
    expect(sound).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(sound);
    expect(sound).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(screen.getByRole("button", { name: /haptics/i }));
    expect(isHapticsOff()).toBe(true);
  });

  it.each([
    // iOS only grants orientation from a gesture, and this is the only gesture
    // there is going to be.
    ["remembers a yes", "granted", true],
    ["does not remember a tilt the device refused", "denied", false],
  ] as const)("asks for motion access from the tap, and %s", async (_, answer, wanted) => {
    requestGyroAccess.mockResolvedValue(answer);
    render(<YouPage />);
    await userEvent.click(screen.getByRole("button", { name: /tilt/i }));
    expect(requestGyroAccess).toHaveBeenCalled();
    expect(isTiltWanted()).toBe(wanted);
  });
});

describe("Who pulled you on the pass page", () => {
  it("puts the camera after the packs and before Daily streak without changing the three pass facts", async () => {
    pulls.summary = {
      eligible: true,
      indicator: true,
      unread: true,
      showName: false,
      today: "2027-01-02",
      week: 1,
      latest: { name: "Alex", day: "2027-01-02", count: 1 },
    };
    render(<YouPage />);
    const camera = screen.getByRole("button", {
      name: /Who pulled you.*Alex pulled you today.*New/,
    });
    expect(
      screen.getByText(/7 packs opened/).compareDocumentPosition(camera) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      camera.compareDocumentPosition(screen.getByRole("button", { name: /Daily streak/ })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole("region", { name: "Collector pass" }).querySelectorAll("dt"),
    ).toHaveLength(3);
    await userEvent.click(camera);
    expect(pulls.show).toHaveBeenCalled();
  });
  it("keeps an unread name and stamp off the pass when the indicator is off", () => {
    pulls.summary = {
      eligible: true,
      indicator: false,
      unread: true,
      showName: false,
      today: "2027-01-02",
      week: 1,
      latest: { name: "Alex", day: "2027-01-02", count: 1 },
    };
    render(<YouPage />);
    const row = screen.getByRole("button", { name: /Who pulled you/ });
    expect(row).toHaveTextContent("1 pull in the last 7 days");
    expect(row).not.toHaveTextContent(/Alex|New/);
  });
  it("leaves only name settings to a verified member without an approved card", async () => {
    pulls.summary = {
      eligible: false,
      indicator: false,
      unread: false,
      showName: false,
      today: "2027-01-02",
      week: 0,
      latest: null,
    };
    render(<YouPage />);
    expect(screen.queryByText("Who pulled you")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Pull alerts & privacy/ }));
    expect(pulls.settingsFromHere).toHaveBeenCalled();
  });
});
