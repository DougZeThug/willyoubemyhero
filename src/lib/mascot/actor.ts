import type { FromWorker, ToWorker } from "./messages";
import { STAGES, type ClipName, type StageName } from "./stages";

/** The page's end of a mascot that is being drawn in the worker. */
export interface Actor {
  play: (clip: ClipName) => void;
  /** Off the page, canvas and all. */
  leave: () => void;
}

interface Cues {
  /** He can be seen: the picture he stands in for can go. */
  onReady: () => void;
  onDone?: (clip: ClipName) => void;
  /** He cannot be drawn on this device, now or later. */
  onFail: () => void;
}

/** More dots than this and nobody can tell, except the battery. */
const MAX_DPR = 3;

let worker: Worker | null = null;
let broken = false;
/** The worker's script has arrived and runs. Until then an actor may be seconds away. */
let awake = false;
let ids = 0;
const waiting = new Map<number, Cues>();
const watching = new Set<() => void>();

function giveUp() {
  broken = true;
  awake = false;
  worker?.terminate();
  worker = null;
  const all = [...waiting.values()];
  waiting.clear();
  for (const cues of all) cues.onFail();
  for (const told of watching) told();
}

/** One worker for every mascot on the page, started by the first of them. */
function theWorker(): Worker | null {
  if (worker || broken) return worker;
  try {
    worker = new Worker(new URL("./mascot.worker.ts", import.meta.url), { type: "module" });
  } catch {
    broken = true;
    return null;
  }
  worker.onerror = giveUp;
  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    if (data.type === "awake") {
      awake = true;
      return;
    }
    const cues = waiting.get(data.id);
    if (data.type === "ready") cues?.onReady();
    else if (data.type === "done") cues?.onDone?.(data.clip);
    // A canvas that can't be drawn on won't be any better the next time, and whoever asks
    // whether he is at hand would go on waiting for somebody who never shows.
    else giveUp();
  };
  return worker;
}

/** Whether this browser can draw off the page, and hasn't failed at it yet. */
export const canDraw = () =>
  !broken &&
  typeof Worker !== "undefined" &&
  typeof HTMLCanvasElement !== "undefined" &&
  "transferControlToOffscreen" in HTMLCanvasElement.prototype;

/** Calls back when `canDraw` has turned out to be a no after all. */
export function onCannotDraw(told: () => void): () => void {
  watching.add(told);
  return () => watching.delete(told);
}

/**
 * Whether he can come on this instant, which is a question only somebody who can't wait for him
 * has to ask. Asking sends for him, so the answer is yes by the next time.
 */
export function atHand(): boolean {
  return canDraw() && theWorker() !== null && awake;
}

/**
 * Puts a mascot over `host`, which is the size of the picture he stands in for. Null where
 * a canvas cannot be drawn on from a worker: there the picture is all there is, and that is fine.
 */
export function enter(
  host: HTMLElement,
  stageName: StageName,
  opening: ClipName,
  cues: Cues,
): Actor | null {
  if (!canDraw()) return null;
  const drawing = theWorker();
  if (!drawing) return null;
  const stage = STAGES[stageName];
  const canvas = document.createElement("canvas");
  let offscreen: OffscreenCanvas;
  try {
    offscreen = canvas.transferControlToOffscreen();
  } catch {
    giveUp();
    return null;
  }
  canvas.className = "nf-live-canvas";
  // The picture under it is decoration, and says so with an empty alt. A canvas has none.
  canvas.setAttribute("aria-hidden", "true");
  const share = (part: number) => `${((part / stage.size) * 100).toFixed(3)}%`;
  Object.assign(canvas.style, {
    left: share(stage.x),
    top: share(stage.y),
    width: share(stage.w),
    height: share(stage.h),
  });
  const dots = () => {
    const dot = Math.min(MAX_DPR, window.devicePixelRatio || 1) / stage.size;
    return {
      width: Math.max(1, Math.round(host.offsetWidth * stage.w * dot)),
      height: Math.max(1, Math.round(host.offsetWidth * stage.h * dot)),
    };
  };
  host.append(canvas);
  const id = (ids += 1);
  const send = (message: ToWorker, transfer: Transferable[] = []) =>
    drawing.postMessage(message, transfer);
  let size = dots();
  const resize = () => {
    const next = dots();
    if (next.width === size.width && next.height === size.height) return;
    size = next;
    send({ id, type: "size", ...next });
  };
  // His picture grows with the window. A window that moves to a sharper screen keeps its size
  // and gets a resize all the same.
  const watch = new ResizeObserver(resize);
  const leave = () => {
    watch.disconnect();
    window.removeEventListener("resize", resize);
    waiting.delete(id);
    send({ id, type: "leave" });
    canvas.remove();
  };
  waiting.set(id, {
    ...cues,
    onFail: () => {
      leave();
      cues.onFail();
    },
  });
  send({ id, type: "enter", canvas: offscreen, stage: stageName, opening, ...size }, [offscreen]);
  watch.observe(host);
  window.addEventListener("resize", resize);

  return { play: (clip) => send({ id, type: "play", clip }), leave };
}
