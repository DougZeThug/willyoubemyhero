import { useState } from "react";
import { useBackStep } from "@/hooks/use-back-step";
import { useOffersIntroduction } from "@/hooks/use-can-play-introductions";
import { useIntroductionReplay } from "@/hooks/use-introduction-replay";
import { introFor, type Films, type SkipCue } from "@/hooks/use-pack-film";
import type { StandSlot } from "@/lib/stand-view";

/**
 * The introductions of a pack that is all turned over, to be played from its recap: seen, skipped
 * or never come, it makes no difference by then.
 *
 * Which card has one is read off the same two answers as everywhere else, every time, so an
 * address that came in late puts the button there and a card that has gone takes it away. Nothing
 * is fetched for it before it is pressed. It is a look at a card and not a reveal: nothing is
 * drawn, filed or counted by it.
 */
export function useRecapIntros(
  slots: readonly StandSlot[],
  revealed: readonly number[],
  of: Films,
  cue: SkipCue,
) {
  const offers = useOffersIntroduction();
  const { close, ...replay } = useIntroductionReplay("recap", false);
  const step = useBackStep("recapIntro", close);
  /** The one it was asked for, by its place: a card can be in a pack twice. */
  const [asked, setAsked] = useState<string | null>(null);
  const films = slots.map(({ slot }, i) => {
    const film = revealed.includes(i) ? introFor(slot, of) : null;
    return offers(film) ? film : null;
  });
  return {
    /** By slot, whether there is one to play. */
    playable: films.map((film) => film !== null),
    /** Call it in the tap itself, with the button that was tapped: it has the focus afterwards. */
    play: (index: number, button: HTMLButtonElement) => {
      const film = films[index];
      if (!film) return;
      setAsked(slots[index]!.place);
      replay.play(film, button);
      step.take();
    },
    replay: { ...replay, close: step.back },
    cue,
    /** The card whose film has the screen. */
    place: replay.playing ? asked : null,
  };
}
