import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { UserRoundCheck } from "lucide-react";
import { storageWorks } from "@/lib/device-store";
import { throughDoor } from "@/lib/way-out";

/**
 * The binder's title page: what this is, how much of it there is, and the controls that
 * change how it reads.
 *
 * Every value arrives as a prop. That is what keeps this a thing you can render in a test
 * with a bag of values, and it is also what stops a second copy of the collection queries
 * mounting behind the header of the screen that already holds them.
 */
export function VaultHero({
  summary,
  actions,
  children,
}: {
  /**
   * How many cards you hold, never out of how many. Null until the collection has
   * answered; it sits beside the title, so its arrival moves nothing.
   *
   * On a phone it is only read out. The line belongs to the three things that can be done
   * there, and the same count is on the pass, on You.
   */
  summary: string | null;
  /** Find, View and Sort. */
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="mb-1 wide:mb-3">
      <div className="@container">
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3">
            <h1 className="nf-title [--title-size:clamp(2.25rem,10vw,2.875rem)]">My Vault</h1>
            <p className="nf-mark text-muted-foreground max-wide:sr-only">{summary}</p>
          </div>
          {/* The last word ends where the page does. Large type needs that room for the words. */}
          <div className="-mr-2 flex @max-[17.5rem]:-ml-2 @max-[17.5rem]:mr-0 @max-[17.5rem]:flex-wrap">
            {actions}
          </div>
        </div>
      </div>
      {children}
    </header>
  );
}

/**
 * Whether this browser keeps anything at all, for a guest, whose cards are nowhere else.
 *
 * Asked by writing, because a browser that blocks storage still has the object and throws only
 * when something is put in it. Null until asked: the server has no storage to ask about.
 */
function useKeepsCards(): boolean | null {
  const [keeps, setKeeps] = useState<boolean | null>(null);
  useEffect(() => setKeeps(storageWorks()), []);
  return keeps;
}

/** The things that only matter to somebody who has not finished signing in. */
export function VaultNotices({
  isMember,
  signedIn = false,
  known = true,
  wasMember,
  syncError = null,
}: {
  isMember: boolean;
  /** Signed in with no name yet. The name box above this already asks for one. */
  signedIn?: boolean;
  /** See `identityKnown`. Until then nobody is told that they are a guest. */
  known?: boolean;
  wasMember: boolean;
  /**
   * Set when this device signed in but could not finish linking the account.
   * The message lived only on /auth, so anyone landing here from a deep link
   * saw an empty shelf and no reason for it.
   */
  syncError?: string | null;
}) {
  const keeps = useKeepsCards();
  // A browser that keeps nothing keeps no sign-in either, so there is no other answer to wait for.
  const unnamed = !isMember && !signedIn && (known || keeps === false);
  if (!unnamed && !syncError) return null;
  return (
    <div className="mb-1.5">
      {unnamed && !wasMember && <GuestLine keeps={keeps} />}
      {unnamed && wasMember && (
        <Link
          to="/claim"
          state={throughDoor}
          search={{ next: "/players" }}
          className="nf-slip hover:text-primary"
        >
          <UserRoundCheck aria-hidden className="h-[18px] w-[18px] shrink-0 text-violet" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Get your cards back</span>
            <span className="block text-label text-muted-foreground">
              Your cards are under your name, not on this phone. Sign in or use your player code.
            </span>
          </span>
        </Link>
      )}
      {/* The shelf is empty for a reason, and the reason has an action. */}
      {syncError && (
        <p className="mt-2 text-label text-muted-foreground">
          {syncError}{" "}
          <Link
            to="/auth"
            state={throughDoor}
            // The hit area is a pseudo-element, so the 44px target does not inflate
            // the paragraph's line box the way min-h-11 on an inline link did.
            className="relative font-bold text-primary before:absolute before:-inset-x-1 before:-inset-y-4 before:content-[''] hover:underline"
          >
            Try again
          </Link>
        </p>
      )}
    </div>
  );
}

/**
 * Where a guest's cards are, and the one thing to do about it.
 *
 * A line and not a box: it is true on every visit until they sign in, and a box said it louder
 * than the cards it was about.
 */
function GuestLine({ keeps }: { keeps: boolean | null }) {
  // No way on from here: signing in needs the same storage, and would fail a screen later.
  if (keeps === false) {
    return (
      <p role="status" className="nf-guest-line">
        Guest · Not saved. This browser blocks storage, so your cards may not be here next time.
        Open the app in another browser to keep them.
      </p>
    );
  }
  return (
    <Link
      to="/claim"
      state={throughDoor}
      search={{ next: "/players" }}
      className="nf-guest-line hover:text-primary"
    >
      <span>Guest · Saved on this device only</span>
      <b>
        Save <span className="sr-only">your collection</span>
      </b>
    </Link>
  );
}
