import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The light a single card stands in, with the way to the next one either side of it.
 *
 * The glow is the card's own colour off `--tier`: mount it inside a `TierScope`, and give
 * that scope the locked tier for a card nobody has packed, or the room says what it hides.
 */
export function CardStage({
  children,
  prev,
  next,
  tools,
  className,
}: {
  children: ReactNode;
  prev?: { label: string; go: () => void };
  next?: { label: string; go: () => void };
  /** Under the card: turn it over, play it again. */
  tools?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("nf-studio", className)} aria-label="The card">
      <div aria-hidden className="nf-aura" />
      <div className="nf-studio-row">
        {prev && (
          <button
            type="button"
            className="nf-icon-btn nf-studio-prev"
            aria-label={prev.label}
            onClick={prev.go}
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        <div className="nf-studio-card">{children}</div>
        {next && (
          <button
            type="button"
            className="nf-icon-btn nf-studio-next"
            aria-label={next.label}
            onClick={next.go}
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>
      {tools && <div className="nf-turnbar">{tools}</div>}
    </section>
  );
}
