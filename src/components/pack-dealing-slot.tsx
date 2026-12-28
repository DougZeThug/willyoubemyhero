import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { PackCardBack } from "@/components/pack-card-back";
import { PackLight } from "@/components/pack-light";
import { leagueTime } from "@/lib/league-day";
import { heldHead } from "@/lib/pack";
import type { ImageUrlSet } from "@/lib/media";

/** How long the dealing slot stays wordless before it says the signal is slow. */
const SLOW_SIGNAL_MS = 3_000;

/**
 * Words for the dealing slot once it has been bare too long.
 *
 * Mounted only while the slot is, so its clock starts with the wait and a retry
 * (which swaps the slot out for the retry card and back) starts it over. It
 * never touches the request or its timeout: it only says the wait is not a
 * lost pack.
 */
export function SlowSignal({ says = "Slow signal — it's yours either way" }: { says?: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), SLOW_SIGNAL_MS);
    return () => clearTimeout(t);
  }, []);
  if (!slow) return null;
  return (
    <p role="status" className="px-4 text-center text-meta font-semibold text-muted-foreground">
      {says}
    </p>
  );
}

/**
 * The wrapper is off and the cards are still on their way — or the server could
 * not deal any. Never a toast: a toast announces the pack to whoever is glancing
 * at the phone over your shoulder.
 */
export function PackDealingSlot({
  state,
  again = false,
  early = false,
  opensAt = null,
  art,
  onRetry,
}: {
  state: "idle" | "pending" | "failed" | "unavailable";
  /** Back in a pack they were halfway through. It was dealt before, and is not dealt twice. */
  again?: boolean;
  /** Torn before a special pack was ready, on a phone that had not heard. */
  early?: boolean;
  /** When it will be, if anybody can say. */
  opensAt?: string | null;
  art: ImageUrlSet | null;
  onRetry: () => void;
}) {
  const title =
    state === "failed"
      ? "No signal"
      : state === "unavailable"
        ? !early
          ? "Nothing to deal today"
          : opensAt
            ? `Opens at ${leagueTime(opensAt)}`
            : heldHead(null).title
        : again
          ? "Getting your cards…"
          : "Dealing…";
  return (
    <div className="nf-pack-scene">
      <div className="nf-pack-head" data-long>
        <h1 className="nf-title">{title}</h1>
        {state === "failed" && (
          <p className="mt-1.5 text-sm text-muted-foreground">Today&apos;s pack is still yours.</p>
        )}
        {state === "unavailable" && early && (
          <p className="mt-1.5 text-sm text-muted-foreground">
            {opensAt
              ? "You're early. Your pack is still sealed, and comes back by itself."
              : heldHead(null).line}
          </p>
        )}
      </div>
      <PackLight />
      {/* The back of a card, in the place the first one will stand. */}
      <div
        className="nf-pack-here relative aspect-[5/7] w-(--pk-card) overflow-hidden rounded-xl"
        data-testid={state === "failed" || state === "unavailable" ? undefined : "pack-dealing"}
      >
        <PackCardBack art={art} />
        {/* Out of the light, for a day with nothing in it. Shade and not opacity, or the
            room would show through the card. */}
        {state === "unavailable" && <div aria-hidden className="absolute inset-0 bg-ink/70" />}
        {(state === "idle" || state === "pending") && (
          <div aria-hidden className="pack-seal-wait absolute inset-0" />
        )}
      </div>
      <div className="nf-pack-foot pt-2">
        {state === "failed" ? (
          <button
            type="button"
            onClick={onRetry}
            data-testid="pack-retry"
            className="nf-btn nf-btn-lg w-full"
          >
            Try again
          </button>
        ) : state === "unavailable" ? (
          <Link to="/players" activeOptions={{ exact: true }} className="nf-btn nf-btn-lg w-full">
            See my Vault <ArrowRight aria-hidden className="h-5 w-5" />
          </Link>
        ) : (
          <SlowSignal />
        )}
      </div>
    </div>
  );
}
