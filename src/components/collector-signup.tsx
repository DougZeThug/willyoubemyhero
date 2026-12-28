import { useEffect, useId, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { createCollectorIdentity } from "@/lib/collector.functions";
import { clearMemberToken, setMemberToken, useMemberSession } from "@/lib/member-token";
import { useAuthUser } from "@/hooks/use-account";
import { clearGuestToken } from "@/lib/guest-token";
import { clearAccountHandoff } from "@/lib/account-handoff";
import {
  adoptLocalCollection,
  holdForAdoption,
  releaseAdoptionHold,
  snapshotLocalCollection,
} from "@/lib/adopt-collection";
import { leftBehindSays, StaysOnPhone } from "@/components/stays-on-phone";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/errors";
import { noteGuestClaim } from "@/lib/left-behind";
import { throughDoor } from "@/lib/way-out";

/**
 * The one-time name prompt for a signed-in person who is not on the roster.
 *
 * They can never claim a paper code, so until they name themselves their cards
 * are filed against the handset and no offer can reach them — the "they signed
 * in and I still can't trade with them" report. It used to live only on the
 * trading post, which is the one screen a new collector has no reason to open;
 * it now sits on the vault and the pack screen too, where they actually land.
 */
export function CollectorSignup({
  className,
  compact = false,
  next,
  onNamed,
}: {
  className?: string;
  /** Collapsed to one row until tapped; the pack screen's short viewport needs it. */
  compact?: boolean;
  /** Where they were headed, for the way across to the player code. */
  next?: string;
  onNamed?: () => void;
}) {
  const [open, setOpen] = useState(!compact);
  const formId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  // Only the tap that expands it moves focus. A form that is open from the first
  // render (the vault) must not steal it on mount.
  const expandedByTap = useRef(false);
  useEffect(() => {
    if (open && expandedByTap.current) inputRef.current?.focus();
  }, [open]);
  const qc = useQueryClient();
  const createFn = useServerFn(createCollectorIdentity);
  const { user } = useAuthUser();
  const [name, setName] = useState(() => suggestName(user?.email ?? null));
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const displayName = name.trim();
    if (displayName.length < 2 || busy) return;
    setBusy(true);
    try {
      // Snapshotted before the token lands, exactly as the claim page does: a
      // guest's base cards live only on this handset until they are adopted.
      const held = await snapshotLocalCollection();
      const res = await createFn({ data: { displayName } });
      // Before anything below can fail. The name exists by now, and the guest pass that proves who
      // they were is about to go: signing in again later could not say it any more.
      const left = res.guestIds.filter((guest) => noteGuestClaim(guest, res.participantId));
      clearGuestToken();
      clearAccountHandoff();
      // The claim screen's rule, which this door used to be the only one to
      // skip. `createCollector` reparents the guest's `pack_opens` rows but
      // mints no `card_copies` — this call is the only thing that files the
      // cards themselves — so a swallowed failure left the token on over a
      // server record that has never heard of them, and the next stats read
      // said "you own nothing" rather than "we don't know". `useMyCollection`
      // believes it and `forgetCards` deletes them. Today's cards come back on
      // a re-tear; an earlier league day's do not. So if the upload does not
      // stick, the token comes straight back off: no member, no reconciliation,
      // nothing pruned, and the next sign-in replays the whole handoff against
      // a store the prune has not been through.
      //
      // Held first for the tabs this one cannot see: see claim.tsx.
      await holdForAdoption(res.participantId, held);
      setMemberToken(res.token, res.name);
      try {
        await adoptLocalCollection(held);
      } catch {
        try {
          // One retry, because the usual failure here is a flaky first request
          // from a phone that has just woken up on garden wifi.
          await adoptLocalCollection(held);
        } catch {
          clearMemberToken();
          await releaseAdoptionHold(res.participantId, held);
          toast.error(
            "Named, but your cards couldn't be transferred — sign in again on a better connection.",
          );
          return;
        }
      }
      await qc.invalidateQueries();
      // After the refetch above, which is the one the hold is waiting on.
      void releaseAdoptionHold(res.participantId, held, qc).catch(() => {
        // The hold simply stays: keeping it costs nothing, letting go early loses the card.
      });
      const hello = `You're in, ${res.name}`;
      if (left.length > 0) toast.success(hello, { description: leftBehindSays() });
      else toast.success(hello);
      onNamed?.();
    } catch (err) {
      toast.error(errorMessage(err, "Could not set that up"));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div
        className={cn(
          "surface-panel flex items-center justify-between gap-2 rounded-xl border border-line py-1 pl-3 pr-1.5",
          className,
        )}
      >
        {/* The label step, so that at 320 its two lines are still no taller than the 44px
            button beside them. The full form below keeps its own larger title. */}
        <h2 className="min-w-0 text-label font-semibold text-primary">
          What should friends call you?
        </h2>
        <button
          type="button"
          aria-expanded={false}
          aria-controls={formId}
          onClick={() => {
            expandedByTap.current = true;
            setOpen(true);
          }}
          className="nf-btn nf-btn-alt nf-btn-sm min-h-11 shrink-0 px-4"
        >
          Add name
        </button>
      </div>
    );
  }

  return (
    <form
      id={formId}
      onSubmit={submit}
      className={cn("surface-panel rounded-xl border border-line p-4", className)}
    >
      <h2 className="text-sm font-semibold text-primary">What should friends call you?</h2>
      <p className="mt-1 text-meta text-muted-foreground">This name appears on your offers.</p>
      <input
        ref={inputRef}
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={32}
        placeholder="Your name"
        aria-label="Your name"
        className="mt-3 min-h-11 w-full rounded-md border border-border-strong bg-white/[0.03] px-3 py-2 text-base text-foreground outline-none focus:border-primary/60 pointer-fine:min-h-0 pointer-fine:text-sm"
      />
      <StaysOnPhone className="mt-3" />
      <button
        type="submit"
        disabled={busy || name.trim().length < 2}
        className="nf-btn nf-btn-alt nf-btn-sm mt-3 w-full disabled:opacity-50"
      >
        {busy ? "Saving…" : "Save my name"}
      </button>
      {/* A name here is a collection of its own, and it cannot be folded into a player
          afterwards. Somebody holding a code has to hear that before they type one. */}
      <p className="mt-1 text-center text-meta text-muted-foreground">
        On the roster?{" "}
        <Link
          to="/claim"
          state={throughDoor}
          search={{ with: "code", next }}
          className="nf-textlink"
        >
          Use your player code instead
        </Link>
      </p>
    </form>
  );
}

/**
 * Renders the prompt only for the case it fixes: signed in, no player yet.
 *
 * A member token means they are already reachable, and a signed-out guest gets
 * the ordinary claim flow — neither should see a name box.
 */
export function CollectorSignupGate({
  className,
  compact,
}: {
  className?: string;
  compact?: boolean;
}) {
  const { user, loading } = useAuthUser();
  const me = useMemberSession();
  if (loading || !user || me?.participantId) return null;
  return <CollectorSignup className={className} compact={compact} />;
}

/** "jane.doe@x.com" → "Jane Doe". A starting point they can overwrite. */
function suggestName(email: string | null): string {
  const local = (email ?? "").split("@")[0] ?? "";
  return local
    .replace(/[._-]+/g, " ")
    .replace(/\d+/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ")
    .slice(0, 32);
}
