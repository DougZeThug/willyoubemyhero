import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { IntroFilmLayer, type RunningFilm } from "@/components/intro-film-layer";
import { useBodyScrollLock, useEscape, useModalSurface } from "@/hooks/use-modal-surface";
import type { useRevealFilm } from "@/hooks/use-reveal-film";
import { cardAudio, useCardSfx } from "@/lib/card-sfx";
import {
  FILM_CLEARS_MS,
  FILM_LANDS_MS,
  FILM_LIGHTS_MS,
  FILM_SITS_MS,
  LIGHT_SOLID,
  landOn,
  swell,
} from "@/lib/film-landing";
import { NEUTRAL_LIGHT } from "@/lib/reveal-ladder";
import { cn } from "@/lib/utils";

/** The card has only just come to lie there. Building shaders in that moment would show. */
const PREPARE_AFTER_MS = 400;

/** The corners of a card on the page. */
const CORNER = 12;

/** How large the light is drawn, before it is scaled. */
const LIGHT_PX = 256;
const GIVES_WAY = "cubic-bezier(0.6, 0.04, 0.8, 0.5)";

type Film = ReturnType<typeof useRevealFilm>;
type Layer = NonNullable<Film["layer"]>;

type Place = {
  /** The box the card stands in. Not the card, which may still be springing back. */
  target: RefObject<HTMLElement | null>;
  /** The colour the light behind that card has climbed to. It is what the film comes up out of. */
  glow?: string;
  /** Say that a tap skips it, for a moment and once it does. */
  hint?: boolean;
};

/**
 * The film over a card that is being revealed: ready and unseen while the card waits, up out of
 * the light that swells from behind it, the whole screen while it plays, and then down onto the
 * card, with its own light and paper round it until the page has come in there.
 *
 * Draw it at the root of the page or the dialog, never inside something that has a
 * transform: that would make a box of its own for it to fill.
 */
export function RevealFilm({ film: { layer }, ...place }: { film: Film } & Place) {
  return layer && <FilmOverCard key={layer.cardId} {...layer} {...place} />;
}

