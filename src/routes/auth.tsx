import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { LoaderCircle, LogIn, LogOut, UserRoundPlus } from "lucide-react";
import { browserSupabase } from "@/lib/browser-supabase";
import { lovable } from "@/integrations/lovable";
import { signOutAccount, useAuthUser } from "@/hooks/use-account";
import { useMemberSession } from "@/lib/member-token";
import { MascotPose } from "@/components/brand/brand-art";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { preserveAccountHandoff } from "@/lib/account-handoff";
import { sanitizeNext, stashAuthNext, takeAuthNext } from "@/lib/auth-next";
import { useAccountSyncState } from "@/lib/account-sync-state";
import { useWaitingAsk } from "@/hooks/use-trade-ask";
import { throughDoor, useWayOut } from "@/lib/way-out";
import { StaysOnPhone } from "@/components/stays-on-phone";
import { BackArrow, PageHead } from "@/components/page-head";

export const Route = createFileRoute("/auth")({
  // Both optional: /auth stays a plain sign-in page when linked without them.
  // Optional-key annotation: inferred `| undefined` values would otherwise be
  // required search params at every Link/navigate to /auth.
  validateSearch: (search: Record<string, unknown>): { mode?: "signup"; next?: string } => ({
    mode: search["mode"] === "signup" ? ("signup" as const) : undefined,
    // Same-origin paths only — a protocol-relative "//evil.com" is not a path.
    // The rule lives in auth-next.ts because the stash that carries this across
    // an OAuth round trip has to apply exactly the same one on the way back.
    next: sanitizeNext(search["next"]),
  }),
  head: () => ({
    meta: [
      { title: "Sign In — Nobody Famous" },
      {
        name: "description",
        content:
          "Create an account to keep your card collection, secret pulls and trades on every device.",
      },
      { property: "og:title", content: "Sign In — Nobody Famous" },
      {
        property: "og:description",
        content: "Keep your combine card collection on every phone you play from.",
      },
      { property: "og:type", content: "website" },
      // `summary`, not `summary_large_image`: a large card with no og:image
      // renders as a big empty rectangle, and every link to this app went into
      // a group chat looking like that. Switch it back the day a route sets an
      // og:image worth the space.
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

type Mode = "signin" | "signup";

/** What is going on with the cards, in one word with the line under it: a finished link that is
 *  still headed "Securing" reads as one that never ends. */
const LINK_TITLE = {
  idle: "Securing your cards",
  syncing: "Securing your cards",
  ready: "Cards saved",
  error: "Link needs another try",
};

// eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it
function AuthPage() {
  const navigate = useNavigate();
  const { mode: modeParam, next } = Route.useSearch();
  const { user, loading } = useAuthUser();
  const member = useMemberSession();
  const sync = useAccountSyncState();
  const [mode, setMode] = useState<Mode>(modeParam ?? "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const googleRedirected = useRef(false);

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setBusy(false);
      if (googleRedirected.current) {
        googleRedirected.current = false;
        stashAuthNext(null);
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  /**
   * Whether this visit is a sign-in round trip rather than somebody opening
   * their account screen.
   *
   * Redirecting on `user && sync.ready` alone is the steady state for anybody
   * signed in, so the Account item in the header menu landed on the vault and
   * this whole screen — the email address, the sign-out, and the only in-app
   * route to /claim for a signed-in player — was reachable only while the link
   * was still settling or had failed.
   *
   * A `next` is an explicit "send me on afterwards" from whoever linked here.
   * Otherwise the redirect is armed only when the page was signed OUT when it
   * mounted, so the sign-in that follows still lands where it should.
   */
  const [wasSignedOut, setWasSignedOut] = useState(false);
  // A latch on our own state, so it is set during render rather than in an effect.
  if (!loading && !user && !wasSignedOut) setWasSignedOut(true);

  /**
   * The `next` a round trip left behind, claimed back on the way in.
   *
   * Google and the email confirmation link both return here as a fresh load with
   * a bare URL, so `next` above is empty on exactly the two paths that asked for
   * one. Read in an effect rather than in a `useState` initialiser because the
   * banners below render off this: taking it during the first render would hand
   * the client a different answer to the one the server rendered.
   *
   * Guarded by a ref because the read consumes the stash, and an effect that
   * runs twice on one mount — which is what StrictMode does — would otherwise
   * find nothing the second time and blank what it had just claimed.
   */
  const [stashedNext, setStashedNext] = useState<string | undefined>(undefined);
  const claimedStash = useRef(false);
  useEffect(() => {
    if (claimedStash.current) return;
    claimedStash.current = true;
    // A `next` on the URL is the live one and wins; leaving the stash alone here
    // is deliberate, so opening /auth in a second tab mid-round-trip does not
    // pick the first tab's destination out from under it.
    if (next) return;
    setStashedNext(takeAuthNext());
  }, [next]);
  const goTo = next ?? stashedNext;
  const ask = useWaitingAsk();
  const out = useWayOut(goTo);

  useEffect(() => {
    if (!user || sync.status !== "ready" || sync.userId !== user.id) return;
    if (!goTo && !wasSignedOut) return;
    // Replace, not push. A push leaves /auth?next=… in the stack, and Back
    // remounts it with `next` still live and the session still linked — so the
    // effect fires again and drops them straight back on the destination. One
    // Back press is silently a no-op, on exactly the CTA path `?next=` exists to
    // serve. Same reason account-panel replaces on its way here.
    navigate({ to: goTo ?? "/players", replace: true });
  }, [user, sync, navigate, goTo, wasSignedOut]);

  async function signInWithGoogle() {
    setBusy(true);
    let redirected = false;
    try {
      preserveAccountHandoff();
      // The return URL is bare `/auth` and has to stay that way — it is matched
      // against a redirect allow-list, not composed per destination — so where
      // this person was headed waits on the device instead.
      //
      // Written BEFORE the call, because the browser may leave during it and
      // there is no "after" on that path. Which makes the rule for the ones that
      // come back: the stash is earned by actually leaving, and every path that
      // returns to this still-mounted page has to put it down again. `goTo` is
      // already in state, so clearing costs this page nothing — and a stash that
      // outlived its trip is one that fires on the next bare /auth and bounces
      // somebody straight off their own account screen.
      stashAuthNext(goTo);
      const result = await lovable.auth.signInWithOAuth("google", {
        redirect_uri: `${window.location.origin}/auth`,
      });
      if (result.error) throw result.error;
      // Keep the stash and busy state until the browser leaves. A bfcache
      // restore clears both because that round trip was cancelled.
      redirected = Boolean(result.redirected);
      googleRedirected.current = redirected;
      if (!redirected) stashAuthNext(null);
    } catch (err) {
      stashAuthNext(null);
      toast.error("Google sign-in didn't work", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      if (!redirected) setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const supabase = browserSupabase();
      if (!supabase) {
        throw new Error("Sign-in needs browser storage, which is blocked on this device");
      }
      if (mode === "signup") {
        preserveAccountHandoff();
        // Same as Google, and under the same rule: with confirmation on, the
        // link in the email is the next thing that loads this page, and it
        // arrives with nothing on the URL. Put down again below on every path
        // where no such link is coming.
        stashAuthNext(goTo);
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${window.location.origin}/auth` },
        });
        if (error) throw error;
        // With email confirmation on, signUp returns no session — the account is
        // not signed in until the link is clicked. That click is the round trip,
        // so the stash stays.
        if (!data.session) {
          setSentTo(email);
          toast.success("Check your email to confirm your account");
          return;
        }
        // Confirmation is off: signed in right here, and this page redirects off
        // `goTo` without ever loading again.
        stashAuthNext(null);
        toast.success("You're in");
      } else {
        preserveAccountHandoff();
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        toast.success("Welcome back");
      }
    } catch (err) {
      // Where a thrown signUp lands, holding a stash for a confirmation email
      // that was never sent.
      stashAuthNext(null);
      toast.error(mode === "signup" ? "Couldn't create that account" : "Couldn't sign you in", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  }

  if (user) {
    return (
      <div className="mx-auto max-w-md px-page-x py-10">
        <BackArrow {...out} />
        <div className="space-y-5 text-center">
          {sync.status === "ready" ? (
            <MascotPose pose="cards" className="mx-auto w-[132px]" />
          ) : (
            <LoaderCircle className="mx-auto h-8 w-8 animate-spin text-primary" />
          )}
          <div>
            <h1 className="nf-title text-[1.75rem]">{LINK_TITLE[sync.status]}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{user.email}</p>
            <p className="mt-3 text-sm text-muted-foreground">
              {sync.status === "error"
                ? sync.message
                : sync.status !== "ready"
                  ? "Keep this page open while this phone's collection is linked."
                  : member?.name
                    ? `Your cards are saved to ${member.name}.`
                    : "Your cards are saved to this account — they'll follow you to any phone."}
            </p>
          </div>
          <div className="flex flex-col gap-2">
            {sync.status === "error" ? (
              <Button onClick={() => window.location.reload()}>Try linking again</Button>
            ) : (
              <Button asChild disabled={sync.status !== "ready"}>
                <Link to="/players">Go to the vault</Link>
              </Button>
            )}
            {!member && (
              <Button variant="outline" asChild>
                <Link to="/claim" search={{ with: "code", next: goTo }} state={throughDoor}>
                  I have a player code
                </Link>
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={async () => {
                await signOutAccount();
                toast.success("Signed out");
              }}
            >
              <LogOut className="mr-2 h-4 w-4" /> Sign out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md px-page-x py-10">
      <div className="mb-7">
        <PageHead title={mode === "signup" ? "Create an account" : "Sign in"} back={out} />
        {goTo === "/players/trade" && (
          <p className="mt-2 text-sm font-bold text-primary">
            {ask && `You're asking for ${ask.name}. `}
            Trading needs a name, so the other collector knows who they are swapping with.
          </p>
        )}
        {/* The vault and the pack send people here for two reasons, a streak reward to claim
            and cards to keep, and the address does not say which. So this is true of both. */}
        {(goTo === "/players/pack" || goTo === "/players") && (
          <p className="mt-2 text-sm font-bold text-primary">
            An account keeps the cards you pull, and lets you claim what your streak earns.
          </p>
        )}
        <p className="mt-2 text-sm text-muted-foreground">
          Keep your packs, secret pulls and trades on every phone. Every card this device has
          already collected comes with you.
        </p>
        <StaysOnPhone className="mt-3" />
      </div>

      <div className="space-y-5">
        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={busy || loading}
          onClick={() => void signInWithGoogle()}
        >
          Continue with Google
        </Button>

        <div className="flex items-center gap-3 text-label font-semibold text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          or
          <span className="h-px flex-1 bg-border" />
        </div>

        {sentTo ? (
          <p className="nf-slip text-sm text-muted-foreground">
            Confirmation sent to <span className="text-foreground">{sentTo}</span>. Click the link,
            then come back and sign in.
          </p>
        ) : null}

        <form className="space-y-4" onSubmit={submit}>
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              minLength={6}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <button type="submit" className="nf-btn nf-btn-lg w-full" disabled={busy}>
            {mode === "signup" ? (
              <>
                <UserRoundPlus className="mr-2 h-4 w-4" /> Create account
              </>
            ) : (
              <>
                <LogIn className="mr-2 h-4 w-4" /> Sign in
              </>
            )}
          </button>
          {/* There is no reset by email, so this names the way back that there is, and whose it is:
              a collector has no code. */}
          {mode === "signin" && (
            <p className="text-meta text-muted-foreground">
              <span className="font-bold text-foreground">Forgot your password?</span> If you are on
              the combine roster, ask the commissioner for a player code. It opens your cards
              without one.
            </p>
          )}
        </form>

        <button
          type="button"
          className={cn(
            "flex min-h-11 w-full items-center justify-center text-center",
            "text-label font-semibold",
            "text-muted-foreground transition-colors hover:text-primary",
          )}
          onClick={() => setMode(mode === "signup" ? "signin" : "signup")}
        >
          {mode === "signup" ? "Already have an account? Sign in" : "New here? Create an account"}
        </button>
      </div>

      {/* The signed-out screen had no route to /claim at all, so somebody
          holding a paper code — who needs no account — was left creating one. */}
      <p className="mt-4 text-center text-meta text-muted-foreground">
        Got a player code from the commissioner?{" "}
        <Link
          to="/claim"
          search={{ with: "code", next: goTo }}
          state={throughDoor}
          className="inline-flex min-h-11 items-center font-bold text-primary underline active:opacity-70"
        >
          Claim your player
        </Link>{" "}
        instead — no account needed.
      </p>
      <p className="mt-2 text-center text-meta text-muted-foreground">
        An account is optional — you can keep playing as a guest on this phone.
      </p>
    </div>
  );
}

// Same as the other tested pages in this folder: the test imports the component
// as the module's default, and a route file otherwise exports only `Route`.
export default AuthPage;
