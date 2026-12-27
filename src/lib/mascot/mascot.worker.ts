import type { FromWorker, ToWorker } from "./messages";
import { Performer } from "./performer";
import { STAGES, type ClipName } from "./stages";

/*
 * Draws him away from the page.
 *
 * Every moment he is wanted is a moment the page is busy: a receipt being laid out, a card
 * being turned into a picture, which holds a phone's main thread for a third of a second. Out
 * here none of that costs him a frame.
 */

const page = self as unknown as {
  postMessage: (message: FromWorker) => void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
  requestAnimationFrame?: (tick: (now: number) => void) => number;
};

const cast = new Map<
  number,
  { canvas: OffscreenCanvas; performer: Performer; clip: ClipName | null }
>();
let running = false;

const nextFrame = (tick: (now: number) => void) => {
  if (page.requestAnimationFrame) page.requestAnimationFrame(tick);
  else setTimeout(() => tick(performance.now()), 1000 / 60);
};

/** Only while somebody is moving. A mascot standing still costs nothing at all. */
function tick(now: number) {
  let moving = false;
  for (const [id, actor] of cast) {
    if (!actor.clip) continue;
    if (actor.performer.tick(now)) {
      moving = true;
      continue;
    }
    const { clip } = actor;
    actor.clip = null;
    page.postMessage({ id, type: "done", clip });
  }
  running = moving;
  if (moving) nextFrame(tick);
}

page.onmessage = ({ data }) => {
  if (data.type === "enter") {
    const { id, canvas, stage, opening, width, height } = data;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      page.postMessage({ id, type: "failed" });
      return;
    }
    const performer = new Performer(ctx, STAGES[stage]);
    performer.stand(opening);
    cast.set(id, { canvas, performer, clip: null });
    page.postMessage({ id, type: "ready" });
    return;
  }
  const actor = cast.get(data.id);
  if (!actor) return;
  if (data.type === "leave") {
    cast.delete(data.id);
  } else if (data.type === "size") {
    actor.canvas.width = data.width;
    actor.canvas.height = data.height;
    actor.performer.redraw();
  } else {
    actor.clip = data.clip;
    actor.performer.play(data.clip);
    if (!running) {
      running = true;
      nextFrame(tick);
    }
  }
};
page.postMessage({ type: "awake" });
