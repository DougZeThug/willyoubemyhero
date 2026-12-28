import { useEffect, useRef, useState } from "react";
import { PackCardBack } from "@/components/pack-card-back";
import { GripHold, SeamGrip } from "@/components/seam-grip";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { cue, playTearTick } from "@/lib/card-sfx";
import {
  cardLayer,
  createFoilDirector,
  FOIL_AT,
  FOIL_TEAR,
  packKey,
  strokeFront,
  type FoilDirector,
} from "@/lib/foil-ceremony";
import type { FoilStage } from "@/lib/foil-pack";
import type { ImageUrlSet } from "@/lib/media";
import { TAP } from "@/lib/pack";
import type { PackHandoff } from "@/lib/pack-handoff";
import { cn } from "@/lib/utils";

/** One crinkle each time the tear gets this much further. */
const TICK_EVERY = 0.07;
/** Resting foil is drawn at half rate: it only sways, and a phone in a hand gets warm. */
const RESTING_FRAME_MS = 30;
const ART_W = 760;
const ART_H = 1140;

/** The pack's print, cropped to the pack the way `object-cover` would. */
function printOf(image: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = ART_W;
  canvas.height = ART_H;
  const scale = Math.max(ART_W / image.naturalWidth, ART_H / image.naturalHeight);
  const w = image.naturalWidth * scale;
  const h = image.naturalHeight * scale;
  canvas.getContext("2d")?.drawImage(image, (ART_W - w) / 2, (ART_H - h) / 2, w, h);
  return canvas;
}

type Stroke = {
  id: number;
  startX: number;
  startY: number;
  from: number;
  x: number;
  at: number;
  /** The furthest it has been from where it landed, in pixels. */
  far: number;
  began: number;
};

/**
 * The pack as a piece of foil: torn along the finger, emptied, and let fall.
 *
 * Three layers. The cards are ordinary elements, so the stand can catch them. The
 * foil is one canvas in front of them that takes no touches. The pack itself, as
 * far as a finger, a keyboard or a screen reader is concerned, is a button.
 */
