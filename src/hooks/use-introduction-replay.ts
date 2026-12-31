import { useEffect, useRef, useState } from "react";
import { cardAudio } from "@/lib/card-sfx";

type Playing = {
  /** The card it was started on. */
  id: string;
  url: string;
  audio: AudioContext | null;
  /** Goes up with every "Play again", so that each one starts from nothing. */
  count: number;
};

/**
 * One card's replay of its introduction, for a page or a viewer that shows one card at a
 * time: whether it is up, and what is under it.
 *
 * `covered` is the page's own question, answered here for both things that can lie over
 * it, so that the two never disagree about what the page underneath must stop doing.
 */
export function useIntroductionReplay(id: string, viewing: boolean) {
  const [started, setStarted] = useState<Playing | null>(null);
  // The chevrons change the player without unmounting the page, and the vault steps from
  // card to card. Forgotten and not only hidden, or coming back would start it by itself.
  if (started && started.id !== id) setStarted(null);
  const playing = started?.id === id ? started : null;
  const open = playing !== null;

  // By hand. The page goes inert as this opens, which takes the focus off the chip before
  // useModalSurface can note where it was.
  const chipRef = useRef<HTMLButtonElement>(null);
  /** What that button stands in. The first one there is the card's own: look at it, or turn it. */
  const besideRef = useRef<Element | null>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) {
      // Gone, once the browser has said that it can never play this film. The card is still there.
      const chip = chipRef.current?.isConnected ? chipRef.current : null;
      const back = chip ?? besideRef.current?.querySelector("button");
      back?.focus({ preventScroll: true });
    }
    wasOpen.current = open;
  }, [open]);

  /**
   * From a tap only: that is when Safari lets a sound begin. A page with several buttons for it
   * says which was pressed, since Safari does not focus one on a tap.
   */
  const play = (url: string, from?: HTMLButtonElement) => {
    if (from) chipRef.current = from;
    besideRef.current = chipRef.current?.parentElement ?? besideRef.current;
    const audio = cardAudio();
    setStarted((was) => ({ id, url, audio, count: (was?.count ?? 0) + 1 }));
  };

  return { playing, covered: viewing || open, chipRef, play, close: () => setStarted(null) };
}
