import type { CSSProperties, ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronDown } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * One rolled-up shelf on the vault, with the controls to move it.
 *
 * A sibling to AdminSection rather than a setting on it. That component is
 * deliberately open-on-desktop — `md:pointer-events-none` on the trigger and
 * `forceMount` so CSS alone can hide the body below `md` — because five admin
 * panels only trap scrolling on a phone. Here the whole point is a page you can
 * skim at any width, so this one closes everywhere, and no `forceMount`: a shut
 * shelf drops its HoloCards, and each of those is running a tilt.
 */
export function VaultSection({
  title,
  meta,
  accent,
  open,
  onOpenChange,
  canMoveUp,
  canMoveDown,
  onMove,
  rearranging = false,
  heldOpen = false,
  action,
  children,
}: {
  title: string;
  /** The count at the end of the divider, e.g. how many of this set you hold. */
  meta?: ReactNode;
  /** The set's own colour, on a secret shelf. The roster and your own shelves have none. */
  accent?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (delta: -1 | 1) => void;
  /**
   * Reorder mode. The move arrows only exist while it is on, and the header
   * stops toggling — two targets a thumb-width apart is the mistap this mode
   * exists to remove.
   */
  rearranging?: boolean;
  /**
   * Open because of a search and not because its owner opened it, so the header does not
   * toggle. It would change what is stored with nothing to see for it, and the shelf would
   * be found the other way round once the search was gone.
   */
  heldOpen?: boolean;
  /**
   * One control belonging to this shelf, drawn in its header.
   *
   * The roster's "Sort & filter" chip, and only ever a sibling of the trigger —
   * nested, every tap on it would roll the shelf up as well, which is the same
   * lesson the move buttons below learned.
   */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} asChild>
      <section
        className="nf-shelf"
        style={accent ? ({ "--set-accent": accent } as CSSProperties) : undefined}
        data-themed={accent ? "" : undefined}
      >
        {/* The move buttons are siblings of the trigger, never inside it: nested,
            every tap to reorder would also roll the shelf up or down. */}
        <div className="@container flex items-center">
          <CollapsibleTrigger
            disabled={rearranging || heldOpen}
            className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 text-left active:opacity-70 disabled:cursor-default @max-[14rem]:flex-wrap"
          >
            {/* A line of its own once the type is large, or the count beside it leaves the name
                a column it can only break inside its words to fit. */}
            <h2 className="nf-heading flex min-w-0 items-center gap-2 @max-[14rem]:w-full">
              {/* The set's colour as a tab on the divider. The name stays paper, so a
                  dark set colour never has to be read as type. */}
              {accent && <span aria-hidden className="nf-shelf-tab" />}
              {/* A set is named by whoever made it, and the end of a long name is often the part
                  that tells two of them apart. Two lines on most phones, three on a narrow one. */}
              <span className="line-clamp-3 text-balance break-words">{title}</span>
            </h2>
            <ChevronDown
              aria-hidden
              className={cn(
                "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200",
                !open && "-rotate-90",
                (rearranging || heldOpen) && "opacity-30",
              )}
            />
            <span aria-hidden className="nf-shelf-rule" />
            {meta != null && (
              <span className={cn("nf-mark shrink-0", accent ? "text-violet" : "text-mint")}>
                {meta}
              </span>
            )}
          </CollapsibleTrigger>

          {action}

          {rearranging && (
            // A divider and real space, so the arrows read as their own control
            // group rather than as more header.
            <div className="ml-3 flex shrink-0 items-center gap-0.5 border-l border-white/10 pl-2">
              <MoveButton label={`Move ${title} up`} enabled={canMoveUp} onMove={() => onMove(-1)}>
                <ArrowUp className="h-3.5 w-3.5" />
              </MoveButton>
              <MoveButton
                label={`Move ${title} down`}
                enabled={canMoveDown}
                onMove={() => onMove(1)}
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </MoveButton>
            </div>
          )}
        </div>
        <CollapsibleContent data-shelf className="nf-shelf-body">
          {children}
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

/** A shelf that is on its way and has no name yet: room for it, and nothing to read. */
export function ShelfWaiting({ children }: { children: ReactNode }) {
  return (
    <section aria-hidden className="nf-shelf" data-testid="shelf-waiting">
      <div className="flex min-h-11 items-center gap-2">
        <Skeleton className="skeleton-sweep h-5 w-40 animate-none rounded" />
        <span className="nf-shelf-rule" />
      </div>
      <div className="nf-shelf-body">{children}</div>
    </section>
  );
}

function MoveButton({
  label,
  enabled,
  onMove,
  children,
}: {
  label: string;
  enabled: boolean;
  onMove: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      // aria-disabled and a dead handler rather than `disabled`. A real disabled
      // lands on the button the moment its section reaches an end — which is the
      // button you just pressed — and a disabled button hands focus back to
      // <body>, so a keyboard user loses their place mid-rearrange.
      aria-disabled={enabled ? undefined : true}
      onClick={() => enabled && onMove()}
      className={cn(
        "flex h-11 w-11 shrink-0 items-center justify-center rounded transition-colors sm:h-8 sm:w-8",
        enabled
          ? "text-muted-foreground hover:bg-white/5 hover:text-primary"
          : "text-muted-foreground/25",
      )}
    >
      {children}
    </button>
  );
}
