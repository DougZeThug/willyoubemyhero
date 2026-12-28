// The one screen for typing a paper code. Its picker distinguishes failed from empty, which once
// drew the same blank; elsewhere a failed `claim-roster` read just shows "Someone".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { WAS_MEMBER_KEY } from "@/lib/member-token";
import ClaimPage from "./claim";

const useQuery = vi.fn();
const useMemberSession = vi.fn();
/** Past the choice, which is where everything about codes happens. */
const search = vi.hoisted(() =>
  vi.fn(() => ({ with: "code" }) as { with?: "code"; next?: string }),
);
const navigate = vi.hoisted(() => vi.fn());

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    Link: (props: {
      to: string;
      search?: Record<string, string>;
      "aria-label"?: string;
      children: ReactNode;
    }) => (
      <a
        href={`${props.to}?${new URLSearchParams(props.search).toString()}`}
        aria-label={props["aria-label"]}
      >
        {props.children}
      </a>
    ),
    useNavigate: () => navigate,
    createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, useSearch: search }),
  };
});

vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});

const queryClient = vi.hoisted(() => ({ refetchQueries: vi.fn() }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (...a: unknown[]) => useQuery(...a),
  useQueryClient: () => queryClient,
}));

vi.mock("@/hooks/use-account", () => ({
  useAuthUser: () => ({ user: null, loading: false }),
  signOutAccount: vi.fn(),
}));

// Spied so the ordering test can observe when the token lands relative to the trophy carry.
const setMemberToken = vi.hoisted(() => vi.fn());
vi.mock("@/lib/member-token", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useMemberSession: () => useMemberSession(),
    setMemberToken: (...args: unknown[]) => setMemberToken(...args),
  };
});

const claimPlayer = vi.hoisted(() => vi.fn());
vi.mock("@/lib/member.functions", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  claimPlayer: (...args: unknown[]) => claimPlayer(...args),
}));

const carryTrophySeen = vi.hoisted(() => vi.fn());
vi.mock("@/lib/trophy-seen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/trophy-seen")>()),
  carryTrophySeen: (...args: unknown[]) => carryTrophySeen(...args),
}));

const carryPackToIdentity = vi.hoisted(() => vi.fn());
vi.mock("@/lib/card-collection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/card-collection")>()),
  carryPackToIdentity: (...args: unknown[]) => carryPackToIdentity(...args),
}));

const snapshotLocalCollection = vi.hoisted(() => vi.fn());
const adoptLocalCollection = vi.hoisted(() => vi.fn());
const holdForAdoption = vi.hoisted(() => vi.fn());
const releaseAdoptionHold = vi.hoisted(() => vi.fn());
vi.mock("@/lib/adopt-collection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/adopt-collection")>()),
  adoptLocalCollection: (...args: unknown[]) => adoptLocalCollection(...args),
  holdForAdoption: (...args: unknown[]) => holdForAdoption(...args),
  releaseAdoptionHold: (...args: unknown[]) => releaseAdoptionHold(...args),
  snapshotLocalCollection: (...args: unknown[]) => snapshotLocalCollection(...args),
}));

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

const ATHLETE = {
  id: "p-doug",
  name: "Doug",
  nickname: null,
  hasCode: true,
  claimed: false,
  isCollector: false,
  reachable: false,
};
const COLLECTOR = { ...ATHLETE, id: "p-jane", name: "Jane", isCollector: true };

/** The shape `useQuery` hands back, with only the parts the page reads. */
type RosterState = {
  data: (typeof ATHLETE)[] | undefined;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  refetch: () => void;
};

