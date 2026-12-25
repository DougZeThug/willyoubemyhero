import { useEffect, useRef, useState } from "react";
import { IntroFilmLayer } from "@/components/intro-film-layer";
import { PresentationMode } from "@/components/presentation-mode";
import { useBodyScrollLock, useEscape, useModalSurface } from "@/hooks/use-modal-surface";
import { useSteppedImage } from "@/hooks/use-stepped-image";
import { CARD_SIZES, type ImageUrlSet } from "@/lib/media";
import { cn } from "@/lib/utils";

type Stage = "waiting" | "film" | "held" | "still";

/**
 * How long each stage may last and what follows it, null for the way out. This is the deadline as well as the
 * running order: a film that never comes, never ends or stops being drawn is overruled
 * here, on timers, which go on when frames do not. Nothing goes back a stage, so
 * whatever the engine does the page is back inside half a minute.
 */
const STAGES: Record<Stage, { ms: number; next: Stage | null }> = {
  waiting: { ms: 4_000, next: "still" },
  // The film says when it is over, after 9.3 s. This is for one that never does.
  film: { ms: 11_000, next: null },
  held: { ms: 3_000, next: null },
  still: { ms: 5_000, next: null },
};

/** The fade out. As long as the transition on the surface below. */
const LEAVE_MS = 200;

/** A tap meant for the page, by somebody who had not seen this arrive. */
const IGNORE_TAPS_MS = 350;

/**
 * One athlete's introduction over the whole screen, from the dark to the way out: their
 * film, or their card standing still when there is no film to show.
 */
export function IntroductionTakeover({
  name,
  team,
  card,
  filmUrl,
  audio,
  onDone,
}: {
  name: string;
  team: string | null;
  card: ImageUrlSet | null;
  /** Null for no film, or a device that cannot play one. */
  filmUrl: string | null;
  audio: AudioContext | null;
  onDone: () => void;
}) {
  // Fixed on arrival: a film uploaded in the middle of the still card can wait.
  const [film] = useState(filmUrl);
  const [stage, setStage] = useState<Stage>(film ? "waiting" : "still");
  // Beside the stage and not one of them, so what is on screen is what fades.
  const [leaving, setLeaving] = useState(false);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  useEffect(() => {
    if (leaving) return undefined;
    const { ms, next } = STAGES[stage];
    const deadline = setTimeout(() => (next ? setStage(next) : setLeaving(true)), ms);
    return () => clearTimeout(deadline);
  }, [stage, leaving]);
  useEffect(() => {
    if (!leaving) return undefined;
    const gone = setTimeout(() => onDoneRef.current(), LEAVE_MS);
    return () => clearTimeout(gone);
  }, [leaving]);

  const armed = useRef(false);
  useEffect(() => {
    const arm = setTimeout(() => {
      armed.current = true;
    }, IGNORE_TAPS_MS);
    return () => clearTimeout(arm);
  }, []);
  const dismiss = () => {
    if (armed.current) setLeaving(true);
  };
  useEscape(dismiss);

  const surfaceRef = useModalSurface<HTMLButtonElement>();
  useBodyScrollLock();

  return (
    <button
      ref={surfaceRef}
      type="button"
      role="dialog"
      aria-modal="true"
      aria-label={`Introducing ${name}`}
      onClick={dismiss}
      className={cn(
        "fixed inset-0 z-50 cursor-default overflow-hidden bg-black text-foreground outline-none",
        "transition-opacity duration-200 ease-out",
        leaving && "opacity-0",
      )}
    >
      <PresentationMode active />
      <span className="absolute inset-0 flex flex-col items-center justify-center gap-5 px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))] [@media(max-height:500px)]:flex-row [@media(max-height:500px)]:gap-8">
        {stage === "still" && <StillCard card={card} />}
        <IntroductionTitle name={name} team={team} />
      </span>
      {film && stage !== "still" && (
        <IntroFilmLayer
          url={film}
          audio={audio}
          onStart={() => setStage("film")}
          onEnd={() => setStage("held")}
          onFail={() => setStage("still")}
        />
      )}
    </button>
  );
}

/**
 * What the dark says before a film. Spans, because the takeover it is in is a button.
 *
 * A phone held sideways is as wide as a small TV and a third as tall, so the big sizes
 * ask for height as well.
 */
export function IntroductionTitle({ name, team }: { name: string; team: string | null }) {
  return (
    <span className="max-w-full text-center">
      <span className="block text-section font-semibold text-primary [@media(min-width:640px)_and_(min-height:501px)]:text-2xl">
        Introducing
      </span>
      <span className="mt-1 block text-balance font-display text-5xl font-black uppercase leading-none [overflow-wrap:anywhere] [@media(min-width:640px)_and_(min-height:501px)]:text-7xl">
        {name}
      </span>
      {team && (
        <span className="mt-2 block text-body text-muted-foreground [@media(min-width:640px)_and_(min-height:501px)]:text-2xl">
          {team}
        </span>
      )}
    </span>
  );
}

function StillCard({ card }: { card: ImageUrlSet | null }) {
  const art = useSteppedImage(card, true);
  if (!art.src) return null;
  return (
    <img
      src={art.src}
      srcSet={art.srcSet}
      sizes={CARD_SIZES}
      onError={art.onError}
      alt=""
      // Off the height, like every full-size card here: a short phone has to keep the name.
      className="max-h-[58svh] max-w-full rounded-xl object-contain [@media(max-height:500px)]:max-h-full"
    />
  );
}
