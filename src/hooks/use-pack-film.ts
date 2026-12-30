import { useEffect, useRef, useState } from "react";
import { useCanPlayIntroductions } from "@/hooks/use-can-play-introductions";
import { useRevealFilm } from "@/hooks/use-reveal-film";
import { cardAudio } from "@/lib/card-sfx";
import { loadIntroAhead } from "@/lib/intro-films";
import { FILMS_AT_FIRST_PULL } from "@/lib/introductions";
import type { CardUrls } from "@/lib/media";
import { ladderFor } from "@/lib/reveal-ladder";
import type { PackSlot } from "@/lib/pack";
import { introOf, type OwnedSecret } from "@/lib/secret-cards";
import type { StandFilm, StandSlot } from "@/lib/stand-view";

/** Where the films are: a secret's in its owner's collection and nowhere else, an athlete's beside their art. */
export type Films = {
  mine: readonly OwnedSecret[] | undefined;
  cards: Record<string, CardUrls> | undefined;
};

/** The film of the card in a slot, for as long as whoever is asking may have it. */
export const introFor = ({ kind, id }: PackSlot, { mine, cards }: Films) =>
  (kind === "secret" ? introOf(mine, id) : cards?.[id]?.front?.intro) ?? null;

/** Films are for the first copy, and for the first pull since the film came out. */
function filmOf(stand: StandSlot | undefined, films: Films) {
  if (!stand || (stand.outcome !== "new" && !stand.slot.filmOwed)) return null;
  return introFor(stand.slot, films);
}

/** Whether nobody has been told yet, and that somebody has now. */
export type SkipCue = { due: boolean; said: () => void };

/** Not the id of any card. */
const IN_THE_RECAP = "recap";

/**
 * The first film somebody watches of a pack says how to leave it. Once is enough: the ones after it
 * are kept clean, whether that first one played as its card was turned or later from the recap. By
 * then a film that never came to be seen has told nobody anything, so it does not count.
 */
function useSkipCue(up: string | null) {
  /** The film that said it: its card, on the stand. */
  const [teller, setTeller] = useState<string | null>(null);
  // Started behind a locked screen it is over at once, and nobody has read it.
  if (up !== null && teller === null && !document.hidden) setTeller(up);
  return {
    onStand: up !== null && (teller ?? up) === up,
    inRecap: { due: teller === null, said: () => setTeller((was) => was ?? IN_THE_RECAP) },
    forget: () => setTeller(null),
  };
}

/**
 * The introduction over the pack: which card's is due, what the stand is told about it,
 * and the one behind it fetched while there is time.
 */
export function usePackFilm({
  dealt,
  slots,
  cursor,
  revealed,
  onStand,
  automatic,
  mine,
  cards,
}: Films & {
  /** The pack as it was dealt, which is a new array for every deal. `slots` is made from it. */
  dealt: PackSlot[] | null;
  slots: StandSlot[];
  cursor: number;
  revealed: number[];
  /** The ceremony is over and the card it handed over has landed. */
  onStand: boolean;
  /** "Reveal all" has the pack. It turns cards over, and nobody asked it for a film. */
  automatic: boolean;
}) {
  /** The card somebody turned by hand. Its film stays, whatever is pressed while it climbs. */
  const [tapped, setTapped] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const current = slots[cursor];
  const id = current?.slot.id ?? null;
  const due = onStand && !revealed.includes(cursor) && (!automatic || tapped === id);
  const url = filmOf(current, { mine, cards });
  const film = useRevealFilm({ cardId: due ? id : null, url });
  const cue = useSkipCue(film.up);

  // The page can stay open over midnight, and tomorrow's pack may hold the same card.
  const [pack, setPack] = useState(dealt);
  if (pack !== dealt) {
    setPack(dealt);
    setTapped(null);
    cue.forget();
    film.forget();
  }

  // Not under "Reveal all", which plays none of them: each is a couple of megabytes, and the whole
  // rest of the pack was fetched to be skipped. A film already asked for by hand is not in here.
  const ahead = useCanPlayIntroductions() && FILMS_AT_FIRST_PULL && !automatic;
  const first = revealed.includes(cursor) ? null : url;
  const next = filmOf(slots[cursor + 1], { mine, cards });
  useEffect(() => {
    if (!ahead) return;
    if (first) loadIntroAhead(first);
    if (next) loadIntroAhead(next);
  }, [ahead, first, next]);

  let stand: StandFilm = null;
  if (id !== null && film.up === id) stand = "up";
  else if (id !== null && film.landed?.cardId === id)
    stand = film.landed.feted ? "feted" : "landed";
  return {
    film,
    boxRef,
    /** What the light behind this card climbs to, which is what its film comes up out of. */
    glow: current && ladderFor(current.slot, current.outcome)?.steps.at(-1),
    stand,
    /** Whether the film says that a tap skips it. */
    hint: cue.onStand,
    /** The same, for the one played from the recap. */
    cue: cue.inRecap,
    /** The cards the stand may show as turned: not the one whose film is still on. */
    shown: stand === "up" ? revealed.filter((i) => i !== cursor) : revealed,
    /**
     * Call it in the tap itself, before anything is awaited: that is the only moment an
     * iPhone lets a sound begin, and the film's comes seconds later.
     */
    tap: (cardId: string) => {
      cardAudio();
      setTapped(cardId);
    },
  };
}
