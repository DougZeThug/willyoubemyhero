import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { MASCOT, POSES } from "@/lib/brand";
import { canDraw, enter, onCannotDraw, type Actor } from "@/lib/mascot/actor";
import { betweenActs, idleAct } from "@/lib/mascot/habits";
import type { ClipName, StageName } from "@/lib/mascot/stages";
import { cn } from "@/lib/utils";

/**
 * What stands in his place: the picture, nothing yet because he is about to come up, or him.
 * The picture is always in the page and is all there is with motion turned down, on a browser
 * that can't draw off the page, and before the script arrives.
 */
type Show = "picture" | "coming" | "live";

/** An entrance nobody has seen start in this long is too late. The picture takes over. */
const PATIENCE_MS = 600;

interface Act {
  stage: StageName;
  clip: ClipName;
  /** He comes up from nowhere, so the picture must not be standing there first. */
  entrance: boolean;
  /** From being ready to moving. */
  delayMs: number;
  /** For a screen people come back to all day: how long until he does it again. */
  restMs?: number;
}

const ACTS = {
  // After the receipt's own heading has slid in, so there is one thing to look at at a time.
  cheer: { stage: "figure", clip: "celebrate", entrance: true, delayMs: 220 },
  shrug: { stage: "figure", clip: "shrug", entrance: true, delayMs: 0 },
  // Long enough to have read that there is nothing here.
  read: { stage: "reader", clip: "peek", entrance: false, delayMs: 700 },
  // Once the page has settled, and it is the name on the pass that has been read first.
  cards: { stage: "dealer", clip: "fan", entrance: false, delayMs: 900, restMs: 5 * 60_000 },
} as const satisfies Partial<Record<keyof typeof POSES, Act>>;

/** When each act that has a rest was last on, wherever in the app that was. */
const lastOn = new Map<ClipName, number>();
/** And what it was last on for. See `once`. */
const lastFor = new Map<ClipName, string>();

/** A pose that is acted out once, when it arrives, and then holds still. */
export function LivePose({
  pose,
  acts = true,
  once,
  className,
}: {
  pose: keyof typeof ACTS;
  /** Whether there is something to act out. If not he is a picture, as he is everywhere else. */
  acts?: boolean;
  /** Names the occasion. He acts it out once, however often he is taken away and put back in it. */
  once?: string;
  className?: string;
}) {
  const { stage, clip, entrance, delayMs, restMs = 0 }: Act = ACTS[pose];
  const reduced = usePrefersReducedMotion();
  const host = useRef<HTMLSpanElement>(null);
  const [show, setShow] = useState<Show>("picture");
  /** Motion turned off and on again is not another pack. */
  const acted = useRef(false);
  /** Beside the effect and not in it: a new occasion must not take him off in the middle of this one. */
  const occasion = useRef(once);
  useLayoutEffect(() => {
    occasion.current = once;
  }, [once]);

  // Before the first paint: a picture that is there for one frame and then climbs in from below
  // is the one thing this must not do.
  useLayoutEffect(() => {
    const spot = host.current;
    if (!acts || reduced || acted.current || !spot || !canDraw()) return;
    if (occasion.current !== undefined && lastFor.get(clip) === occasion.current) return;
    if (restMs && performance.now() - (lastOn.get(clip) ?? -Infinity) < restMs) return;
    let timer = 0;
    const picture = () => {
      window.clearTimeout(timer);
      setShow("picture");
    };
    const actor = enter(spot, stage, clip, {
      onReady: () => {
        window.clearTimeout(timer);
        // He takes the picture's place on the frame he starts to move. He stands as it does to
        // within a dot or so, and that is only seen on somebody who is keeping still.
        timer = window.setTimeout(() => {
          setShow("live");
          acted.current = true;
          lastOn.set(clip, performance.now());
          if (occasion.current !== undefined) lastFor.set(clip, occasion.current);
          actor?.play(clip);
        }, delayMs);
      },
      onFail: picture,
    });
    if (!actor) return;
    if (entrance) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the server draws the picture, so the page has to as well, until it can tell that he is coming
      setShow("coming");
      timer = window.setTimeout(() => {
        actor.leave();
        setShow("picture");
      }, PATIENCE_MS);
    }
    return () => {
      picture();
      actor.leave();
    };
  }, [acts, reduced, stage, clip, entrance, delayMs, restMs]);

  return (
    <span ref={host} data-show={show} className={cn("nf-live w-[92px]", className)}>
      <img
        src={POSES[pose]}
        width={288}
        height={288}
        alt=""
        decoding="async"
        draggable={false}
        className="h-auto w-full"
      />
    </span>
  );
}

