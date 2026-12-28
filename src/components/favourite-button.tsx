import { Star } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Pin one card to the top of the vault.
 *
 * It sits over a card that is itself a link or a tap target, so it stops the
 * event dead rather than relying on where it happens to be mounted. The roster
 * tile wraps its whole body in a <Link>, and a star that navigated to the player
 * page every time somebody pinned a card would be the entire feature broken.
 *
 * aria-pressed rather than two different buttons, so a screen reader announces
 * the state change on the control the user just operated instead of it silently
 * becoming a different control.
 */
export function FavouriteButton({
  name,
  on,
  onToggle,
  className,
}: {
  /** The card's name, so the label says which card this pins. */
  name: string;
  on: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? `Remove ${name} from your favorites` : `Add ${name} to your favorites`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
      // 44x44 of tappable area (§18), but the disc stays 36: a full-size disc
      // covers a third of a tile at 320px, and the thing that was wrong here was
      // the hit box, not the badge. In px, because it stands on a picture that doesn't grow with
      // the type.
      className={cn(
        "flex h-[44px] w-[44px] items-center justify-center active:scale-90",
        className,
      )}
    >
      <span
        className={cn(
          "nf-star flex h-[36px] w-[36px] items-center justify-center rounded-full border transition-colors",
          on
            ? "border-primary/60 bg-background/85 text-primary"
            : // Dimmed rather than hidden-until-hover: hover does not exist on the
              // phone this is played on, and a control you cannot find is not one.
              "border-border-strong bg-background/70 text-foreground hover:border-primary/50 hover:text-primary",
        )}
      >
        <Star className="h-[16px] w-[16px]" fill={on ? "currentColor" : "none"} aria-hidden />
      </span>
    </button>
  );
}
