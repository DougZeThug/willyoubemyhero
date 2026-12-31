// Where sign-in lands you after leaving the origin: Google and email links return to a bare /auth,
// so the destination is stashed on the device across the trip.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import AuthPage from "./auth";
import { setAccountSyncState } from "@/lib/account-sync-state";
import { stashAuthNext, takeAuthNext } from "@/lib/auth-next";
import { toast } from "sonner";

const search = vi.fn();
const navigate = vi.fn();
const useAuthUser = vi.fn();
const signInWithOAuth = vi.fn();
const signUp = vi.fn();
const signInWithPassword = vi.fn();

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    Link: (props: { to: string; "aria-label"?: string; children: ReactNode }) => (
      <a href={props.to} aria-label={props["aria-label"]}>
        {props.children}
      </a>
    ),
    useNavigate: () => navigate,
    // `Route.useSearch()` needs a router; validation is pinned in auth-next.test.ts.
    createFileRoute: () => (opts: Record<string, unknown>) => ({
      ...opts,
      useSearch: () => search(),
    }),
  };
});

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      signUp: (...a: unknown[]) => signUp(...a),
      signInWithPassword: (...a: unknown[]) => signInWithPassword(...a),
    },
  },
}));

vi.mock("@/integrations/lovable", () => ({
  lovable: { auth: { signInWithOAuth: (...a: unknown[]) => signInWithOAuth(...a) } },
}));

vi.mock("@/hooks/use-account", () => ({
  useAuthUser: () => useAuthUser(),
  signOutAccount: vi.fn(async () => {}),
}));

vi.mock("@/lib/member-token", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useMemberSession: () => null };
});

const USER = { id: "user-1", email: "doug@example.com" };

beforeEach(() => {
  window.localStorage.clear();
  search.mockReset().mockReturnValue({});
  navigate.mockReset();
  useAuthUser.mockReset().mockReturnValue({ user: null, loading: false });
  signInWithOAuth.mockReset().mockResolvedValue({ redirected: true });
  signUp.mockReset().mockResolvedValue({ data: { session: null }, error: null });
  signInWithPassword.mockReset().mockResolvedValue({ error: null });
  setAccountSyncState({ status: "idle", userId: null, message: null });
});

const google = () => screen.getByRole("button", { name: /continue with google/i });

// Leaves by one of the two round trips, and waits for the hand-off to be made.
async function leave(via: "google" | "signup") {
  render(<AuthPage />);
  if (via === "google") {
    await userEvent.click(google());
    await waitFor(() => expect(signInWithOAuth).toHaveBeenCalled());
    return;
  }
  await userEvent.type(screen.getByLabelText(/email/i), "doug@example.com");
  await userEvent.type(screen.getByLabelText(/password/i), "hunter22");
  await userEvent.click(screen.getByRole("button", { name: /create account/i }));
  await waitFor(() => expect(signUp).toHaveBeenCalled());
}

function signedIn(status: "ready" | "syncing" = "ready") {
  useAuthUser.mockReturnValue({ user: USER, loading: false });
  setAccountSyncState({ status, userId: USER.id, message: null });
}

describe("the account screen", () => {
  it.each([
    ["syncing", "Securing your cards", /keep this page open/i],
    ["ready", "Cards saved", /your cards are saved/i],
  ] as const)("says the same in its heading and under it while %s", (status, title, line) => {
    signedIn(status);
    render(<AuthPage />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(title);
    expect(screen.getByText(line)).toBeInTheDocument();
  });

  it("names the way back in for a forgotten password, where one is asked for", async () => {
    render(<AuthPage />);
    expect(
      screen.getByText(/on the combine roster, ask the commissioner for a player code/i),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /create an account/i }));
    expect(screen.queryByText("Forgot your password?")).toBeNull();
  });
});