export function FoilOpening({
  seed,
  wrapUrl,
  backUrl,
  slots,
  standby = false,
  waiting = false,
  openRef,
  onTear,
  onDone,
  onReady,
  onFail,
}: {
  seed: string;
  /** The print on the foil. Never the back of a card: that is what is inside. */
  wrapUrl: string;
  /** The back every card in the pack wears. Null for the game's own. */
  backUrl: ImageUrlSet | null;
  slots: number;
  /** Getting ready behind the pack that is on screen: drawn, but not seen or reached. */
  standby?: boolean;
  /** On screen, with no pack to open yet: seen, and not to be torn. */
  waiting?: boolean;
  /** Filled with the way to open this pack without touching it, while it is the one on screen. */
  openRef?: React.RefObject<(() => void) | null>;
  /** Deal the pack. False when there is nothing to deal yet. */
  onTear: () => boolean;
  /** `from` is where the deck was left, or null for a skip. */
  onDone: (from: PackHandoff | null) => void;
  /** The foil is on screen. */
  onReady?: (key: string) => void;
  /** This browser cannot draw it. The caller shows the CSS pack instead. */
  onFail: () => void;
}) {
  const packRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gripRef = useRef<HTMLDivElement>(null);
  const skipRef = useRef<HTMLButtonElement>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const stageRef = useRef<FoilStage | null>(null);
  const directorRef = useRef<FoilDirector | null>(null);
  const strokeRef = useRef<Stroke | null>(null);
  const paceRef = useRef(1.5);
  const doneRef = useRef(false);
  const [opening, setOpening] = useState(false);
  const shut = !opening && (standby || waiting);
  /** It is the pack on the stand, and can be torn. */
  const ripe = !opening && !shut;
  const reduced = usePrefersReducedMotion();
  // Read by the frame loop, which outlives the render that started it.
  const callbacks = useRef({ onTear, onDone, onReady, onFail });
  callbacks.current = { onTear, onDone, onReady, onFail };
  // The pack on screen, kept whatever happens once it is torn: the cards are dealt, and
  // this has to end in them. Their back is kept with it, or an address signed again
  // halfway through would blink on every card in the air.
  const key = packKey(seed, wrapUrl);
  const [pack, setPack] = useState({ key, seed, wrapUrl, backUrl });
  if (!opening && (pack.key !== key || pack.backUrl !== backUrl))
    setPack({ key, seed, wrapUrl, backUrl });
  const art = pack.wrapUrl;

  function finish(hand: boolean) {
    if (doneRef.current) return;
    doneRef.current = true;
    const box = packRef.current?.getBoundingClientRect();
    const cards = directorRef.current?.cards ?? [];
    const front = cards[0];
    if (!hand || !box || !front) {
      callbacks.current.onDone(null);
      return;
    }
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    callbacks.current.onDone({
      w: front.w * box.width,
      cards: cards.map((c) => ({
        cx: cx + c.x * box.width,
        cy: cy + c.y * box.width,
        w: c.w * box.width,
        rotate: c.rotate,
      })),
    });
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    packRef.current?.removeAttribute("data-torn");
    // An object, so the check after an await is not taken for one that cannot change.
    const life = { on: true };
    let frame = 0;
    let last = 0;
    let lastTop = 0;
    let ready = false;

    const lost = () => {
      if (!life.on) return;
      life.on = false;
      cancelAnimationFrame(frame);
      // Sealed, there is another pack to show. Torn, the cards are dealt already.
      if (directorRef.current?.at == null) callbacks.current.onFail();
      else finish(false);
    };

    const draw = (now: number) => {
      const stage = stageRef.current;
      const director = directorRef.current;
      const box = packRef.current?.getBoundingClientRect();
      if (!stage || !director || !box || box.width === 0) return;
      const resting = director.at == null && !strokeRef.current && !stage.cloth.restless;
      // The page scrolling under it is not rest: the canvas does not scroll with the page.
      if (last && resting && box.top === lastTop && now - last < RESTING_FRAME_MS) return;
      const dt = last ? Math.min((now - last) / 1000, 0.25) : 1 / 60;
      last = now;
      lastTop = box.top;
      const cx = box.left + box.width / 2;
      const cy = box.top + box.height / 2;
      // Not the window's size, which counts a scrollbar the canvas stops short of.
      stage.place({ cx, cy, w: box.width }, { w: canvas.clientWidth, h: canvas.clientHeight });
      director.advance(dt);
      const ms = director.at;
      stage.cards = ms == null || ms < FOIL_AT.parted ? [] : director.cards.map((c) => ({
        cx: cx + c.x * box.width,
        cy: cy + c.y * box.width,
        w: c.w * box.width,
        h: c.w * box.width * 1.4,
        rotate: c.rotate,
      })); // prettier-ignore
      director.cards.forEach((c, i) => {
        const el = cardRefs.current[i];
        if (!el) return;
        const scale = c.w / 0.84;
        el.style.transform = `translate(-50%, -50%) translate(${(c.x * box.width).toFixed(2)}px, ${(c.y * box.width).toFixed(2)}px) rotate(${c.rotate.toFixed(3)}deg) scale(${scale.toFixed(4)})`;
        el.style.zIndex = String(cardLayer(i, director.cards.length, ms ?? 0));
        el.style.visibility = ms == null ? "hidden" : "visible";
      });
      stage.frame(Math.min(dt, 0.05));
      if (gripRef.current) gripRef.current.style.opacity = stage.cloth.front > 0.02 ? "0" : "1";
      if (!ready) {
        ready = true;
        callbacks.current.onReady?.(pack.key);
      }
    };
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      try {
        draw(now);
      } catch {
        lost();
      }
    };

    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = art;
    void (async () => {
      try {
        const [{ createFoilStage }] = await Promise.all([
          import("@/lib/foil-pack"),
          image.decode(),
        ]);
        if (!life.on) return;
        const stage = createFoilStage(canvas, printOf(image), pack.seed);
        if (!stage) throw new Error("no WebGL2");
        stageRef.current = stage;
        directorRef.current = createFoilDirector({
          actor: stage,
          seed: pack.seed,
          count: slots,
          onCue: cue,
          onDone: () => finish(true),
        });
        canvas.addEventListener("webglcontextlost", lost);
        frame = requestAnimationFrame(loop);
      } catch {
        lost();
      }
    })();

    return () => {
      life.on = false;
      cancelAnimationFrame(frame);
      canvas.removeEventListener("webglcontextlost", lost);
      stageRef.current?.stop();
      stageRef.current = null;
      directorRef.current = null;
      strokeRef.current = null;
    };
    // One pack, one stage. `slots` cannot change without the seed changing too.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pack.key]);

  useEffect(() => {
    if (opening) skipRef.current?.focus({ preventScroll: true });
  }, [opening]);

  // Asked for halfway through, less motion means the end of this one.
  useEffect(() => {
    if (opening && reduced) finish(false);
  }, [opening, reduced]);

  /** Leave the tear's position where a browser test can read it. */
  function mark(front: number) {
    packRef.current?.setAttribute("data-torn", front.toFixed(2));
  }

  function open() {
    const director = directorRef.current;
    if (!director || director.at != null) return;
    strokeRef.current = null;
    if (stageRef.current) stageRef.current.finger = null;
    if (!callbacks.current.onTear()) {
      director.refuse();
      mark(FOIL_TEAR.refused);
      return;
    }
    director.commit(paceRef.current);
    setOpening(true);
  }

  // The button under the pack opens whichever pack is on screen.
  useEffect(() => {
    if (!openRef || standby) return;
    openRef.current = open;
    return () => {
      openRef.current = null;
    };
  });

  function pointAt(e: React.PointerEvent<HTMLButtonElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    return { box, u: (e.clientX - box.left) / box.width, v: (e.clientY - box.top) / box.height };
  }

  function onPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    const stage = stageRef.current;
    const director = directorRef.current;
    if (!stage || !director) return;
    if (director.at != null) {
      if (director.at > FOIL_AT.parted) finish(false);
      return;
    }
    if (strokeRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    strokeRef.current = { id: e.pointerId, startX: e.clientX, startY: e.clientY, from: stage.cloth.front, x: e.clientX, at: e.timeStamp, far: 0, began: e.timeStamp }; // prettier-ignore
    const { u, v } = pointAt(e);
    stage.finger = { x: u, y: v };
  }

  function onPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    const stage = stageRef.current;
    const director = directorRef.current;
    const stroke = strokeRef.current;
    if (!stage || !director) return;
    const { box, u, v } = pointAt(e);
    if (stroke?.id !== e.pointerId) {
      // A mouse passing over the pack leans it, as the cards do.
      if (e.pointerType === "mouse" && director.at == null) stage.finger = { x: u, y: v };
      return;
    }
    stroke.far = Math.max(
      stroke.far,
      Math.hypot(e.clientX - stroke.startX, e.clientY - stroke.startY),
    );
    stage.finger = { x: u, y: v };
    const before = stage.cloth.front;
    const { front, commits } = strokeFront({ from: stroke.from, startX: stroke.startX, x: e.clientX, width: box.width }); // prettier-ignore
    const since = Math.max(1, e.timeStamp - stroke.at) / 1000;
    paceRef.current += ((e.clientX - stroke.x) / box.width / since - paceRef.current) * 0.4;
    stroke.x = e.clientX;
    stroke.at = e.timeStamp;
    const up = (stroke.startY - e.clientY) / box.width;
    const hand = { x: 0, y: Math.max(-0.12, Math.min(0.35, up * 0.6)), z: Math.max(0, Math.min(0.15, up * 0.2)) }; // prettier-ignore
    director.hold(hand, Math.max(front, before));
    if (Math.floor(front / TICK_EVERY) > Math.floor(before / TICK_EVERY)) playTearTick();
    if (commits) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      open();
    }
  }

  function onPointerEnd(e: React.PointerEvent<HTMLButtonElement>) {
    const stroke = strokeRef.current;
    if (stroke?.id !== e.pointerId) return;
    strokeRef.current = null;
    const stage = stageRef.current;
    if (!stage) return;
    stage.finger = null;
    // Not a touch the browser took away for a scroll, which ends the same way.
    if (e.type === "pointerup" && stroke.far < TAP.px && e.timeStamp - stroke.began < TAP.ms) {
      open();
      return;
    }
    const { front } = stage.cloth;
    directorRef.current?.hold(null, front);
    mark(front < FOIL_TEAR.keeps ? 0 : front);
  }

  return (
    <>
      <div
        data-testid="foil-pack"
        inert={shut}
        // In the same place as the pack it stands in for, so neither moves the other.
        className={cn("nf-pack-here relative z-10 w-(--pk-unit)", standby && "invisible")}
      >
        <button
          ref={packRef}
          type="button"
          // Named only while it is the pack: there is never a second one to tear.
          aria-label={ripe ? "Tear the pack open" : undefined}
          aria-hidden={!ripe || undefined}
          tabIndex={opening ? -1 : 0}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            open();
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse" && !strokeRef.current && stageRef.current)
              stageRef.current.finger = null;
          }}
          className={cn(
            "block aspect-[2/3] w-full touch-none select-none rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-primary",
            !opening && "cursor-grab active:cursor-grabbing",
          )}
        >
          {ripe && <GripHold className="-rotate-4" />}
        </button>
        {Array.from({ length: slots }, (_, i) => (
          <div
            key={i}
            ref={(el) => {
              cardRefs.current[i] = el;
            }}
            aria-hidden
            data-testid="opening-card"
            className="invisible pointer-events-none absolute left-1/2 top-1/2 aspect-[5/7] w-[84%] rounded-xl border border-line shadow-[0_18px_34px_-14px_oklch(0_0_0/75%)] will-change-transform"
          >
            <PackCardBack art={pack.backUrl} />
          </div>
        ))}
      </div>
      <canvas
        // A canvas whose WebGL has been stopped cannot be drawn on again.
        key={pack.key}
        ref={canvasRef}
        aria-hidden
        className={cn(
          "pointer-events-none fixed inset-0 z-20 h-full w-full",
          standby && "invisible",
        )}
      />
      {ripe && (
        <div className="nf-pack-here pointer-events-none relative z-30 aspect-[2/3] w-(--pk-unit) -rotate-4">
          <SeamGrip ref={gripRef} />
        </div>
      )}
      {opening && (
        <>
          <p role="status" className="sr-only">
            Opening your pack.
          </p>
          <button
            ref={skipRef}
            type="button"
            onClick={() => finish(false)}
            className="nf-pack-skip"
          >
            Skip
          </button>
        </>
      )}
    </>
  );
}
