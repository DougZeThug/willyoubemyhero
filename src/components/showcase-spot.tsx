import { useEffect, useRef } from "react";
import { Pin } from "lucide-react";
import type { DisplayPin } from "@/hooks/use-display-pin";

/**
 * Whether this card stands in the Showcase, and the way in or out.
 *
 * In it, that is a state and reads as one: a quiet line with its own Remove. It used to be the
 * same wide gold button as the way in, lit, which looked like the next thing to do and took
 * the card down when somebody did it.
 */
export function ShowcaseSpot({
  display,
  id,
  name,
}: {
  display: DisplayPin;
  /** The card's favourite id, which is what the Showcase knows it by. */
  id: string;
  name: string;
}) {
  const on = display.isOn(id);
  // Pressing either one puts the other in its place. The focus goes along, or a keyboard and a
  // screen reader are thrown back to the top of the page by their own press.
  const button = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (pressed.current) button.current?.focus({ preventScroll: true });
    pressed.current = false;
  }, [on]);
  const press = () => {
    pressed.current = true;
    display.toggle(id, name);
  };

  if (on) {
    return (
      <p className="nf-staged">
        <Pin aria-hidden className="h-4 w-4 shrink-0" fill="currentColor" />
        <span className="min-w-0 flex-1">In your Showcase</span>
        <button
          key="out"
          ref={button}
          type="button"
          disabled={!display.ready}
          onClick={press}
          aria-label={`Remove ${name} from your Showcase`}
          className="nf-turn -mr-2.5"
        >
          Remove
        </button>
      </p>
    );
  }
  return (
    <button
      key="in"
      ref={button}
      type="button"
      disabled={!display.ready}
      onClick={press}
      className="nf-btn grow"
    >
      <Pin aria-hidden className="h-4 w-4" />
      Add to Showcase
    </button>
  );
}
