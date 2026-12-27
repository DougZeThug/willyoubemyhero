import { useRef, type PointerEvent } from "react";
import { Pencil } from "lucide-react";
import { MascotPose } from "@/components/brand/brand-art";
import { PrintImage } from "@/components/print-image";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import type { ImageUrlSet } from "@/lib/media";
import { cn } from "@/lib/utils";

/** One held card, as the stage draws it, under the vault's favourite id. */
export type StageCard = {
  id: string;
  name: string;
  url: ImageUrlSet | string | null;
};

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
  onEdit,
  onOpen,
  className,
}: {
  cards: readonly StageCard[];
  title?: string;
  /** Choosing them. Left out while nothing is held and there is nothing to choose from. */
  onEdit?: () => void;
  /** One of them was picked up, to be looked at on its own. */
  onOpen: (id: string) => void;
  className?: string;
}) {
  const stage = useRef<HTMLElement>(null);
  const reduced = usePrefersReducedMotion();

  if (cards.length === 0) {
    return (
      <section className={cn("nf-stage-empty", className)} aria-label={title}>
        <MascotPose pose="cards" className="w-[104px]" />
        <div>
          <h2 className="nf-heading">{onEdit ? "An empty stage" : "Nothing to show yet"}</h2>
          <p className="mt-1 text-muted-foreground">
            {onEdit ? "Up to three of your cards stand here." : "Your first cards will stand here."}
          </p>
          {onEdit && (
            <button type="button" onClick={onEdit} className="nf-textlink">
              Choose cards
            </button>
          )}
        </div>
      </section>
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
        {cards.map((card, i) => (
          <button
            key={card.id}
            type="button"
            onClick={() => onOpen(card.id)}
            aria-label={`Look at ${card.name}`}
            className={cn("nf-spot", `nf-spot-${i}`)}
            data-flight={card.id}
          >
            <PrintImage url={card.url} name={card.name} sizes="240px" />
            <i aria-hidden className="nf-spot-sheen" />
          </button>
        ))}
      </div>
      <div aria-hidden className="nf-plinth" />
    </section>
  );
}
