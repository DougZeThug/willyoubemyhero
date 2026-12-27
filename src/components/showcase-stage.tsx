import { useRef, type PointerEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Pencil } from "lucide-react";
import { MascotPose } from "@/components/brand/brand-art";
import { PrintImage } from "@/components/print-image";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import type { ImageUrlSet } from "@/lib/media";
import { cn } from "@/lib/utils";

/** One held card, as the stage draws it. A roster card has an address; a secret never does. */
export type StageCard = {
  id: string;
  name: string;
  url: ImageUrlSet | string | null;
} & ({ rosterId: string } | { onOpen: (el: HTMLElement) => void });

/**
 * Up to three cards under a light.
 *
 * The first thing the app shows is something you own, standing up, rather than a list of
 * what there is to do. The fan leans with a mouse and stays still for a thumb: a phone
 * already leans.
 */
export function ShowcaseStage({
  cards,
  title = "Showcase",
  canChoose,
  onEdit,
  className,
  empty,
}: {
  cards: readonly StageCard[];
  title?: string;
  /** Whether there is anything to choose from yet. */
  canChoose: boolean;
  onEdit?: () => void;
  className?: string;
  /** Said instead of the usual invitation, where the reason is another one. */
  empty?: ReactNode;
}) {
  const stage = useRef<HTMLElement>(null);
  const reduced = usePrefersReducedMotion();

  if (cards.length === 0) {
    return (
      empty ?? (
        <section className={cn("nf-stage-empty", className)} aria-label={title}>
          <MascotPose pose="cards" className="w-[104px]" />
          <div>
            <h2 className="nf-heading">Your first display</h2>
            <p className="mt-1 text-muted-foreground">Pin up to three cards here.</p>
            {canChoose && onEdit ? (
              <button type="button" onClick={onEdit} className="nf-textlink">
                Choose cards
              </button>
            ) : (
              <Link to="/players/pack" className="nf-textlink">
                Get a pack
              </Link>
            )}
          </div>
        </section>
      )
    );
  }

  // Written straight onto the element: a pointer move is no reason to render React.
  const look = (e: PointerEvent) => {
    const el = stage.current;
    if (!el || reduced || e.pointerType === "touch") return;
    const box = el.getBoundingClientRect();
    el.style.setProperty("--look", (((e.clientX - box.left) / box.width) * 2 - 1).toFixed(2));
  };

  return (
    <section
      ref={stage}
      aria-label={title}
      className={cn("nf-stage", className)}
      onPointerMove={look}
      onPointerLeave={() => stage.current?.style.setProperty("--look", "0")}
    >
      <div aria-hidden className="nf-beams" />
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h2 className="nf-mark flex items-center gap-2 text-paper">
          <span aria-hidden className="text-base text-gold">
            ✦
          </span>
          {title}
        </h2>
        {onEdit && (
          <button
            type="button"
            onClick={onEdit}
            aria-label="Edit showcase"
            className="-mr-2 inline-flex min-h-11 cursor-pointer items-center gap-1.5 px-2 text-label font-semibold text-muted-foreground hover:text-primary"
          >
            <Pencil aria-hidden className="h-3.5 w-3.5" />
            Edit
          </button>
        )}
      </div>
      <div className="nf-fan" data-count={cards.length}>
        {cards.map((card, i) => {
          const spot = cn("nf-spot", `nf-spot-${i}`);
          const face = (
            <>
              <PrintImage url={card.url} name={card.name} sizes="240px" />
              <i aria-hidden className="nf-spot-sheen" />
            </>
          );
          return "rosterId" in card ? (
            <Link
              key={card.id}
              to="/players/$id"
              params={{ id: card.rosterId }}
              search={{ view: 1 }}
              aria-label={`Look at ${card.name}`}
              className={spot}
              data-flight={card.id}
            >
              {face}
            </Link>
          ) : (
            <button
              key={card.id}
              type="button"
              onClick={(e) => card.onOpen(e.currentTarget)}
              aria-label={`Look at ${card.name}`}
              className={spot}
              data-flight={card.id}
            >
              {face}
            </button>
          );
        })}
      </div>
      <div aria-hidden className="nf-plinth" />
    </section>
  );
}
