import { useCallback, useEffect, useState, type ReactNode, type Ref } from "react";
import { Layers } from "lucide-react";
import { CardViewer, lookLabel, lookOf, type ViewerCard } from "@/components/card-viewer";
import { LineButton, LineFact } from "@/components/line-row";
import { secretViewerCard } from "@/components/viewer-cards";
import { useBackStep } from "@/hooks/use-back-step";
import { useFocusBack } from "@/hooks/use-focus-back";
import { useTradeSpares } from "@/hooks/use-trades";
import { editionRank } from "@/lib/card-edition";
import { useMemberSession } from "@/lib/member-token";
import type { OwnedSecret } from "@/lib/secret-cards";

/** The copy that was dealt is not there to look at, or not the way it was dealt. */
const elsewhere = ({ now }: ViewerCard) => now === "gone" || now === "changed";

/** Whether there is a word to say about the copies: more than the one that is up. */
const hasOthers = (card: ViewerCard) => card.copies > 1 || (card.copies === 1 && elsewhere(card));

/**
 * The same card once for every copy they hold of it, the best first, or null where nobody can say
 * what all of them look like. An older server, a guest's phone and an answer that is still out are
 * all a plain count: which finishes there are is never guessed at.
 */
function useCopies(card: ViewerCard | undefined, mine: readonly OwnedSecret[]) {
  const me = useMemberSession()?.participantId;
  const asks = card?.kind === "roster" && hasOthers(card);
  const { data } = useTradeSpares(asks ? me : null, me);
  if (!card || !hasOthers(card)) return null;
  if (card.kind === "secret") {
    const owned = mine.find((one) => one.id === card.id);
    // The number on the line is the card's own. One of the two answers is older than the other.
    if (!owned?.levels || owned.levels.length !== card.copies) return null;
    const { backUrl: eventBack, completed = false } = card;
    return [...owned.levels]
      .reverse()
      .map((tier) => secretViewerCard({ ...owned, tier }, { eventBack, completed }));
  }
  const finishes = (data?.ownedRoster ?? [])
    .filter((copy) => copy.eventParticipantId === card.id)
    .map((copy) => copy.edition)
    .sort((a, b) => editionRank(a) - editionRank(b));
  const { wearing } = card;
  if (!wearing || finishes.length !== card.copies) return null;
  return finishes.map((edition) => wearing(edition, finishes));
}

/** "Rare and Mythic", from the plainest up. */
const inWords = (looks: readonly ViewerCard[]) => {
  const [best = "", ...others] = looks.map(lookLabel);
  return others.length ? `${others.reverse().join(", ")} and ${best}` : best;
};

const HOW_MANY = ["", "", "both", "all three", "all four", "all five"];

/**
 * How many of a card they have and, where those are not all alike, the way to look at each.
 *
 * It is about looking and nothing else: no trade, sale or offer starts from in there. And it never
 * says which copy came first, which one a pack dealt or when, because nobody knows that of them.
 */
function CopiesLine({
  card,
  copies,
  looks,
  shown,
  onView,
  ref,
}: {
  card: ViewerCard;
  copies: readonly ViewerCard[] | null;
  looks: readonly ViewerCard[];
  /** They are all in the line-up it stands in already. */
  shown: boolean;
  onView: () => void;
  ref: Ref<HTMLButtonElement>;
}) {
  const away = elsewhere(card);
  const count = card.copies === 1 ? "1 copy" : `${card.copies} copies`;
  // With the copy that was up gone, the count is of others and has to say so.
  const left = away ? `You have ${count}` : count;
  const icon = <Layers />;
  if (!copies) return <LineFact icon={icon} title={left} />;
  const words = inWords(looks);
  if (away) {
    const title = looks.length > 1 ? `View yours · ${words}` : `View your ${words}`;
    return <LineButton ref={ref} icon={icon} title={title} detail={left} onClick={onView} />;
  }
  if (looks.length > 1 && !shown) {
    const title = `View ${HOW_MANY[looks.length]} · ${words}`;
    return <LineButton ref={ref} icon={icon} title={title} detail={left} onClick={onView} />;
  }
  const alike = looks.length > 1 ? words : `${copies.length > 2 ? "All" : "Both"} ${words}`;
  return <LineFact icon={icon} title={left} detail={alike} />;
}

/**
 * The line about the copies of the card that is up, and the looks of them over it once it is
 * pressed.
 *
 * Over the card's own details and with a step of its own in the history, so every way back is that
 * same card again, as it was left and with the focus on the line.
 */
export function useCardLooks(
  card: ViewerCard | undefined,
  {
    mine = [],
    among = [],
  }: {
    /** The secrets they hold. */
    mine?: readonly OwnedSecret[];
    /** The line-up the card stands in. */
    among?: readonly ViewerCard[];
  },
): { line: ReactNode; over: ReactNode } {
  const [up, setUp] = useState<string | null>(null);
  const { take, back } = useBackStep(
    "cardLooks",
    useCallback(() => setUp(null), []),
  );
  const button = useFocusBack(up !== null);
  const copies = useCopies(card, mine);
  // Two copies at one level are the same print twice.
  const looks = (copies ?? []).filter(
    (one, i, all) => all.findIndex((other) => lookOf(other) === lookOf(one)) === i,
  );
  // Traded away from under it, on this phone or another.
  const empty = up !== null && looks.length === 0;
  useEffect(() => {
    if (empty) back();
  }, [empty, back]);

  if (!card || !hasOthers(card)) return { line: null, over: null };
  const standing = new Set(
    among.filter((one) => one.id === card.id && !one.place).map((one) => lookOf(one)),
  );
  return {
    line: (
      <CopiesLine
        ref={button}
        card={card}
        copies={copies}
        looks={looks}
        shown={looks.every((look) => standing.has(lookOf(look)))}
        onView={() => {
          setUp(lookOf(card));
          take();
        }}
      />
    ),
    over: up !== null && looks.length > 0 && (
      <CardViewer
        looking
        cards={looks}
        // The one that was up, or the best where that is none of them.
        index={Math.max(
          0,
          looks.findIndex((look) => lookOf(look) === up),
        )}
        onStep={(next) => setUp(lookOf(looks[next] ?? card))}
        onClose={back}
        backLabel="Back"
      />
    ),
  };
}