function FilmOverCard({
  url,
  stage,
  film,
  broken,
  target,
  glow = NEUTRAL_LIGHT,
  hint = false,
  onReady,
  onStart,
  onStands,
  onEnd,
  onFail,
  onSkip,
}: Layer & Place) {
  const on = stage !== null && stage !== "asked";
  const surfaceRef = useModalSurface<HTMLDivElement>(on);
  const darkRef = useRef<HTMLDivElement>(null);
  const pictureRef = useRef<HTMLDivElement>(null);
  const lightRef = useRef<HTMLDivElement>(null);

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

  // Before the frame is drawn, or whatever is under it would show for one.
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (stage === "lit") lightUp(lightRef.current, surface, target.current);
    if (stage === "up") lightOff(lightRef.current);
    if (stage !== "landing" || !surface) return;
    // It broke before it had the screen. The light is all there is up there, and the card lies
    // under it: no black in between.
    if (!film) {
      lightOff(lightRef.current);
      return;
    }
    const onto = broken ? null : wayDown(surface, film, target.current);
    if (onto) {
      // The film lets the room in by itself, so it keeps what falls round its card until then.
      film.leave(FILM_LANDS_MS, onto.keep, CORNER / onto.scale);
      glide(pictureRef.current, onto);
      return;
    }
    fadeOut(darkRef.current);
    fadeOut(pictureRef.current);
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
      {/* Only behind a film that is running. While the light goes up the page is still there, and
          when the film lands the page comes back. */}
      <div
        ref={darkRef}
        className={cn("absolute inset-0 bg-black", stage !== "up" && "opacity-0")}
      />
      <div ref={pictureRef} className="absolute inset-0 origin-top-left">
        {(atRest || stage) && (
          <FilmWithSound
            key={String(silent)}
            url={url}
            onReady={onReady}
            onStart={onStart}
            onStands={onStands}
            onEnd={onEnd}
            onFail={onFail}
          />
        )}
      </div>
      {(stage === "lit" || stage === "up" || (stage === "landing" && !film)) && (
        <Light ref={lightRef} glow={glow} />
      )}
      {/* The button's own words, for the eye. Under the card in every film, whatever the shape of
          the screen: the engine leaves that much room there (introPlace). */}
      {hint && stage === "up" && (
        <p aria-hidden className="nf-film-hint">
          Tap to skip
        </p>
      )}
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

/**
 * The light behind the card, on its way over the whole screen: the card's own colour, and at the
 * last moment white where the card is.
 *
 * Small, and scaled up to the size it is needed at. A gradient as large as that would be a picture
 * of some fifty megabytes on a phone, and there is nothing in it to see up close.
 */
function Light({ ref, glow }: { ref: RefObject<HTMLDivElement | null>; glow: string }) {
  const paler = `color-mix(in oklab, ${glow} 80%, white)`;
  const thin = (much: number) => `color-mix(in oklab, ${glow} ${much}%, transparent)`;
  // Out to nothing in steps, or the edge of it runs over the page like the edge of a disc.
  const edge = `${glow} ${LIGHT_SOLID * 100}%, ${thin(72)} 62%, ${thin(34)} 76%, ${thin(9)} 89%, transparent 100%`;
  const centred = { width: LIGHT_PX, height: LIGHT_PX, left: -LIGHT_PX / 2, top: -LIGHT_PX / 2 };
  return (
    <div ref={ref} aria-hidden className="pointer-events-none absolute left-0 top-0 opacity-0">
      <div
        className="absolute will-change-transform"
        style={{
          ...centred,
          background: `radial-gradient(closest-side, ${paler} 0%, ${edge})`,
        }}
      />
      <div
        className="absolute will-change-transform"
        style={{
          ...centred,
          background: `radial-gradient(closest-side, oklch(1 0 0 / 0.94) 0%, oklch(1 0 0 / 0.6) 28%, oklch(1 0 0 / 0.18) 58%, transparent 90%)`,
        }}
      />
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
function wayDown(surface: HTMLElement, film: RunningFilm, target: HTMLElement | null) {
  const frame = surface.getBoundingClientRect();
  const to = boxOn(frame, target);
  return to && landOn(film.placeCard(frame.width, frame.height), to);
}

/** Where something on the page is within the frame, or null when either has no size. */
function boxOn(frame: DOMRect, target: HTMLElement | null) {
  const box = target?.getBoundingClientRect();
  if (!box?.width || !frame.width) return null;
  return { x: box.left - frame.left, y: box.top - frame.top, w: box.width, h: box.height };
}

function lightUp(
  light: HTMLElement | null,
  surface: HTMLElement | null,
  target: HTMLElement | null,
) {
  if (!light || !surface) return;
  const frame = surface.getBoundingClientRect();
  // Without a card to come from it comes from the middle.
  const middle = { x: frame.width / 2, y: frame.height / 2, w: 0, h: 0 };
  const { x, y, from, to } = swell(
    { w: frame.width, h: frame.height },
    boxOn(frame, target) ?? middle,
  );
  const at = (size: number) => `translate(${x}px, ${y}px) scale(${size / LIGHT_PX})`;
  const [glow, core] = light.children;
  const how = { duration: FILM_LIGHTS_MS, fill: "forwards" as const };
  // Slowly off the card and then all at once, like something giving way.
  animate(light, [{ opacity: 0 }, { opacity: 1, offset: 0.55 }, { opacity: 1 }], how);
  animate(glow, [{ transform: at(from) }, { transform: at(to) }], { ...how, easing: GIVES_WAY });
  // Not from the start: a little white over a card that is still to be seen makes it grey.
  animate(core, [{ transform: at(from * 0.4) }, { transform: at(to * 0.8) }], {
    ...how,
    easing: GIVES_WAY,
  });
  animate(
    core,
    [{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1, offset: 0.9 }, { opacity: 1 }],
    how,
  );
}

/** The white goes first, and leaves the film in the card's colour before that goes too. */
function lightOff(light: HTMLElement | null) {
  if (!light) return;
  const how = {
    duration: FILM_CLEARS_MS,
    fill: "forwards" as const,
    easing: "cubic-bezier(0.3, 0, 0.5, 1)",
  };
  animate(light.children[0], [{ opacity: 1 }, { opacity: 0 }], how);
  animate(light.children[1], [{ opacity: 1 }, { opacity: 0, offset: 0.6 }, { opacity: 0 }], how);
}

function glide(picture: HTMLElement | null, { scale, x, y }: ReturnType<typeof landOn>) {
  const there = `translate(${x}px, ${y}px) scale(${scale})`;
  animate(picture, [
    {
      transform: "translate(0px, 0px) scale(1)",
      opacity: 1,
      easing: "cubic-bezier(0.4, 0, 0.2, 1)",
    },
    { transform: there, opacity: 1, offset: FILM_SITS_MS / FILM_LANDS_MS },
    { transform: there, opacity: 0 },
  ]);
}

/** Over the whole landing: there is no card in it to come down. */
const fadeOut = (el: HTMLElement | null) => animate(el, [{ opacity: 1 }, { opacity: 0 }]);

function animate(
  el: Element | null | undefined,
  frames: Keyframe[],
  how: KeyframeAnimationOptions = { duration: FILM_LANDS_MS, fill: "forwards" },
) {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- jsdom has no animate
  el?.animate?.(frames, how);
}
