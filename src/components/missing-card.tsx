import { WishShortcut } from "./wishlist";
import { Link } from "@tanstack/react-router";
import { ArrowLeftRight, PackageOpen } from "lucide-react";
import { heldHead, nextPackLabel, type PackStep } from "@/lib/pack";
import { cn } from "@/lib/utils";

type Ask = { go: () => void; canTrade: boolean };

/**
 * What to say, and what there is to do, about a roster card nobody here has packed.
 *
 * The viewer and the card's own page both show it, so that they cannot answer differently.
 * It never says that a pack holds this card, because the deal is random, and it never offers
 * one that has been opened already: "Rip a pack to see this card" used to take somebody
 * back to the receipt they had just finished.
 */
export function MissingCard({
  roster,
  held,
  onRecheck,
  step,
  nextPackAt,
  now,
  ask,
  className,
}: {
  /** What is known: `missing` only once the collection has really answered. */
  roster?: string;
  held: "checking" | "unread" | "missing";
  onRecheck: () => void;
  step: PackStep;
  nextPackAt: string | null;
  now: number;
  /**
   * Asking somebody for it. Null while nobody holds one, "checking" until that is known: the
   * two buttons change places on the answer, and must not do it under a thumb.
   */
  ask: "checking" | null | Ask;
  className?: string;
}) {
  if (held === "checking") {
    return (
      <p role="status" className={cn("nf-story", className)}>
        Checking your binder…
      </p>
    );
  }
  if (held === "unread") {
    return (
      <div className={className}>
        <p className="nf-story">Couldn&apos;t check your binder just now.</p>
        <button type="button" onClick={onRecheck} className="nf-btn mt-4 w-full">
          Try again
        </button>
      </div>
    );
  }

  const settled = ask !== "checking" && step.kind !== "checking";
  const pack = PACK_ACTION[step.kind];
  const note =
    step.kind === "early"
      ? heldNote(step.opensAt)
      : step.kind === "none"
        ? "Nothing is in the packs right now."
        : null;
  return (
    <div className={className}>
      <p className="nf-story">
        You have not found this card yet. The art stays under wraps until you do.
      </p>
      {/* Its room is held while the answer is out, so the buttons do not push anything down. */}
      {!settled && <div className="mt-4 min-h-12" />}
      {settled && (pack || ask) && <Actions pack={pack} ask={ask} />}
      {settled && !pack && (
        <p className="mt-2 text-meta text-muted-foreground">
          {note ?? nextPackLabel(nextPackAt, now)}
        </p>
      )}
      {settled && roster && <WishShortcut roster={roster} />}
    </div>
  );
}

/** The pack's own button, while there is anything left in it. */
const PACK_ACTION: Partial<Record<PackStep["kind"], string>> = {
  open: "Open today's pack",
  finish: "Finish your pack",
};

/**
 * A trade is the only one of the two that brings this very card. It leads for whoever can make
 * one, and a pack leads for a guest, who would have to sign up first.
 */
function Actions({ pack, ask }: { pack: string | undefined; ask: Ask | null }) {
  const askLeads = ask !== null && (ask.canTrade || !pack);
  const askButton = ask && (
    <button type="button" onClick={ask.go} className={cn("nf-btn grow", !askLeads && "nf-btn-alt")}>
      <ArrowLeftRight aria-hidden className="h-4 w-4" />
      Ask for this card
    </button>
  );
  return (
    <div className="mt-4 flex min-h-12 flex-wrap gap-2">
      {askLeads && askButton}
      {pack && (
        <Link to="/players/pack" className={cn("nf-btn grow", askLeads && "nf-btn-alt")}>
          <PackageOpen aria-hidden className="h-4 w-4" />
          {pack}
        </Link>
      )}
      {!askLeads && askButton}
    </div>
  );
}

/** The whole of it in one line, where there is no heading. The one with a time says it all. */
function heldNote(opensAt: string | null): string {
  const { title, line } = heldHead(opensAt);
  return opensAt ? line : `${title}. ${line}`;
}