function rosterState(over: Partial<RosterState> = {}): RosterState {
  return { data: [], isLoading: false, isError: false, error: null, refetch: vi.fn(), ...over };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  window.localStorage.setItem("wwbh:device-id", "dev-1");
  search.mockReturnValue({ with: "code" });
  useMemberSession.mockReturnValue(null);
  useQuery.mockReturnValue(rosterState({ data: [ATHLETE] }));
  claimPlayer.mockResolvedValue({ ok: true, token: "m.tok", name: "Doug" });
  snapshotLocalCollection.mockResolvedValue({});
  adoptLocalCollection.mockResolvedValue(1);
  holdForAdoption.mockImplementation(() => Promise.resolve());
  releaseAdoptionHold.mockImplementation(() => Promise.resolve());
  // carryPackToIdentity needs no stubbed answer: the route only awaits it, and a
  // bare vi.fn() already returns undefined, which awaits fine.
});

describe("arriving without having chosen", () => {
  it("asks a friend and a player at once, and lists nobody", () => {
    search.mockReturnValue({ next: "/players/trade" });
    render(<ClaimPage />);
    // Both carry where they were headed.
    expect(screen.getByRole("link", { name: /collect as a friend/i })).toHaveAttribute(
      "href",
      "/auth?mode=signup&next=%2Fplayers%2Ftrade",
    );
    expect(screen.getByRole("link", { name: /i have a player code/i })).toHaveAttribute(
      "href",
      "/claim?with=code&next=%2Fplayers%2Ftrade",
    );
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Doug" })).toBeNull();
    // Nor asks for the names it is not showing.
    expect(useQuery).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
  });

  it("never offers a new account to a phone whose cards are under somebody's name", () => {
    localStorage.setItem(WAS_MEMBER_KEY, "1");
    search.mockReturnValue({});
    render(<ClaimPage />);
    expect(screen.getByRole("heading", { name: "Get your cards back" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /sign in/i })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /collect as a friend/i })).toBeNull();
  });
});

