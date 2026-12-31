import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Clapperboard } from "lucide-react";
import { HoloCard, type HoloGestures } from "@/components/holo-card";
import { IntroFilmLayer, SkipHint, type RunningFilm } from "@/components/intro-film-layer";
import { IntroductionTitle } from "@/components/introduction-takeover";
import { PresentationMode } from "@/components/presentation-mode";
import { TierScope } from "@/components/tier-scope";
import { useOffersIntroduction } from "@/hooks/use-can-play-introductions";
import { useCardGyro } from "@/hooks/use-card-gyro";
import type { useIntroductionReplay } from "@/hooks/use-introduction-replay";
import type { SkipCue } from "@/hooks/use-pack-film";
import { useBodyScrollLock, useEscape, useModalSurface } from "@/hooks/use-modal-surface";
import type { Edition } from "@/lib/card-edition";
import type { Rarity } from "@/lib/card-rarity";
import { swallowSecondTap } from "@/lib/double-tap";
import { introPlace } from "@/lib/intro/place";
import type { CardUrls, ImageUrlSet } from "@/lib/media";
import { cn } from "@/lib/utils";

type Replay = ReturnType<typeof useIntroductionReplay>;

/** Plays the athlete's introduction again. Not there on a card that has none to give. */
export function IntroductionChip({
  replay: { chipRef, play },
  locked,
  card,
}: {
  replay: Replay;
  /** Not packed on this device. The film ends on the card, so it waits with the card. */
  locked: boolean;
  card: CardUrls | undefined;
}) {
  const offers = useOffersIntroduction();
  const film = card?.front?.intro;
  if (locked || !offers(film)) return null;
  return (
    <button ref={chipRef} type="button" onClick={() => play(film)} className="nf-turn">
      <Clapperboard aria-hidden className="h-[18px] w-[18px]" />
      Introduction
    </button>
  );
}

/** "still" is the card with no film before it: this browser cannot play that one. */
type Stage = "waiting" | "film" | "ending" | "card" | "still" | "failed";

/**
 * As on the crowd screens, a film that is stuck is overruled on a timer. A longer wait
 * than there, though: this person asked for it, and nobody is standing at a start line.
 */
const DEADLINES: Partial<Record<Stage, { ms: number; next: Stage }>> = {
  waiting: { ms: 15_000, next: "failed" },
  film: { ms: 11_000, next: "ending" },
  // The film's last frame fades off the live card, which stands in the same place.
  ending: { ms: 200, next: "card" },
};

/** Where the card stands without a film to say so: as in one, with its own shape for the art's. */
const stillPlace: RunningFilm["placeCard"] = (w, h, foot) => introPlace(w, h, { W: 5, H: 7 }, foot);

/** The way a card leans when it has the screen to itself. */
const LEANING: HoloGestures = { gyro: true };

/**
 * The introduction over the player page, or over the viewer in the vault, ending on this
 * person's own copy of the card: its tier, its finish or level, and in their hand again.
 */
export function IntroductionReplay({
  replay,
  ...card
}: { replay: Replay } & Omit<
  Parameters<typeof ReplayScreen>[0],
  "playing" | "onAgain" | "onDone"
>) {
  const { playing } = replay;
  if (!playing) return null;
  return (
    <ReplayScreen
      key={playing.count}
      playing={playing}
      onAgain={() => replay.play(playing.url)}
      onDone={replay.close}
      {...card}
    />
  );
}

function ReplayScreen({
  playing,
  onAgain,
  onDone,
  name,
  card,
  rarity,
  edition = "standard",
  backContent,
  cue,
}: {
  playing: NonNullable<Replay["playing"]>;
  onAgain: () => void;
  onDone: () => void;
  name: string;
  /** A secret's art is one address, where an athlete's comes in sizes. */
  card: { front: ImageUrlSet | string | null; back: ImageUrlSet | null } | undefined;
  rarity: Rarity;
  /** Left out for a secret, which has a level and no finish. */
  edition?: Edition;
  backContent: ReactNode;
  /** Where the first film is the one to say that a tap skips it. Left out, none of them does. */
  cue?: SkipCue;
}) {
  const [stage, setStage] = useState<Stage>("waiting");
  const [film, setFilm] = useState<RunningFilm | null>(null);
  /** This one says it, to its end: by then it has been said, and no other film is to. */
  const [hint, setHint] = useState(false);
  const [buttonsRef, foot] = useFoot(stage);
  const live = stage === "card" || stage === "still";
  const { gyro } = useCardGyro(live);

  useEffect(() => {
    const deadline = DEADLINES[stage];
    if (!deadline) return undefined;
    const overrule = setTimeout(() => setStage(deadline.next), deadline.ms);
    return () => clearTimeout(overrule);
  }, [stage]);

  const surfaceRef = useModalSurface<HTMLDivElement>();
  useBodyScrollLock();
  useEscape(onDone);
  const over = live || stage === "failed";
  useEffect(() => {
    // Off the skip button, which has just gone. On a reader this says the name again.
    if (over) surfaceRef.current?.focus();
  }, [over, surfaceRef]);

  return (
    <TierScope
      ref={surfaceRef}
      accent={rarity.accent}
      edition={edition}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={`Introducing ${name}`}
      className="fixed inset-0 z-50 overflow-hidden bg-black text-foreground outline-none"
    >
      <PresentationMode active />
      <NoFilmYet stage={stage} name={name} />
      {(stage === "ending" || live) && (
        <PlacedCard place={film?.placeCard ?? stillPlace} foot={foot}>
          <HoloCard
            frontUrl={card?.front ?? null}
            backUrl={card?.back ?? null}
            name={name}
            rarity={rarity}
            edition={edition}
            tilt="hero"
            // Its light takes a WebGL context, and the film has to have given its own back.
            interactive={live}
            gestures={gyro ? LEANING : undefined}
            backContent={backContent}
          />
        </PlacedCard>
      )}
      {!over && (
        <div
          className={cn(
            "absolute inset-0 transition-opacity duration-200",
            stage === "ending" && "opacity-0",
          )}
        >
          <IntroFilmLayer
            url={playing.url}
            audio={playing.audio}
            foot={foot}
            onStart={(running) => {
              setFilm(running);
              setStage("film");
              // One started behind a locked screen is over at once, and has told nobody anything.
              if (!cue?.due || document.hidden) return;
              setHint(true);
              cue.said();
            }}
            onEnd={() => setStage("ending")}
            // Halfway through there is a card to go to. Before that there is nothing.
            // Asking again is for a film that did not come, and not for one that never will.
            onFail={(again) => setStage(film ? "ending" : again === "never" ? "still" : "failed")}
          />
        </div>
      )}
      {hint && stage === "film" && <SkipHint />}
      {film && stage === "film" && (
        <button
          type="button"
          aria-label="Skip"
          onClick={(e) => {
            // The live card is there a moment later, and a tap turns that over.
            swallowSecondTap(e);
            film.skip();
          }}
          className="absolute inset-0 cursor-default outline-none"
        />
      )}
      <ReplayButtons ref={buttonsRef} stage={stage} onAgain={onAgain} onDone={onDone} />
    </TierScope>
  );
}

