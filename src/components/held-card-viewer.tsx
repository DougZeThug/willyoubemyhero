import type { ComponentProps } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useAlsoHeld } from "@/components/also-held";
import { useCardLooks } from "@/components/card-looks";
import { CardViewer, type ViewerCard } from "@/components/card-viewer";
import { IntroductionReplay } from "@/components/introduction-replay";
import { useOffersIntroduction } from "@/hooks/use-can-play-introductions";
import { useIntroductionReplay } from "@/hooks/use-introduction-replay";
import { introOf, type OwnedSecret } from "@/lib/secret-cards";
import { setTradeIntent } from "@/lib/trade-intent";

type Viewer = ComponentProps<typeof CardViewer>;

/**
 * The introduction of the secret in the viewer: the button that plays it, and the film
 * over the viewer while it does. Neither on a card without one, nor on a phone that
 * cannot draw it.
 */
function useViewerIntroduction(
  card: ViewerCard | undefined,
  mine: readonly OwnedSecret[],
): Pick<Viewer, "introduction" | "over"> {
  const offers = useOffersIntroduction();
  const replay = useIntroductionReplay(card?.id ?? "", true);
  if (!card) return {};
  const film = introOf(mine, card.id);
  return {
    introduction: offers(film) ? { ref: replay.chipRef, play: () => replay.play(film) } : undefined,
    over: replay.playing && (
      <IntroductionReplay
        replay={replay}
        name={card.name}
        card={{ front: card.frontUrl, back: card.backUrl }}
        rarity={card.rarity}
        backContent={card.back}
      />
    ),
  };
}

/**
 * The viewer over one of somebody's own cards, with everything it leads to.
 *
 * The Vault, You and a pack's recap all open this one over what they show, so the same card
 * offers the same from all three, and closing it is where they were.
 */
export function HeldCardViewer({
  mine,
  binder,
  ...viewer
}: Omit<Viewer, "introduction" | "over" | "onOffer" | "onDetails"> & {
  /** The secrets they hold, for the introductions that came with them. */
  mine: readonly OwnedSecret[];
  /** The players beside this one where it was picked up, for the page of its own to go on by. */
  binder?: readonly string[];
}) {
  const navigate = useNavigate();
  const card = viewer.cards[viewer.index];
  const introduction = useViewerIntroduction(card, mine);
  const looks = useCardLooks(card, { mine, among: viewer.cards });
  const also = useAlsoHeld(card, mine);
  return (
    <CardViewer
      {...viewer}
      {...introduction}
      also={also.line}
      copies={looks.line}
      over={looks.over || also.over || introduction.over}
      onDetails={
        card?.kind === "roster"
          ? () => void navigate({ to: "/players/$id", params: { id: card.id }, state: { binder } })
          : undefined
      }
      // Off to the Trading Post with a spare of this one already in mind.
      onOffer={() => {
        if (!card) return;
        setTradeIntent(
          card.kind === "secret"
            ? { side: "give", kind: "secret", secretCardId: card.id, name: card.name }
            : { side: "give", kind: "roster", eventParticipantId: card.id },
        );
        void navigate({ to: "/players/trade" });
      }}
    />
  );
}
