import { useEffect, useRef, useState } from "react";
import { cardAudio } from "@/lib/card-sfx";

type Playing = {
  /** Whose page it was started from. */
  id: string;
  url: string;
  audio: AudioContext | null;
  /** Goes up with every "Play again", so that each one starts from nothing. */
  count: number;
};

/**
 * One player page's replay of the introduction: whether it is up, and the page under it.
 *
 * `covered` is the page's own question, answered here for both things that can lie over
 * it, so that the two never disagree about what the page underneath must stop doing.
 */
export function useIntroductionReplay(id: string, viewing: boolean) {
  const [started, setStarted] = useState<Playing | null>(null);
  // The chevrons change the player without unmounting the page.
  const playing = started?.id === id ? started : null;
  const open = playing !== null;

  // By hand. The page goes inert as this opens, which takes the focus off the chip before
  // useModalSurface can note where it was.
  const chipRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) chipRef.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);

  /** From a tap only: that is when Safari lets a sound begin. */
  const play = (url: string) => {
    const audio = cardAudio();
    setStarted((was) => ({ id, url, audio, count: (was?.count ?? 0) + 1 }));
  };

  return { playing, covered: viewing || open, chipRef, play, close: () => setStarted(null) };
}
