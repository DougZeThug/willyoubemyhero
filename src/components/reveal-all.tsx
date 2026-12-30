import { useId } from "react";
import { useCanPlayIntroductions } from "@/hooks/use-can-play-introductions";
import { savesData } from "@/lib/intro-films";
import { FILMS_AT_FIRST_PULL } from "@/lib/introductions";
import { cn } from "@/lib/utils";

/**
 * Turns the rest of the pack over, and says what that costs.
 *
 * The line under it goes by the phone and never by the cards. Said only over cards that have an
 * introduction to play, it would be gone over a pack of spares, and somebody would know that
 * before the first of them was turned.
 */
export function RevealAll({
  onPress,
  disabled,
  done,
}: {
  onPress: () => void;
  disabled: boolean;
  /** Nothing is left for it to turn. */
  done: boolean;
}) {
  const note = useId();
  const plays = useCanPlayIntroductions() && FILMS_AT_FIRST_PULL && !savesData();
  return (
    // Its place is kept once it is done: the button above it is the one being pressed.
    <div className={cn("grid justify-items-center", done && "invisible")}>
      <button
        type="button"
        onClick={onPress}
        disabled={disabled}
        aria-describedby={plays ? note : undefined}
        // Full-strength words at a single opacity step: this is off for the whole
        // automatic run, and has to be readable in a garden for all of it.
        className="nf-btn nf-btn-ghost nf-btn-sm disabled:opacity-55"
      >
        Reveal all
      </button>
      {plays && (
        <p id={note} className="nf-pack-cost">
          Skips intros
        </p>
      )}
    </div>
  );
}
