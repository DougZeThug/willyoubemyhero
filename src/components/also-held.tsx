import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Users } from "lucide-react";
import { CardViewer, stillHere, type ViewerCard } from "@/components/card-viewer";
import { LineButton } from "@/components/line-row";
import { secretViewerCard } from "@/components/viewer-cards";
import { useActiveEvent } from "@/hooks/use-active-event";
import { useBackStep } from "@/hooks/use-back-step";
import { useCollectionTrophies } from "@/hooks/use-collection-trophies";
import { useFocusBack } from "@/hooks/use-focus-back";
import { useEventCardBack } from "@/hooks/use-photo-urls";
import { alsoHeld, whoElse } from "@/lib/also-held";
import { completedIds } from "@/lib/collection-trophies";
import { universalBack } from "@/lib/collection-view";
import { useMemberSession } from "@/lib/member-token";
import type { OwnedSecret } from "@/lib/secret-cards";

/** The cards themselves, over the one that led to them. Its reads are only made once it is open. */
function AlsoViewer({
  cards,
  shown,
  onShow,
  onClose,
}: {
  cards: readonly OwnedSecret[];
  /** The id of the one that is up. */
  shown: string;
  onShow: (id: string) => void;
  onClose: () => void;
}) {
  const { data: event } = useActiveEvent();
  const back = useEventCardBack(event?.id);
  const trophies = useCollectionTrophies();
  const me = useMemberSession()?.participantId;
  const finished = completedIds(trophies.data?.trophies ?? [], me);
  return (
    <CardViewer
      looking
      // Each once, at its best level, like its tile: this is who belongs together, and the levels
      // of one of them are behind its own "View both".
      cards={cards.map((card) =>
        secretViewerCard(card, {
          eventBack: universalBack(back.data?.urls),
          completed: card.collection != null && finished.has(card.collection),
        }),
      )}
      // One that was traded away while it was up is followed by the first that is left.
      index={Math.max(
        0,
        cards.findIndex((card) => card.id === shown),
      )}
      onStep={(next) => onShow(cards[next]?.id ?? shown)}
      onClose={onClose}
      backLabel="Back"
    />
  );
}

/**
 * "Also in your Vault": the way from a player to their team's card and from a team to its players,
 * where somebody holds both.
 *
 * The line for under the card, and what it opens over the card's own details: as big, and with a
 * step of its own in the history, so that one Back of any kind is the card it was opened from.
 * No line at all where there is nothing. That another card exists is not said.
 */
export function useAlsoHeld(
  card: ViewerCard | undefined,
  mine: readonly OwnedSecret[],
): { line: ReactNode; over: ReactNode } {
  const [up, setUp] = useState<string | null>(null);
  const { take, back } = useBackStep(
    "cardAlso",
    useCallback(() => setUp(null), []),
  );
  const button = useFocusBack(up !== null);
  const theirs = card && stillHere(card) && !(card.kind === "roster" && card.locked);
  const found = theirs ? alsoHeld(card, mine) : [];
  const gone = up !== null && found.length === 0;
  useEffect(() => {
    if (gone) back();
  }, [gone, back]);

  if (!card || !found[0]) return { line: null, over: null };
  const first = found[0].id;
  return {
    line: (
      <LineButton
        ref={button}
        icon={<Users />}
        title="Also in your Vault"
        detail={whoElse(found)}
        onClick={() => {
          setUp(first);
          take();
        }}
      />
    ),
    over: up !== null && <AlsoViewer cards={found} shown={up} onShow={setUp} onClose={back} />,
  };
}
