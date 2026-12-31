import { useRef, type PointerEvent, type ReactNode } from "react";
import { Maximize2, Pencil } from "lucide-react";
import { MascotPose } from "@/components/brand/brand-art";
import { PrintImage } from "@/components/print-image";
import { useFocusBack } from "@/hooks/use-focus-back";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { useCardLabels } from "@/hooks/use-secret-collections";
import type { StageEditor } from "@/hooks/use-stage";
import type { ImageUrlSet } from "@/lib/media";
import { cn } from "@/lib/utils";

/** One held card, as the stage draws it, under the vault's favourite id. */
export type StageCard = {
  id: string;
  name: string;
  url: ImageUrlSet | string | null;
  /** The set it is filed in, null for none. Left out for a player, who is on the roster. */
  collection?: string | null;
  /** What a search finds it by besides its name and its set: the people on it, their team. */
  known?: readonly string[];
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
  line = "",
  late = null,
  onShow,
  onEdit,
  editing = false,
  onOpen,
  edited,
  className,
}: {
  cards: readonly StageCard[];
  title?: string;
  /** What their owner calls the three together, in the title's place. */
  line?: string;
  /** Some of what is pinned is not in `cards`: still on its way, or it could not be read. */
  late?: StageEditor["late"];
  /** All of them held up at once, with the rest of the app away. */
  onShow?: () => void;
  /** Choosing them. Left out while nothing is held and there is nothing to choose from. */
  onEdit?: () => void;
  /** Whether that sheet is up. The focus is back on its button once it is not. */
  editing?: boolean;
  /** One of them was picked up, to be looked at on its own. */
  onOpen: (id: string) => void;
  /** What was just changed on it, and the way back. */
  edited?: ReactNode;
  className?: string;
}) {
  const stage = useRef<HTMLElement>(null);
  const reduced = usePrefersReducedMotion();
  const labelOf = useCardLabels(cards);
  // On whichever of the three buttons is there by then: a save can fill the stage or clear it.
  const editButton = useFocusBack(editing);
  const own = cards.length > 1 ? line : "";

  // Every card that stands here is one of those. Room for them, or the reason: "an empty
  // stage" would be news to whoever filled it.
  if (cards.length === 0 && late === "loading") {
    return <div className={cn("nf-stage-waiting", className)} />;
  }
  if (cards.length === 0 && late === "failed") {
    return (
      <section className={cn("nf-stage-empty", className)} aria-label={title}>
        <MascotPose pose="cards" className="w-[104px]" />
        <div>
          <h2 className="nf-heading">Couldn't get your cards out</h2>
          <p className="mt-1 text-muted-foreground">They still have their places here.</p>
          {/* The sheet can ask for them again, and take one down by hand. */}
          {onEdit && (
            <button ref={editButton} type="button" onClick={onEdit} className="nf-textlink">
              Edit showcase
            </button>
          )}
          {edited}
        </div>
      </section>
    );
  }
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
            <button ref={editButton} type="button" onClick={onEdit} className="nf-textlink">
              Choose cards
            </button>
          )}
          {edited}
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
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
        <h2
          className={cn(
            "flex min-w-0 items-center gap-2 text-paper",
            // A line of their own wraps where it stands, beside the buttons, for as long as there
            // is room for its words there. After that the buttons go under it.
            own ? "flex-[1_1_7rem] text-label leading-tight font-bold" : "nf-mark",
          )}
        >
          <span aria-hidden className="text-base text-gold">
            ✦
          </span>
          {own ? <span className="min-w-0 [overflow-wrap:anywhere]">{own}</span> : title}
        </h2>
        <div className="-mr-2 ml-auto flex shrink-0">
          {onShow && (
            <button
              type="button"
              onClick={onShow}
              aria-haspopup="dialog"
              aria-label="Show your Showcase"
              className="nf-tool"
            >
              <Maximize2 aria-hidden className="h-3.5 w-3.5" />
              Show
            </button>
          )}
          {onEdit && (
            <button
              ref={editButton}
              type="button"
              onClick={onEdit}
              aria-label="Edit showcase"
              className="nf-tool"
            >
              <Pencil aria-hidden className="h-3.5 w-3.5" />
              Edit
            </button>
          )}
        </div>
      </div>
      <div className="nf-fan" data-count={cards.length}>
        {cards.map((card, i) => (
          <button
            key={card.id}
            type="button"
            onClick={() => onOpen(card.id)}
            aria-label={`Look at ${labelOf(card)}`}
            className={cn("nf-spot", `nf-spot-${i}`)}
            data-flight={card.id}
          >
            <PrintImage url={card.url} name={card.name} sizes="240px" />
            <i aria-hidden className="nf-spot-sheen" />
          </button>
        ))}
      </div>
      <div aria-hidden className="nf-plinth" />
      {edited}
    </section>
  );
}
