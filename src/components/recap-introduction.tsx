import { useEffect } from "react";
import type { ViewerCard } from "@/components/card-viewer";
import { IntroductionReplay } from "@/components/introduction-replay";
import type { useRecapIntros } from "@/hooks/use-recap-intros";

/** The film over the recap, ending on the very copy that came out of the pack. */
export function RecapIntroduction({
  intros: { replay, cue, place },
  cards,
}: {
  intros: ReturnType<typeof useRecapIntros>;
  /** What the recap can hold up. */
  cards: readonly ViewerCard[];
}) {
  const card = cards.find((one) => one.place === place);
  // Another day's pack is under it by now.
  const lost = place !== null && !card;
  const { close } = replay;
  useEffect(() => {
    if (lost) close();
  }, [lost, close]);
  if (!card) return null;
  return (
    <IntroductionReplay
      replay={replay}
      cue={cue}
      name={card.name}
      card={{ front: card.frontUrl, back: card.backUrl }}
      rarity={card.rarity}
      edition={card.kind === "roster" ? card.edition : undefined}
      backContent={card.back}
    />
  );
}