/** Who it is about while it loads, and what became of it when it did not. */
function NoFilmYet({ stage, name }: { stage: Stage; name: string }) {
  if (stage !== "waiting" && stage !== "failed") return null;
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center px-6">
      {stage === "waiting" ? (
        <IntroductionTitle name={name} team={null} />
      ) : (
        <p role="alert" className="text-center text-body">
          The introduction didn&apos;t load.
        </p>
      )}
    </div>
  );
}

/**
 * How much of the screen the buttons take, up from its lower edge and with the room a phone keeps
 * there for itself. Read off them as they stand: their letters can be large, come late, or be given
 * another width by a phone that is turned.
 */
function useFoot(stage: Stage) {
  const buttons = useRef<HTMLDivElement>(null);
  const [foot, setFoot] = useState(0);
  // By the stage, which changes what is written there: the card is never drawn over the old answer.
  useLayoutEffect(() => {
    const row = buttons.current;
    if (!row) return undefined;
    const measure = () => setFoot(row.offsetHeight);
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(row, { box: "border-box" });
    return () => watcher.disconnect();
  }, [stage]);
  return [buttons, foot] as const;
}

/**
 * Not to be seen while the film plays: the whole screen is a button then. They have their place
 * already, though, because the film lands above them.
 */
function ReplayButtons({
  ref,
  stage,
  onAgain,
  onDone,
}: {
  ref: Ref<HTMLDivElement>;
  stage: Stage;
  onAgain: () => void;
  onDone: () => void;
}) {
  const coming = stage === "film" || stage === "ending";
  const leave = (e: MouseEvent) => {
    swallowSecondTap(e);
    onDone();
  };
  return (
    <div
      ref={ref}
      style={coming ? { visibility: "hidden" } : undefined}
      // For the focus trap, which does not look at what can be seen: Tab from the one big button
      // would be left to go on to these, and the browser passes them over and out of the film.
      inert={coming}
      className="absolute inset-x-0 bottom-0 flex flex-wrap justify-center gap-x-3 gap-y-2 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
    >
      {stage === "still" && (
        <p className="mx-auto w-full text-center text-sm" role="status">
          This browser can’t play it.
        </p>
      )}
      {stage === "waiting" ? (
        // Late, so that it does not flash by when the film is here already.
        <button
          type="button"
          onClick={leave}
          className="nf-btn nf-btn-alt nf-btn-sm animate-in fade-in fill-mode-backwards delay-700 duration-200"
        >
          Cancel
        </button>
      ) : (
        <>
          {stage !== "still" && (
            <button type="button" onClick={onAgain} className="nf-btn nf-btn-alt nf-btn-sm">
              {stage === "failed" ? "Try again" : "Play again"}
            </button>
          )}
          <button type="button" onClick={leave} className="nf-btn nf-btn-alt nf-btn-sm">
            Done
          </button>
        </>
      )}
    </div>
  );
}

/** Where the film left it, also after the phone has been turned. */
function PlacedCard({
  place,
  foot,
  children,
}: {
  place: RunningFilm["placeCard"];
  foot: number;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<ReturnType<RunningFilm["placeCard"]> | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const { clientWidth = 0, clientHeight = 0 } = frame.current ?? {};
      setAt(place(clientWidth, clientHeight, foot));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [place, foot]);
  return (
    <div ref={frame} className="absolute inset-0">
      {at && (
        // The live card is always 5:7, and the art is not quite: the two share a middle.
        <div
          className="absolute"
          style={{ left: at.x, top: at.y + (at.h - (at.w * 7) / 5) / 2, width: at.w }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
