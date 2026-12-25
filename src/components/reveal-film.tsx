import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { IntroFilmLayer, type RunningFilm } from "@/components/intro-film-layer";
import { useBodyScrollLock, useEscape, useModalSurface } from "@/hooks/use-modal-surface";
import type { useRevealFilm } from "@/hooks/use-reveal-film";
import { cardAudio, useCardSfx } from "@/lib/card-sfx";
import { FILM_LANDS_MS, landOn } from "@/lib/film-landing";
import { cn } from "@/lib/utils";

/** The card has only just come to lie there. Building shaders in that moment would show. */
const PREPARE_AFTER_MS = 400;

/** How much of the landing is the way to the card. The rest is the film fading off it. */
const GLIDE = 0.72;

type Film = ReturnType<typeof useRevealFilm>;
type Layer = NonNullable<Film["layer"]>;

/**
 * The film over a card that is being revealed: ready and unseen while the card waits, the
 * whole screen while it plays, and then down onto the card.
 *
 * Draw it at the root of the page or the dialog, never inside something that has a
 * transform: that would make a box of its own for it to fill.
 */
export function RevealFilm({
  film: { layer },
  target,
}: {
  film: Film;
  /** The box the card stands in. Not the card, which may still be springing back. */
  target: RefObject<HTMLElement | null>;
}) {
  return layer && <FilmOverCard key={layer.cardId} {...layer} target={target} />;
}

function FilmOverCard({
  url,
  stage,
  film,
  broken,
  target,
  onStart,
  onEnd,
  onFail,
  onSkip,
}: Layer & { target: RefObject<HTMLElement | null> }) {
  const on = stage === "up" || stage === "landing";
  const surfaceRef = useModalSurface<HTMLDivElement>(on);
  const darkRef = useRef<HTMLDivElement>(null);
  const pictureRef = useRef<HTMLDivElement>(null);

  const [atRest, setAtRest] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setAtRest(true), PREPARE_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  // Sound cannot be taken from a film that has it, or given to one without, so muting the
  // app before the film is on gets another one ready.
  const { muted } = useCardSfx();
  const [silent, setSilent] = useState(muted);
  if (!on && silent !== muted) setSilent(muted);

  // Before the frame is drawn, or the card under the film would show for one.
  useLayoutEffect(() => {
    if (stage !== "landing" || !surfaceRef.current) return;
    const onto = broken ? null : wayDown(surfaceRef.current, film, target.current);
    // The room is back by the time the picture has got to the card in it.
    fadeOut(darkRef.current, onto ? GLIDE : 1);
    if (onto) glide(pictureRef.current, onto);
    else fadeOut(pictureRef.current, 1);
  }, [stage, broken, film, target, surfaceRef]);

  return (
    <div
      ref={surfaceRef}
      {...(on && {
        role: "dialog",
        "aria-modal": true,
        "aria-label": "Your new card",
        tabIndex: -1,
      })}
      className={cn("fixed inset-0 z-50 overflow-hidden outline-none", !on && "invisible")}
    >
      <div ref={darkRef} className="absolute inset-0 bg-black" />
      <div ref={pictureRef} className="absolute inset-0 origin-top-left">
        {(atRest || stage) && (
          <FilmWithSound
            key={String(silent)}
            url={url}
            hold={stage === null}
            onStart={onStart}
            onEnd={onEnd}
            onFail={onFail}
          />
        )}
      </div>
      {on && <PageStandsStill onEscape={onSkip} />}
      {on && (
        // Still here while it lands, when it does nothing: a second tap would otherwise
        // fall through and turn the card over, or step on from it.
        <button
          type="button"
          aria-label="Skip"
          onClick={onSkip}
          className="absolute inset-0 cursor-default outline-none"
        />
      )}
    </div>
  );
}

/** Asked for once, as the film is. The tap that starts the reveal is what lets it sound. */
function FilmWithSound(film: Omit<Parameters<typeof IntroFilmLayer>[0], "audio">) {
  const [audio] = useState(cardAudio);
  return <IntroFilmLayer {...film} audio={audio} />;
}

/** What is under the film: no scrolling, and no key but Tab. An arrow would step the pack on. */
function PageStandsStill({ onEscape }: { onEscape: () => void }) {
  useBodyScrollLock();
  useEscape(onEscape);
  useEffect(() => {
    const keep = (e: KeyboardEvent) => {
      if (e.key !== "Tab") e.stopPropagation();
    };
    document.addEventListener("keydown", keep, true);
    return () => document.removeEventListener("keydown", keep, true);
  }, []);
  return null;
}

/** From the card in the film to the one on the page, or null when either has no box. */
function wayDown(surface: HTMLElement, film: RunningFilm | null, target: HTMLElement | null) {
  const box = target?.getBoundingClientRect();
  const frame = surface.getBoundingClientRect();
  if (!film || !box?.width || !frame.width) return null;
  return landOn({ w: frame.width, h: frame.height }, film.placeCard(frame.width, frame.height), {
    x: box.left - frame.left,
    y: box.top - frame.top,
    w: box.width,
    h: box.height,
  });
}

function glide(picture: HTMLElement | null, { scale, x, y, clip }: ReturnType<typeof landOn>) {
  if (!picture) return;
  const sides = [clip.top, clip.right, clip.bottom, clip.left].map((side) => `${side}px`).join(" ");
  // The corners of a card, at the size they will have when it gets there.
  const corner = `${12 / scale}px`;
  const there = {
    clipPath: `inset(${sides} round ${corner})`,
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
  };
  animate(picture, [
    {
      clipPath: "inset(0px 0px 0px 0px round 0px)",
      transform: "translate(0px, 0px) scale(1)",
      opacity: 1,
      easing: "cubic-bezier(0.4, 0, 0.2, 1)",
    },
    { ...there, opacity: 1, offset: GLIDE },
    { ...there, opacity: 0 },
  ]);
}

/** Gone after this share of the landing. */
function fadeOut(el: HTMLElement | null, by: number) {
  if (el) animate(el, [{ opacity: 1 }, { opacity: 0, offset: by }, { opacity: 0 }]);
}

function animate(el: HTMLElement, frames: Keyframe[]) {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- jsdom has no animate
  el.animate?.(frames, { duration: FILM_LANDS_MS, fill: "forwards" });
}