describe("the name picker", () => {
  it("offers everyone with a paper code, and nobody without one", () => {
    // The event's own title is a row like anybody's, and stood at the top of this list.
    const TITLE = { ...ATHLETE, id: "p-title", name: "2026 Draft Combine", hasCode: false };
    useQuery.mockReturnValue(rosterState({ data: [TITLE, ATHLETE, COLLECTOR] }));
    render(<ClaimPage />);
    expect(screen.getByRole("button", { name: "Doug" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Jane" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /draft combine/i })).not.toBeInTheDocument();
  });

  it("says the list is still coming", () => {
    useQuery.mockReturnValue(rosterState({ isLoading: true }));
    render(<ClaimPage />);
    expect(screen.getByText(/loading roster/i)).toBeInTheDocument();
  });

  it("says the read failed, rather than drawing a league with nobody in it", async () => {
    const refetch = vi.fn();
    useQuery.mockReturnValue(
      // `data: undefined` is a read that never landed — nothing cached to fall
      // back on, which is the state a first visit fails into.
      rosterState({ data: undefined, isError: true, error: new Error("Failed to fetch"), refetch }),
    );
    render(<ClaimPage />);

    expect(screen.getByText(/can't reach the combine/i)).toBeInTheDocument();
    expect(screen.getByText("Failed to fetch")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(refetch).toHaveBeenCalled();
  });

  it("keeps the names it has when a refetch fails, rather than dropping the picker", () => {
    // `error && !bundle`, as on spectator screens: a refetch wobble must not hide a usable picker.
    useQuery.mockReturnValue(
      rosterState({ data: [ATHLETE], isError: true, error: new Error("Failed to fetch") }),
    );
    render(<ClaimPage />);
    expect(screen.getByRole("button", { name: "Doug" })).toBeInTheDocument();
    expect(screen.queryByText(/can't reach the combine/i)).not.toBeInTheDocument();
  });

  it("keeps a roster with no codes distinguishable from the failed one, and asks again", async () => {
    render(<ClaimPage />);
    expect(screen.queryByText(/nobody has a player code/i)).not.toBeInTheDocument();

    const refetch = vi.fn();
    useQuery.mockReturnValue(rosterState({ data: [COLLECTOR], refetch }));
    render(<ClaimPage />);
    // Collectors only: a roster that arrived, with nothing on it to claim.
    expect(screen.getByText(/nobody has a player code/i)).toBeInTheDocument();
    expect(screen.queryByText(/can't reach the combine/i)).not.toBeInTheDocument();
    // The codes are a read of their own, and one that failed looks just like this.
    await userEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(refetch).toHaveBeenCalled();
  });
});

describe("which name is chosen", () => {
  const CLAIMED = { ...ATHLETE, id: "p-mike", name: "Mike", claimed: true };
  const ticks = () => document.querySelectorAll("button[aria-pressed] svg");

  it("marks nobody before somebody has chosen, however many are in use", async () => {
    useQuery.mockReturnValue(rosterState({ data: [ATHLETE, CLAIMED] }));
    render(<ClaimPage />);
    expect(screen.queryByRole("button", { pressed: true })).toBeNull();
    expect(ticks()).toHaveLength(0);
    // What the ticks were for, as a sentence.
    expect(screen.getByText(/in use on another phone still opens with its own code/i)).toBeInTheDocument(); // prettier-ignore

    await userEvent.click(screen.getByRole("button", { name: "Doug" }));
    expect(screen.getByRole("button", { pressed: true })).toHaveAccessibleName("Doug");
    expect(ticks()).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Mike" }));
    expect(screen.getByRole("button", { pressed: true })).toHaveAccessibleName("Mike");
    expect(ticks()).toHaveLength(1);
  });

  it("does not explain what nobody can see", () => {
    render(<ClaimPage />);
    expect(screen.queryByText(/in use on another phone/i)).toBeNull();
  });
});

describe("handing the phone on", () => {
  const FRIEND = { participantId: "c-zoe", name: "Zoe" };
  const claimButton = () => screen.getByRole("button", { name: /^claim$/i });

  it("chooses nobody for the next person, least of all whoever just signed out", async () => {
    // A friend is on nobody's list here, so their name would be chosen with nothing to show it.
    useQuery.mockReturnValue(
      rosterState({ data: [ATHLETE, { ...COLLECTOR, id: "c-zoe", name: "Zoe" }] }),
    );
    useMemberSession.mockReturnValue(FRIEND);
    const { rerender } = render(<ClaimPage />);
    useMemberSession.mockReturnValue(null);
    rerender(<ClaimPage />);

    expect(screen.queryByRole("button", { pressed: true })).toBeNull();
    const code = screen.getByLabelText(/your code/i);
    expect(code).toHaveValue("");
    await userEvent.type(code, "ABC123");
    expect(claimButton()).toBeDisabled();
    await userEvent.type(code, "{Enter}");
    expect(claimPlayer).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Doug" }));
    expect(claimButton()).toBeEnabled();
    await userEvent.click(claimButton());
    expect(claimPlayer).toHaveBeenCalledWith({
      data: { participantId: "p-doug", code: "ABC123" },
    });
  });

  it("forgets a name and a code typed before somebody signed in", async () => {
    const { rerender } = render(<ClaimPage />);
    await userEvent.click(screen.getByRole("button", { name: "Doug" }));
    await userEvent.type(screen.getByLabelText(/your code/i), "ABC123");
    useMemberSession.mockReturnValue(FRIEND);
    rerender(<ClaimPage />);
    useMemberSession.mockReturnValue(null);
    rerender(<ClaimPage />);
    expect(screen.queryByRole("button", { pressed: true })).toBeNull();
    expect(screen.getByLabelText(/your code/i)).toHaveValue("");
  });

  it("will not claim a name that has left the list, and has it back when the list has", async () => {
    const { rerender } = render(<ClaimPage />);
    await userEvent.click(screen.getByRole("button", { name: "Doug" }));
    await userEvent.type(screen.getByLabelText(/your code/i), "ABC123");
    useQuery.mockReturnValue(rosterState({ data: [{ ...ATHLETE, hasCode: false }] }));
    rerender(<ClaimPage />);
    expect(claimButton()).toBeDisabled();
    useQuery.mockReturnValue(rosterState({ data: [ATHLETE] }));
    rerender(<ClaimPage />);
    expect(screen.getByRole("button", { pressed: true })).toHaveAccessibleName("Doug");
    expect(claimButton()).toBeEnabled();
  });
});

describe("the arrow at the top", () => {
  afterEach(() => history.replaceState(null, "", "/"));

  it.each([
    ["the code form", { with: "code" as const, next: "/players/trade" }],
    ["the choice before it", { next: "/players/trade" }],
  ])("on %s goes back to where it was opened from", (_, params) => {
    search.mockReturnValue(params);
    history.replaceState({ door: { from: "/players/trade", steps: 1 } }, "", "/claim");
    render(<ClaimPage />);
    expect(screen.getByRole("link", { name: "Back to Trade" })).toHaveAttribute(
      "href",
      expect.stringContaining("/players/trade"),
    );
  });

  it("is there for somebody who is signed in already and only came to look", () => {
    useMemberSession.mockReturnValue({ participantId: "p-1", name: "Doug" });
    history.replaceState({ door: { from: "/you", steps: 1 } }, "", "/claim");
    render(<ClaimPage />);
    expect(screen.getByRole("link", { name: "Back to your pass" })).toBeInTheDocument();
  });

  it("goes to the pass for a form opened straight from its address", () => {
    render(<ClaimPage />);
    expect(screen.getByRole("link", { name: "Back to your pass" })).toHaveAttribute(
      "href",
      expect.stringContaining("/you"),
    );
  });
});

describe("claiming a player", () => {
  async function claim() {
    render(<ClaimPage />);
    await userEvent.click(screen.getByRole("button", { name: /doug/i }));
    await userEvent.type(screen.getByLabelText(/your code/i), "ABC123");
    await userEvent.click(screen.getByRole("button", { name: /^claim$/i }));
  }

  it("lands where they were headed, with no second claim one Back away", async () => {
    search.mockReturnValue({ with: "code", next: "/players/trade" });
    await claim();
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({ to: "/players/trade", replace: true }),
    );
  });

  it("says that what was set up as a guest can be copied, to somebody who has any of it", async () => {
    claimPlayer.mockResolvedValue({ ok: true, token: "m.tok", name: "Doug", guestId: "1" });
    localStorage.setItem(
      "wwbh:edition-notes",
      JSON.stringify({ v: 1, notes: { "g:1": { "p:a": { text: "Snores" } } } }),
    );
    await claim();
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Welcome, Doug", {
        description: "What you set up as a guest here can be copied from You.",
      }),
    );
    // Offered, and not done.
    expect(localStorage.getItem("wwbh:edition-notes")).not.toContain("m:");
  });

  it("re-files the guest's ceremonies before the member token lands", async () => {
    // The claim banks the trophy before the token gives the host an id; in between, realtime could
    // queue a duplicate ceremony, so the carry now comes first.
    await claim();

    expect(carryTrophySeen).toHaveBeenCalledWith("d:dev-1", "p-doug");
    expect(setMemberToken).toHaveBeenCalled();
    expect(carryTrophySeen.mock.invocationCallOrder[0]).toBeLessThan(
      setMemberToken.mock.invocationCallOrder[0],
    );
  });

  it("still waits for the adoption before rewriting the pack row", async () => {
    // The other carry has the opposite constraint and keeps it: the adoption is
    // the record for these cards, so the member must not file them a second time.
    await claim();

    expect(carryPackToIdentity).toHaveBeenCalledWith("d:dev-1", "m:p-doug", expect.anything());
    expect(adoptLocalCollection.mock.invocationCallOrder[0]).toBeLessThan(
      carryPackToIdentity.mock.invocationCallOrder[0],
    );
  });

  it("holds the cards before the token lands, and lets go once adoption stuck", async () => {
    // Another tab reconciles on the token and reads in-flight adoption as nothing, so the hold
    // comes first.
    await claim();

    expect(holdForAdoption).toHaveBeenCalledWith("p-doug", {});
    expect(holdForAdoption.mock.invocationCallOrder[0]).toBeLessThan(
      setMemberToken.mock.invocationCallOrder[0],
    );
    expect(releaseAdoptionHold).toHaveBeenCalledWith("p-doug", {}, queryClient);
    expect(releaseAdoptionHold.mock.invocationCallOrder[0]).toBeGreaterThan(
      adoptLocalCollection.mock.invocationCallOrder[0],
    );
  });

  it("waits for the hold to be down before the token goes out", async () => {
    // Order alone would pass a fire-and-forget hold, so the hold is left pending and the token must
    // wait.
    let landed!: () => void;
    holdForAdoption.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          landed = resolve;
        }),
    );
    void claim();
    await waitFor(() => expect(holdForAdoption).toHaveBeenCalled());
    expect(setMemberToken).not.toHaveBeenCalled();

    landed();
    await waitFor(() => expect(setMemberToken).toHaveBeenCalled());
  });

  it("lets the hold go straight away when the cards cannot be filed", async () => {
    // The token comes back off, so nobody is reconciling and nothing is owed.
    adoptLocalCollection.mockRejectedValue(new Error("offline"));
    await claim();

    expect(releaseAdoptionHold).toHaveBeenCalledTimes(1);
    expect(releaseAdoptionHold).toHaveBeenCalledWith("p-doug", {});
  });

  it("keeps the name and the code for another try when the cards cannot be filed", async () => {
    // Signed in for as long as the cards were on their way, then off again by itself.
    const view = render(<ClaimPage />);
    await userEvent.click(screen.getByRole("button", { name: /doug/i }));
    await userEvent.type(screen.getByLabelText(/your code/i), "ABC123");
    let fail = (_: Error) => {};
    adoptLocalCollection.mockImplementation(
      () => new Promise((_, reject) => (fail = reject as typeof fail)),
    );
    await userEvent.click(screen.getByRole("button", { name: /^claim$/i }));
    await waitFor(() => expect(adoptLocalCollection).toHaveBeenCalled());
    useMemberSession.mockReturnValue({ participantId: "p-doug", name: "Doug" });
    view.rerender(<ClaimPage />);
    useMemberSession.mockReturnValue(null);
    view.rerender(<ClaimPage />);
    adoptLocalCollection.mockRejectedValue(new Error("offline"));
    fail(new Error("offline"));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByRole("button", { pressed: true })).toHaveAccessibleName("Doug");
    expect(screen.getByLabelText(/your code/i)).toHaveValue("ABC123");
  });

  it("claims nothing when this handset's cards could not be read", async () => {
    // A failed read once looked like "no cards" and swapped the identity with nothing filed; now it
    // stops.
    snapshotLocalCollection.mockRejectedValue(new Error("Could not read your cards"));
    await claim();

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not read your cards"));
    expect(claimPlayer).not.toHaveBeenCalled();
    expect(setMemberToken).not.toHaveBeenCalled();
    expect(holdForAdoption).not.toHaveBeenCalled();
    expect(adoptLocalCollection).not.toHaveBeenCalled();
  });

  it("never publishes the token when the hold could not be written", async () => {
    // `holdForAdoption` throws when its read-back finds nothing. Past that point
    // the token would land with no protection, and a vault could prune the lot.
    holdForAdoption.mockRejectedValue(new Error("Could not protect your cards on this device"));
    await claim();

    expect(setMemberToken).not.toHaveBeenCalled();
    expect(adoptLocalCollection).not.toHaveBeenCalled();
  });

  it("carries nothing on a code that does not match", async () => {
    claimPlayer.mockResolvedValue({ ok: false, reason: "no_match" });
    await claim();

    expect(carryTrophySeen).not.toHaveBeenCalled();
    expect(setMemberToken).not.toHaveBeenCalled();
    expect(holdForAdoption).not.toHaveBeenCalled();
  });
});
