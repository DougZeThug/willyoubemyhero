import { useCallback, useEffect, useRef, useState } from "react";
import type { RunningFilm } from "@/components/intro-film-layer";
import { useCanPlayIntroductions } from "@/hooks/use-can-play-introductions";
import { FILM_LANDS_MS, FILM_LIGHTS_MS } from "@/lib/film-landing";
import { savesData } from "@/lib/intro-films";
import { FILMS_AT_FIRST_PULL } from "@/lib/introductions";

/** How long a card waits face down for a film that is not ready when its turn comes. */
export const FILM_GRACE_MS = 1_500;
/** The film says when it is over, after about 9.3 s. This is for one that never does. */
const OVERRULE_MS = 11_000;

/**
 * How it went: to its end, or cut short by a tap, a fault or somebody leaving. "feted" is to its
 * end with a shower of its own over the finished card, which nothing has to be thrown on top of.
 * Null when there was no film: nothing was shown, and the card turns as any other does.
 */
export type FilmAnswer = "ended" | "feted" | "cut" | null;

type Offer = { cardId: string; url: string };
/** What the page does about it. Neither is called when the answer is null. */
type Turn = {
  /** The film is on screen: this pull has been seen now. */
  onStart?: () => void;
  /** Its card is about to come down, and the one under it has to lie face up. */
  onTurn?: () => void;
};
/** "lit" is the light running over the screen, which the film then comes up out of. */
type Stage = "asked" | "lit" | "up" | "landing";

/** One film from being asked for to being gone. What of it is drawn is state beside it. */
type Run = Turn & {
  cardId: string;
  stage: Stage;
  how: NonNullable<FilmAnswer>;
  film: RunningFilm | null;
  timer: ReturnType<typeof setTimeout>;
  answer: (how: FilmAnswer) => void;
};

/**
 * The film that plays over a reveal, the first time somebody pulls a card.
 *
 * The caller names the card lying face down and its film, both null when there is none to
 * play, and draws `RevealFilm` with what this returns. The film is got ready while the
 * card waits for its tap. `play` is asked at the point where the card would have turned.
 *
 * Every stage has a deadline, on timers, which go on when frames do not: whatever the
 * engine does, `play` answers and the card is turned.
 */