/** Long enough for the screen to have arrived and been looked at. */
const FIRST_ACT_MS = 2600;
/** Taps closer together than this get a blink. The grin is worth something because it is rare. */
const GREETING_REST_MS = 20_000;

/** For somebody who can't see him answer. */
const ANSWER: Partial<Record<ClipName, string>> = {
  greet: "He straightens his crown, looks at you and grins.",
  doubleBlink: "He blinks at you.",
};

/**
 * Whether the head in the masthead can do anything here, and so whether it is worth pressing.
 * Not on the server, which can't know, and not until the page is awake enough to answer.
 */
export function useLively(): boolean {
  const able = useSyncExternalStore(onCannotDraw, canDraw, () => false);
  return !usePrefersReducedMotion() && able;
}

/**
 * The head in the masthead. He blinks now and then, and once in a while sees to his crown.
 * Tapped, he straightens it, looks at whoever that was, and grins.
 *
 * A button of his own, beside the way home and not on it. For a place where `useLively`.
 */
export function LiveMascot({
  className,
  offstage,
  greetedRef,
}: {
  className?: string;
  /** Something else has the screen. He keeps still for as long as it does. */
  offstage: boolean;
  /** When he last grinned at somebody. Kept by the masthead, which outlasts him when motion is turned off. */
  greetedRef: RefObject<number>;
}) {
  const reduced = usePrefersReducedMotion();
  const host = useRef<HTMLSpanElement>(null);
  const tapped = useRef<() => void>(undefined);
  const away = useRef(offstage);
  const [show, setShow] = useState<Show>("picture");
  const [answer, setAnswer] = useState("");

  useEffect(() => {
    away.current = offstage;
  }, [offstage]);

  useEffect(() => {
    const spot = host.current;
    if (reduced || !spot || !canDraw()) return;
    let actor: Actor | null = null;
    let ready = false;
    let playing: ClipName | null = null;
    /** Whether somebody tapped for what is playing, or he thought of it himself. */
    let asked = false;
    let timer = 0;

    const wait = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(act, ms);
    };
    const play = (clip: ClipName, byTap: boolean) => {
      window.clearTimeout(timer);
      playing = clip;
      asked = byTap;
      if (ready) {
        actor?.play(clip);
        return;
      }
      // Drawn for the first time when he is first wanted, so opening the app never waits for him.
      actor ??= enter(spot, "portrait", "blink", {
        onReady: () => {
          ready = true;
          setShow("live");
          // Something may have taken the screen since he was sent for. A tap is still answered.
          if (asked || !away.current) {
            if (playing) actor?.play(playing);
            return;
          }
          playing = null;
          wait(betweenActs(Math.random()));
        },
        onDone: () => {
          playing = null;
          setAnswer("");
          wait(betweenActs(Math.random()));
        },
        onFail: () => setShow("picture"),
      });
    };
    function act() {
      if (away.current || document.visibilityState !== "visible") {
        wait(betweenActs(Math.random()));
        return;
      }
      play(idleAct(Math.random()), false);
    }

    tapped.current = () => {
      if (playing === "greet") return;
      const now = performance.now();
      const again = now - greetedRef.current < GREETING_REST_MS;
      if (!again) greetedRef.current = now;
      const clip = again ? "doubleBlink" : "greet";
      setAnswer(ANSWER[clip] ?? "");
      play(clip, true);
    };
    wait(FIRST_ACT_MS);
    return () => {
      window.clearTimeout(timer);
      tapped.current = undefined;
      actor?.leave();
      setShow("picture");
    };
  }, [reduced, greetedRef]);

  return (
    <>
      <button
        type="button"
        aria-label="Say hello to the mascot"
        onClick={() => tapped.current?.()}
        className={cn("grid cursor-pointer place-items-center", className)}
      >
        <span ref={host} data-show={show} className="nf-live w-full">
          <img
            src={MASCOT.src}
            width={MASCOT.width}
            height={MASCOT.height}
            alt=""
            // It takes the place of the same picture, so it has to be there on the same frame.
            decoding="sync"
            draggable={false}
            className="h-auto w-full"
          />
        </span>
      </button>
      <span role="status" className="sr-only">
        {answer}
      </span>
    </>
  );
}
