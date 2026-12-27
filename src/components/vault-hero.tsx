import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { UserRoundCheck, UserRoundPlus } from "lucide-react";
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
   */
  summary: string | null;
  /** Search and the reading settings. */
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="mb-3">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3">
          <h1 className="nf-title text-[clamp(2.25rem,10vw,2.875rem)]">My Vault</h1>
          <p className="nf-mark text-muted-foreground">{summary}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      </div>
      {children}
    </header>
  );
}

/** The three things that only matter to somebody who has not finished signing in. */
export function VaultNotices({
  isMember,
  signedIn = false,
  wasMember,
  syncError = null,
}: {
  isMember: boolean;
  /** Signed in with no name yet. The name box above this already asks for one. */
  signedIn?: boolean;
  wasMember: boolean;
  /**
   * Set when this device signed in but could not finish linking the account.
   * The message lived only on /auth, so anyone landing here from a deep link
   * saw an empty shelf and no reason for it.
   */
  syncError?: string | null;
}) {
  const unnamed = !isMember && !signedIn;
  if (!unnamed && !syncError) return null;
  return (
    <div className="mb-5">
      {unnamed && (
        <Link
          to="/claim"
          state={throughDoor}
          search={{ next: "/players" }}
          className="nf-slip hover:text-primary"
        >
          {wasMember ? (
            <UserRoundCheck aria-hidden className="h-[18px] w-[18px] shrink-0 text-violet" />
          ) : (
            <UserRoundPlus aria-hidden className="h-[18px] w-[18px] shrink-0 text-violet" />
          )}
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">
              {wasMember ? "Get your cards back" : "Save your collection"}
            </span>
            <span className="block text-label text-muted-foreground">
              {wasMember
                ? "Your cards are under your name, not on this phone. Sign in or use your player code."
                : "With an account or a player code, your cards follow you to any phone."}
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