export function useRevealFilm({ cardId, url }: { cardId: string | null; url: string | null }) {
  const canPlay = useCanPlayIntroductions();
  /** The card whose film has been, or turned out not to play. It is not offered again. */
  const [spent, setSpent] = useState<string | null>(null);
  const [showing, setShowing] = useState<
    (Offer & { stage: Stage; film: RunningFilm | null; broken: boolean }) | null
  >(null);
  const [landed, setLanded] = useState<{ cardId: string; feted: boolean } | null>(null);

  const wanted = FILMS_AT_FIRST_PULL && canPlay && cardId !== spent && !savesData();
  const offer = wanted && cardId && url ? { cardId, url } : null;
  // Read when the card is about to turn, by a caller whose own closure is as old as the
  // tap: the address may have come in since.
  const offerRef = useRef(offer);
  useEffect(() => {
    offerRef.current = offer;
  });

  const run = useRef<Run | null>(null);
  /** Starts the film that is ready and waiting. Null while there is none. */
  const waiting = useRef<(() => void) | null>(null);

  const finish = useCallback((answer: FilmAnswer) => {
    const it = run.current;
    if (!it) return;
    run.current = null;
    clearTimeout(it.timer);
    setSpent(it.cardId);
    setShowing(null);
    it.answer(answer);
  }, []);

  /** The film gives way to the card. Only the first reason counts: it may break afterwards. */
  const land = useCallback(
    (how: NonNullable<FilmAnswer>, broken = false) => {
      const it = run.current;
      if (it?.stage !== "up") return;
      it.stage = "landing";
      // Whoever cut it short said so before the engine did.
      if (it.how === "ended") it.how = how;
      clearTimeout(it.timer);
      it.timer = setTimeout(() => finish(it.how), FILM_LANDS_MS);
      setShowing((was) => was && { ...was, stage: "landing", broken });
      setLanded({ cardId: it.cardId, feted: it.how === "feted" });
      it.onTurn?.();
    },
    [finish],
  );

  /** Its card came to stand there by itself, so the paper of its own that it has is falling. */
  const stands = useCallback(() => land(run.current?.film?.festive ? "feted" : "ended"), [land]);

  const cut = useCallback(() => {
    const it = run.current;
    if (it?.stage !== "up") return;
    it.how = "cut";
    // Draws the finished card and says so, unless the engine is stuck.
    it.film?.skip();
    land("cut");
  }, [land]);

  const started = useCallback(
    (film: RunningFilm) => {
      const it = run.current;
      if (it?.stage !== "lit") return;
      clearTimeout(it.timer);
      it.timer = setTimeout(cut, OVERRULE_MS);
      it.stage = "up";
      it.film = film;
      setShowing((was) => was && { ...was, stage: "up", film });
      it.onStart?.();
    },
    [cut],
  );

  /** The light goes up, and the film starts once nothing can be seen through it. */
  const light = useCallback(() => {
    const it = run.current;
    if (it?.stage !== "asked") return;
    it.stage = "lit";
    clearTimeout(it.timer);
    it.timer = setTimeout(() => {
      waiting.current?.();
      if (run.current !== it || it.stage !== "lit") return;
      // It broke under the light. That is on screen all the same, so the card lies there face up
      // when it clears, and does not turn over in front of somebody who has just been dazzled.
      it.stage = "up";
      it.onStart?.();
      land("cut", true);
    }, FILM_LIGHTS_MS);
    setShowing((was) => was && { ...was, stage: "lit" });
  }, [land]);

  const ready = useCallback(
    (start: (() => void) | null) => {
      waiting.current = start;
      if (start) light();
    },
    [light],
  );

  const failed = useCallback(() => {
    waiting.current = null;
    const it = run.current;
    if (it?.stage === "up") land("cut", true);
    else if (it?.stage === "asked") finish(null);
    // Before the tap. A film that broke on its way out has done its work.
    else if (!it) setSpent(offerRef.current?.cardId ?? null);
  }, [finish, land]);

  const play = useCallback(
    (turn: Turn) =>
      new Promise<FilmAnswer>((answer) => {
        const film = offerRef.current;
        if (!film || run.current) {
          answer(null);
          return;
        }
        const timer = setTimeout(() => finish(null), FILM_GRACE_MS);
        run.current = { ...turn, cardId: film.cardId, stage: "asked", how: "ended", film: null, timer, answer }; // prettier-ignore
        setShowing({ ...film, stage: "asked", film: null, broken: false });
        if (waiting.current) light();
      }),
    [finish, light],
  );

  // Leaving the page. A film that was on has been seen; one that was not is not to come.
  useEffect(
    () => () => {
      const it = run.current;
      if (it) finish(it.stage === "landing" ? it.how : it.stage === "up" ? "cut" : null);
    },
    [finish],
  );

  const drawn = showing ?? (offer && { ...offer, stage: null, film: null, broken: false });
  return {
    /** A film is on its way or on: whatever would take its place has to wait. */
    expected: drawn !== null,
    /** The card whose film has the screen now. */
    up: showing?.stage === "up" ? showing.cardId : null,
    /** The card a film has last turned over, and whether it was "feted". */
    landed,
    play,
    /** Another pack is on the stand, and the same card in it is a new one. */
    forget: () => {
      setSpent(null);
      setLanded(null);
    },
    /** For `RevealFilm`. */
    layer: drawn && { ...drawn, onReady: ready, onStart: started, onStands: stands, onEnd: () => land("ended"), onFail: failed, onSkip: cut }, // prettier-ignore
  };
}
