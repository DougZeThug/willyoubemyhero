import { errorMessage } from "@/lib/errors";
import { claimRosterKey } from "@/lib/query-keys";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Check, LogOut, ShieldCheck } from "lucide-react";
import { FrontDoor } from "@/components/front-door";
import { claimPlayer, getClaimRoster } from "@/lib/member.functions";
import { linkClaimedPlayer } from "@/lib/account.functions";
import { signOutAccount, useAuthUser } from "@/hooks/use-account";
import { clearMemberToken, useMemberSession } from "@/lib/member-token";
import { snapshotLocalCollection } from "@/lib/adopt-collection";
import { becomeMember } from "@/lib/become-member";
import { noteGuestClaim } from "@/lib/left-behind";
import { deviceId } from "@/lib/device-id";
import { sanitizeNext } from "@/lib/auth-next";
import { FeedError } from "@/components/feed-state";
import { MascotPose } from "@/components/brand/brand-art";
import { leftBehindSays, StaysOnPhone } from "@/components/stays-on-phone";
import { BackArrow, PageHead } from "@/components/page-head";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useWaitingAsk } from "@/hooks/use-trade-ask";
import { tradeAsk } from "@/lib/trade-ask";
import { throughDoor, useWayOut } from "@/lib/way-out";

export const Route = createFileRoute("/claim")({
  validateSearch: (search: Record<string, unknown>): { with?: "code"; next?: string } => ({
    // Which door they came through. Without it this screen asks before it lists anybody.
    with: search["with"] === "code" ? ("code" as const) : undefined,
    // Where they were headed. The same rule /auth applies, from the same place.
    next: sanitizeNext(search["next"]),
  }),
  head: () => ({
    meta: [
      { title: "Claim Your Player — Nobody Famous" },
      {
        name: "description",
        content: "Put a name to your cards, as a friend or with a player code.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ClaimPage,
});

/**
 * The name picked and the code typed, for as long as they are the same person's.
 *
 * Somebody who signs out with this screen open leaves both of theirs on it, on a phone that is
 * about to be handed on. Not while a claim is on its way, whose name goes back off the phone when
 * the cards could not follow it: that person is still here, and tries again.
 */
function useClaimForm(
  signedInAs: string | null,
  busy: boolean,
  pickable: readonly { id: string }[],
) {
  const [selected, setSelected] = useState<string | null>(null);
  const [code, setCode] = useState("");
  // Adjusted during render rather than from an effect: same answer, one render fewer.
  const [wasSignedInAs, setWasSignedInAs] = useState(signedInAs);
  if (wasSignedInAs !== signedInAs) {
    setWasSignedInAs(signedInAs);
    if (signedInAs === null && !busy) {
      setSelected(null);
      setCode("");
    }
  }
  /** Only a name that can be seen to be chosen: a friend's is not on this list at all. */
  const chosen = pickable.some((p) => p.id === selected) ? selected : null;
  return { chosen, setSelected, code, setCode };
}

function ClaimPage() {
  const navigate = useNavigate();
  const { with: door, next } = Route.useSearch();
  const out = useWayOut(next);
  const session = useMemberSession();
  const rosterFn = useServerFn(getClaimRoster);
  const claimFn = useServerFn(claimPlayer);
  const linkFn = useServerFn(linkClaimedPlayer);
  const { user } = useAuthUser();
  const ask = useWaitingAsk();
  const asking = next === "/players/trade" ? ask?.name : undefined;
  const qc = useQueryClient();

  const roster = useQuery({
    queryKey: claimRosterKey(),
    queryFn: () => rosterFn(),
    staleTime: 60_000,
    enabled: door === "code",
  });

  // Only names a code can open. A collector signs in and has no paper code, and a row
  // nobody ever issued one for cannot be claimed by anybody: the event's own title was
  // sitting at the top of this list as a person. Filtered once rather than inside the grid,
  // because the empty branch below has to ask about the list this screen actually offers.
  const pickable = (roster.data ?? []).filter((p) => p.hasCode && !p.isCollector);

  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const { chosen, setSelected, code, setCode } = useClaimForm(
    session?.participantId ?? null,
    busy,
    pickable,
  );

  /** On to what they came for. Replaced, so Back is not a second go at claiming. */
  function leave() {
    void navigate({ to: next ?? "/players", replace: true });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!chosen || !code.trim() || busy) return;
    setBusy(true);
    try {
      // Read the cards on this handset BEFORE it becomes a member: the collection
      // hook starts pruning against the server the instant the token lands.
      const held = await snapshotLocalCollection();
      const res = await claimFn({ data: { participantId: chosen, code: code.trim() } });
      if (!res.ok) {
        // Distinguished from a wrong code: during a lockout the RIGHT code
        // fails too, and "doesn't match" would read as a misprinted card.
        toast.error(
          res.reason === "too_many_attempts"
            ? "Too many tries for this player — wait a few minutes."
            : "That code doesn't match",
        );
        setCode("");
        return;
      }
      const became = await becomeMember({
        participantId: chosen,
        token: res.token,
        name: res.name,
        held,
        device: deviceId(),
        qc,
      });
      if (became.status === "failed") {
        toast.error(
          "Claimed, but your cards couldn't be transferred — your code still works, try again on a better connection.",
        );
        return;
      }
      const left = !!res.guestId && noteGuestClaim(res.guestId, chosen);
      // Signed in? Then the player follows the account, not the handset. Awaited
      // so the next screen's reads already see the bound identity. A THROW here
      // is transient and swallowed — a claim that worked is worth more than a
      // link that didn't, and signing in again re-runs the adoption. A refusal
      // is not transient and is not swallowed: the account keeps pointing at the
      // player it already holds, so the next phone to sign in gets that one
      // back, and saying "Welcome" over that is the app confirming something it
      // did not do.
      if (user) {
        try {
          const link = await linkFn({ data: undefined });
          if (!link.ok) {
            toast.error(
              link.boundName
                ? `Claimed on this phone, but your account is already ${link.boundName} — sign out of the account first, or use a different one.`
                : "Claimed on this phone, but your account is already linked to another player — sign out of the account first, or use a different one.",
              { duration: 10_000 },
            );
            leave();
            return;
          }
        } catch {
          /* the claim stands; signing in again re-runs the adoption */
        }
      }

      toast.success(`Welcome, ${res.name}`, left ? { description: leftBehindSays() } : undefined);
      leave();
    } catch (err) {
      toast.error(errorMessage(err, "Could not claim"));
    } finally {
      setBusy(false);
    }
  }

  if (session) {
    return (
      <div className="card-bg min-h-[var(--page-min-h)]">
        <div className="mx-auto max-w-md px-page-x py-8">
          <BackArrow {...out} />
          <div className="space-y-5 text-center">
            <MascotPose pose="cheer" className="mx-auto w-[132px]" />
            <div>
              <div className="nf-mark text-mint">Signed in as</div>
              <h1 className="nf-title mt-1">{session.name ?? "Your player"}</h1>
            </div>
            <p className="text-meta text-muted-foreground">
              You can react to cards, post trash talk, and vote on league awards.
            </p>
            <div className="flex flex-col gap-2">
              <Link to="/players" className="nf-btn nf-btn-alt nf-btn-sm">
                Go to the vault
              </Link>
              <Button
                variant="secondary"
                size="sm"
                disabled={signingOut}
                onClick={async () => {
                  setSigningOut(true);
                  try {
                    // The account session too, when there is one. Dropping the
                    // member token alone silently reversed itself: useAccountSync
                    // is latched per user id and re-mints it on the next reload,
                    // so the control undid its own work.
                    if (user) await signOutAccount();
                    clearMemberToken();
                    tradeAsk.set(null);
                    toast.success(
                      user ? "Signed out of your account" : "Signed out on this device",
                    );
                  } catch (e) {
                    toast.error(errorMessage(e, "Could not sign out"));
                  } finally {
                    setSigningOut(false);
                  }
                }}
              >
                <LogOut className="mr-1.5 h-3.5 w-3.5" />
                {user ? "Sign out" : "Sign out on this device"}
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (door !== "code") {
    return (
      <div className="card-bg min-h-[var(--page-min-h)]">
        <div className="mx-auto max-w-lg px-page-x py-8">
          <PageHead title="Your collection" back={out} />
          <FrontDoor
            title="How do you collect?"
            asking={asking}
            next={next}
            onNamed={leave}
            className="mt-5"
          >
            Either way, the cards this phone has already collected come with you.
          </FrontDoor>
        </div>
      </div>
    );
  }

  return (
    <div className="card-bg min-h-[var(--page-min-h)]">
      <div className="mx-auto max-w-lg px-page-x py-8">
        <PageHead title="Claim your player" back={out} />
        {/* The old copy said "One time only — it sticks on this device", which
              is the opposite of what claimPlayer does: codes stay valid on
              purpose, because people get new phones and clear browsers. */}
        <p className="mt-2 text-meta text-muted-foreground">
          Pick your name and enter the code the commissioner gave you. It keeps working — use the
          same code on a new phone whenever you need to.
        </p>
        {asking && (
          <p className="mt-2 text-sm font-bold text-primary">
            You're asking for {asking}. Trade opens with that card once you're in.
          </p>
        )}

        <form onSubmit={submit} className="mt-7 space-y-6">
          <div>
            <Label className="mb-2 block text-label text-muted-foreground">Who are you?</Label>
            {roster.isLoading ? (
              <p className="text-meta text-muted-foreground">Loading roster…</p>
            ) : roster.isError && !roster.data ? (
              // The list IS the picker on this screen, which is what makes a
              // failed read worth its own branch here and not on the two other
              // screens that share this query — there the roster is a fallback
              // for a name, and a miss degrades to "Someone". Here it fell
              // through to an empty grid over a dead Claim button, which reads
              // as a league with nobody on it rather than a list that never
              // arrived. On the connection this app is used on that is the
              // common case, and it is the one with something to do about it.
              //
              // `&& !roster.data` is the same shape every spectator screen uses
              // (`error && !bundle`), and it earns its keep here rather than
              // being copied: a refetch that fails leaves the names it already
              // has, and a roster twelve people long does not go stale in a way
              // that stops a code working. Dropping a usable picker to say the
              // network wobbled would be this fix causing the bug it is for.
              <FeedError message={roster.error.message} onRetry={() => roster.refetch()} />
            ) : pickable.length === 0 ? (
              // Said out loud for the same reason: the branch above only helps
              // if the silent grid underneath it no longer means two things. With a
              // way to ask again, because the codes are a read of their own and one that
              // failed looks exactly like a league that has not handed any out.
              <div className="text-meta text-muted-foreground">
                <p>Nobody has a player code yet. Ask the commissioner for yours.</p>
                <button type="button" className="nf-textlink" onClick={() => void roster.refetch()}>
                  Check again
                </button>
              </div>
            ) : (
              // Two beside each other while each has room for a word of a name, and one a line
              // after that, which on a small phone is as soon as the text is set larger.
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(8.75rem,50%-0.25rem)),1fr))] gap-2">
                {pickable.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={chosen === p.id}
                    onClick={() => setSelected(p.id)}
                    className={cn(
                      "flex min-h-12 cursor-pointer items-center rounded-lg border px-3 py-2 text-left text-sm font-bold transition-colors",
                      chosen === p.id
                        ? "border-gold bg-gold/10 text-gold"
                        : "border-border-strong bg-card hover:border-violet",
                    )}
                  >
                    {/* All of it, however many lines that is: two names here can differ in
                        their last letters only, and this is the screen where somebody has
                        to find their own. The tick has its place from the start, so a name
                        does not break anew under the thumb that picked it. */}
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{p.name}</span>
                    <span className="ml-1 w-4 shrink-0">
                      {chosen === p.id && <Check aria-hidden className="h-4 w-4" />}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {pickable.length > 0 && (
              <p className="mt-2 text-meta text-muted-foreground">
                {/* A tick on every name somebody has used before read as twelve choices
                    already made, so that is a sentence now and the tick is the choice. */}
                {pickable.some((p) => p.claimed) &&
                  "A name that is in use on another phone still opens with its own code. "}
                Name not here? Ask the commissioner for a code.
              </p>
            )}
          </div>

          <div className="[container-type:inline-size]">
            <Label htmlFor="member-code" className="mb-2 block text-label text-muted-foreground">
              Your code
            </Label>
            <Input
              id="member-code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 12))}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              // Alphanumeric, so QWERTY is the right keyboard — but it should
              // offer the action key rather than make a thumb travel back past
              // it to the Claim button under the field.
              inputMode="text"
              enterKeyHint="go"
              placeholder="XXXXXX"
              // The one place wide tracking survives the §16 cap: a code is read
              // and typed character by character, and the gaps are what let a
              // thumb find its place in it.
              //
              // The size is stated twice on purpose. `Input` releases to
              // `pointer-fine:text-sm`, and a variant-prefixed utility outranks
              // an unprefixed one whatever the merge order, so a bare `text-2xl`
              // here would win on a phone and quietly lose to 14px on a mouse —
              // which is the one size this field cannot be, tracked this wide.
              //
              // And never larger than lets all six stand in the field at once: a letter and its
              // gap are one em, and the rest is the field's own edge.
              className="h-auto min-h-11 text-center font-mono text-[min(1.5rem,(100cqi-1.5rem-4px)/6.1)] tracking-[0.4em] pointer-fine:text-[min(1.5rem,(100cqi-1.5rem-4px)/6.1)]"
            />
          </div>

          <StaysOnPhone />

          {/* The screen's whole purpose, and until now the quietest thing on it —
              a stock Button under a glowing back link. The hero glow belongs
              here (§15: the strongest cyan goes to the one action that matters). */}
          <button
            type="submit"
            disabled={busy || !chosen || !code.trim()}
            className="nf-btn nf-btn-lg w-full"
          >
            {busy ? "Checking…" : "Claim"}
          </button>
        </form>

        <p className="mt-6 flex items-start gap-2 text-meta leading-relaxed text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/70" />
          No passwords and no email. Your code only proves which player you are, so the league can
          see who reacted and who voted.
        </p>

        {/* The other half of the trading gate: somebody sent here who is not on
            the roster has no code to type and needs the account route. */}
        <p className="mt-3 text-center text-meta text-muted-foreground">
          Not on the roster?{" "}
          <Link
            to="/auth"
            search={{ mode: "signup" as const, next }}
            state={throughDoor}
            className="inline-flex min-h-11 items-center font-bold text-primary underline active:opacity-70"
          >
            Collect as a friend
          </Link>
        </p>
      </div>
    </div>
  );
}

export default ClaimPage;