describe("leaving for an auth round trip", () => {
  it("holds the destination on the device before handing off to Google", async () => {
    // The return URL stays bare `/auth` for the redirect allow-list, so not the query string.
    search.mockReturnValue({ mode: "signup", next: "/players/pack" });
    await leave("google");
    expect(signInWithOAuth.mock.calls[0][1]).toEqual({
      redirect_uri: `${window.location.origin}/auth`,
    });
    expect(takeAuthNext()).toBe("/players/pack");
  });

  it("holds it before an email confirmation goes out too", async () => {
    // Confirmation on means signUp returns no session at all: the next thing to
    // load this page is the link in the email, hours later and with a bare URL.
    search.mockReturnValue({ mode: "signup", next: "/players/pack" });
    await leave("signup");
    expect(takeAuthNext()).toBe("/players/pack");
  });

  // Only leaving earns the stash; one outliving its trip bounces a signed-in person off /auth.
  // prettier-ignore
  it.each([
    ["Google refuses", "google", () => signInWithOAuth.mockResolvedValue({ error: new Error("popup closed") })],
    // The provider can hand tokens straight back, which the integration sets
    // here — so `redirected` is false and the browser never went anywhere.
    ["Google signs you in without leaving", "google", () => signInWithOAuth.mockResolvedValue({ redirected: false })],
    // Confirmation off: signUp returns a session, this page redirects off `goTo`
    // and never loads again.
    ["the account is created with no email to confirm", "signup", () => signUp.mockResolvedValue({ data: { session: { access_token: "t" } }, error: null })],
    ["the sign-up fails outright", "signup", () => signUp.mockResolvedValue({ data: { session: null }, error: new Error("already taken") })],
  ] as const)("puts it down again when %s", async (_, via, arrange) => {
    search.mockReturnValue({ mode: "signup", next: "/players/pack" });
    arrange();
    await leave(via);
    expect(takeAuthNext()).toBeUndefined();
  });

  it("restores the controls and clears the abandoned destination after Back", async () => {
    search.mockReturnValue({ next: "/players/pack" });
    render(<AuthPage />);
    const submit = screen.getByRole("button", { name: /^sign in$/i });
    await userEvent.click(google());
    await waitFor(() => expect(google()).toBeDisabled());
    expect(submit).toBeDisabled();

    act(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false })));
    expect(google()).toBeDisabled();
    act(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    expect(google()).toBeEnabled();
    expect(submit).toBeEnabled();
    expect(takeAuthNext()).toBeUndefined();
  });

  it("recovers and reports an unexpected OAuth rejection", async () => {
    search.mockReturnValue({ next: "/players/pack" });
    signInWithOAuth.mockRejectedValue(new Error("connection failed"));
    render(<AuthPage />);
    await userEvent.click(google());
    await waitFor(() => expect(google()).toBeEnabled());
    expect(screen.getByRole("button", { name: /^sign in$/i })).toBeEnabled();
    expect(toast.error).toHaveBeenCalledWith("Google sign-in didn't work", {
      description: "connection failed",
    });
    expect(takeAuthNext()).toBeUndefined();
  });

  it("holds nothing when nobody asked to be sent on", async () => {
    await leave("google");
    expect(takeAuthNext()).toBeUndefined();
  });
});

describe("coming back from one", () => {
  it("sends you where the CTA promised, with nothing left on the URL", async () => {
    // The bug: signed in on a bare /auth, no `next`, and `wasSignedOut` never arms, so no redirect
    // fired.
    stashAuthNext("/players/pack");
    signedIn();
    render(<AuthPage />);
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({ to: "/players/pack", replace: true }),
    );
  });

  it("waits for the collection to be linked before moving anybody", async () => {
    // Navigating mid-link drops the phone on the vault while its cards are still
    // being filed, which is the empty-vault flash this screen exists to prevent.
    stashAuthNext("/players/pack");
    signedIn("syncing");
    render(<AuthPage />);
    await screen.findByText(/securing your cards/i);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not move a signed-in person who simply opened their account screen", async () => {
    // Armed rather than always: this screen holds the email, sign-out and the only route to /claim.
    signedIn();
    render(<AuthPage />);
    await screen.findByText(USER.email);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("prefers the URL and leaves the stash for whoever is mid-flight", async () => {
    // Two tabs: one waiting on Google, one opened fresh from a CTA. The live URL
    // is this tab's business, and taking the stash here would strand the other.
    stashAuthNext("/players/trade");
    search.mockReturnValue({ next: "/players/pack" });
    signedIn();
    render(<AuthPage />);
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({ to: "/players/pack", replace: true }),
    );
    expect(takeAuthNext()).toBe("/players/trade");
  });

  it("falls back to the vault when the stash has nothing in it", async () => {
    const { rerender } = render(<AuthPage />);
    signedIn();
    rerender(<AuthPage />);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/players", replace: true }));
  });

  it("overwrites /auth rather than leaving it in the back stack", async () => {
    // A push left /auth?next=… one Back away, re-firing the redirect; `replace` makes Back work.
    search.mockReturnValue({ next: "/players/pack" });
    signedIn();
    render(<AuthPage />);
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    for (const [arg] of navigate.mock.calls) {
      expect(arg).toMatchObject({ replace: true });
    }
  });
});

describe("the reason printed on the page", () => {
  it("still explains itself after a round trip lost the URL", async () => {
    // Landing back signed out, they need the line they were shown, or it is a bare form.
    stashAuthNext("/players/pack");
    render(<AuthPage />);
    expect(await screen.findByText(/an account keeps the cards you pull/i)).toBeInTheDocument();
  });
});

describe("the arrow at the top", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("goes back to where the door was opened from", () => {
    window.history.replaceState({ door: { from: "/players/shop", steps: 1 } }, "", "/auth");
    search.mockReturnValue({ next: "/players/shop" });
    render(<AuthPage />);
    expect(screen.getByRole("link", { name: "Back to the Market" })).toHaveAttribute(
      "href",
      "/players/shop",
    );
  });

  it("is there on the account screen of somebody signed in", async () => {
    signedIn();
    render(<AuthPage />);
    await screen.findByText(USER.email);
    expect(screen.getByRole("link", { name: "Back to your pass" })).toBeInTheDocument();
  });

  it("goes to the pass for a page opened straight from its address", () => {
    render(<AuthPage />);
    expect(screen.getByRole("link", { name: "Back to your pass" })).toHaveAttribute("href", "/you");
  });
});
