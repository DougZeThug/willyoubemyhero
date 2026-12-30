import { useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import { Minus, RotateCcw, ZoomIn } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCardZoom } from "@/hooks/use-card-zoom";
import { useSwipeScroll } from "@/hooks/use-swipe-scroll";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";

/** What one press of a zoom button does. */
const STEP = 1.5;

/**
 * The magnifier a single full-size card sits in.
 *
 * A card on a phone is the size of a card on a phone, and the back of one is a
 * stat block set in 9px type. This wraps the card rather than living inside it:
 * HoloCard's job is the tilt and the foil, and the two gesture models would fight
 * each other in one component. At 1x the frame stays out of the way entirely
 * except for reading the gesture; above 1x it owns the pointer and the card's own
 * tilt is switched off by the caller.
 *
 * Taps are handled here too, not by the card. Otherwise the first half of a
 * double tap would flip the card on its way to zooming in.
 */
export function ZoomPanFrame({
  subject,
  children,
  onSwipe,
  onVerticalSwipe,
  onTap,
  allowPageScroll = false,
  scrolls,
  tools,
  crowded = false,
  note,
  foot,
  hint,
  className,
}: {
  /** Which card this is. The next one starts whole, however closely the last was looked at. */
  subject: string;
  /** Rendered with the live zoom, so the card can drop its tilt while magnified. */
  children: (state: { zoom: number; zoomed: boolean }) => ReactNode;
  onSwipe?: (dir: -1 | 1) => void;
  /**
   * A throw up or down (-1 / 1), for a caller that has somewhere to send one.
   * There is no button for it here: the caller has its own way out and its own way on.
   */
  onVerticalSwipe?: (dir: -1 | 1) => void;
  onTap?: () => void;
  /**
   * The frame is on a scrolling page rather than in a full-screen viewer, so at
   * 1x the vertical axis belongs to the browser. Without this the card is a
   * dead zone the page cannot be scrolled from — which on a phone is most of
   * the screen. Above 1x the frame takes both axes back, because then a drag is
   * a pan of the magnified card.
   */
  allowPageScroll?: boolean;
  /**
   * The same for a viewer that scrolls, named by its selector. The card is what somebody opened it
   * for, so a finger that rests on it first still has the whole of it (use-swipe-scroll.ts).
   */
  scrolls?: string;
  /** What else can be done to the card, beside the zoom. Away while it is magnified. */
  tools?: ReactNode;
  /** There are so many of those that on a phone the lens has to do without its word. */
  crowded?: boolean;
  /** Between the card and its buttons, and staying put when they do not. */
  note?: ReactNode;
  /** Under the buttons. Out of sight while the card is magnified, and keeping its room. */
  foot?: ReactNode;
  hint?: string;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const zoomer = useCardZoom({ onSwipe, onVerticalSwipe, onTap });
  const { zoom, zoomed, reset, forget, contentRef } = zoomer;
  useSwipeScroll(zoomer.frameRef, scrolls);

  // The ways back to 1x take themselves off the bar, and the keyboard's place with them. Caught
  // once they have gone and not before: from all the way in, "Zoom in" is refusing focus until
  // the zoom has let go.
  const bar = useRef<HTMLDivElement>(null);
  const zoomIn = useRef<HTMLButtonElement>(null);
  const onBar = useRef(false);
  const keepFocus = () => {
    onBar.current = !!bar.current?.contains(document.activeElement);
  };
  useLayoutEffect(() => {
    if (zoomed || !onBar.current) return;
    onBar.current = false;
    // Only a place that was lost. They may have moved on by themselves since.
    if (document.activeElement === document.body) zoomIn.current?.focus();
  }, [zoomed]);

  const shown = useRef(subject);
  useLayoutEffect(() => {
    if (shown.current === subject) return;
    shown.current = subject;
    // A tap waits a moment for the second half of a double tap, and is about the card it was on.
    forget();
    if (!zoomed) return;
    keepFocus();
    reset();
    // Read back at once, while there is no transition on it yet: the new card is whole from
    // its first frame, instead of shrinking down out of somebody else's close-up.
    contentRef.current?.getBoundingClientRect();
  }, [subject, zoomed, reset, forget, contentRef]);

  return (
    <div className={className}>
      <div
        ref={zoomer.frameRef}
        {...zoomer.handlers}
        // Clipped only while magnified. At rest a card that leans reaches past its own
        // box, and a frame that cut it off would square its corners.
        className={cn("relative rounded-xl", zoomed && "overflow-hidden")}
        // Claimed outright: a pinch that the browser turns into a page zoom is
        // gone for good, and touch-action is read once at gesture start. On a
        // scrolling page the 1x state gives the vertical axis back, or the card
        // is a hole the page cannot be scrolled from; a two-finger pinch is
        // still ours under pan-y, and the moment we are magnified we take both
        // axes because every drag is then a pan.
        style={{ touchAction: (allowPageScroll || scrolls) && !zoomed ? "pan-y" : "none" }}
      >
        <div
          ref={contentRef}
          className={cn(!reduced && !zoomed && "transition-transform duration-200 ease-out")}
          style={{ transformOrigin: "0 0", willChange: "transform" }}
        >
          {children({ zoom, zoomed })}
        </div>
      </div>

      {note}

      <div ref={bar} className="nf-turnbar">
        {!zoomed && tools}
        {zoomed && (
          <>
            <FrameButton
              label="Zoom out"
              onClick={() => {
                keepFocus();
                zoomer.zoomBy(1 / STEP);
              }}
            >
              <Minus aria-hidden className="h-[18px] w-[18px]" />
            </FrameButton>
            <FrameButton
              label="Reset zoom"
              onClick={() => {
                keepFocus();
                reset();
              }}
            >
              <RotateCcw aria-hidden className="h-[18px] w-[18px]" />
            </FrameButton>
          </>
        )}
        <FrameButton
          ref={zoomIn}
          label="Zoom in"
          onClick={() => zoomer.zoomBy(STEP)}
          disabled={!zoomer.canZoomIn}
        >
          <ZoomIn aria-hidden className="h-[18px] w-[18px]" />
          {!zoomed && (
            <span className={crowded ? "max-[479px]:sr-only" : "max-[379px]:sr-only"}>Zoom</span>
          )}
        </FrameButton>
      </div>

      {foot && <div className={cn(zoomed && "invisible")}>{foot}</div>}

      {hint && !zoomed && (
        <p className="mt-0.5 text-center text-meta text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

function FrameButton({
  label,
  onClick,
  disabled,
  children,
  ref,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="nf-turn"
    >
      {children}
    </button>
  );
}
