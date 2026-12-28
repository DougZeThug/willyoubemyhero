import { Link } from "@tanstack/react-router";
import { Gem } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * What you have, as a tappable pill.
 *
 * Renders nothing at all until the balance is known, rather than a zero. A "0"
 * that turns into "140" a frame later reads as having just lost something, and
 * the vault already has three counters that wait for their real number for the
 * same reason.
 *
 * Zero itself IS shown once it is known — a member with no dust needs to see the
 * thing exists before they can want any.
 */
export function DustChip({
  balance,
  to,
  className,
}: {
  balance: number | undefined;
  /**
   * Where tapping it goes. Omitted, the chip is a plain read-out.
   *
   * A Link rather than the button-and-callback this used to take: the shop is a
   * screen now, and a button that navigates gives up middle-click, long-press
   * and "open in new tab" for nothing.
   */
  to?: string;
  className?: string;
}) {
  if (balance == null) return null;
  const label = `${balance.toLocaleString()} dust`;
  const body = (
    <>
      <Gem className="h-[18px] w-[18px] fill-mint/25 text-mint" aria-hidden />
      <span className="text-sm font-bold tabular-nums">{balance.toLocaleString()}</span>
      <span className="sr-only"> dust</span>
    </>
  );
  const base = "inline-flex items-center gap-1.5 rounded-full px-1.5 py-1.5 text-paper";

  if (!to) {
    return (
      <span className={cn(base, className)} aria-label={label}>
        {body}
      </span>
    );
  }
  return (
    <Link
      to={to}
      aria-label={`${label} — open the Market`}
      className={cn(
        base,
        // A real 44px target: this sits next to a heading in a garden, held in
        // one hand, and the pill itself is only 28px tall.
        "min-h-[44px] transition-colors hover:text-primary",
        className,
      )}
    >
      {body}
    </Link>
  );
}
