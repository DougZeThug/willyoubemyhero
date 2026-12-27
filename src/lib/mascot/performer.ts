import { CLIPS } from "./clips";
import type { HandPose, Pose } from "./pose";
import { drawMascot } from "./rig";
import type { Ctx } from "./shapes";
import type { ClipName, Stage } from "./stages";
import { ramp } from "./timing";

/** Seconds a new clip takes to grow out of one it interrupts. */
const TAKEOVER = 0.14;
/** A gap longer than this is the phone being busy, not a frame. He waits rather than skips. */
const STALL_MS = 120;
const FRAME_MS = 1000 / 60;

/** Part of the way from one pose to another. What only one of them has comes from `b`. */
function between<T>(a: T, b: T, share: number): T {
  if (typeof a === "number" && typeof b === "number") return (a + (b - a) * share) as T;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return b;
  if (Array.isArray(b)) {
    return b.map((item, i) => between((a as unknown[])[i] ?? item, item, share)) as T;
  }
  const out = { ...b };
  for (const key of Object.keys(b) as (keyof T)[]) out[key] = between(a[key], b[key], share);
  return out;
}

/** The moment he was in when something else came up, and where each hand then goes back to. */
interface Leaving {
  pose: Pose;
  home: HandPose[];
}

/**
 * `next`, grown out of what he was doing. A hand it has no use for is not dropped in mid-air: it
 * goes back out of sight, which is where every clip that needs one brings it from.
 */
function takenOver({ pose, home }: Leaving, next: Pose, share: number): Pose {
  const spare = pose.hands.slice(next.hands.length).map((hand, i) => ({
    ...(home[next.hands.length + i] ?? hand),
    // In front of him until it is off his face, and behind him after that.
    front: hand.front && share < 0.5,
  }));
  return between(pose, { ...next, hands: [...next.hands, ...spare] }, share);
}

/**
 * One mascot on one canvas: which clip he is in, and where in it.
 *
 * Told the time from outside and never asking for it, so it runs the same off a screen's
 * refresh, off a test and off a film being drawn a frame at a time.
 */
export class Performer {
  private clip: ClipName | null = null;
  private start: number | null = null;
  private last = 0;
  private leaving: Leaving | null = null;
  private pose: Pose | null = null;

  constructor(
    private readonly ctx: Ctx,
    private readonly stage: Stage,
  ) {}

  /** Stands as he will at the start of `clip`, for a canvas nobody has seen yet. */
  stand(clip: ClipName): void {
    this.draw(CLIPS[clip].pose(0));
  }

  /** The canvas was given new dots, which wipes it. */
  redraw(): void {
    if (this.pose) this.draw(this.pose);
  }

  play(clip: ClipName): void {
    const { clip: before, pose, leaving } = this;
    if (before && pose) {
      const rest = CLIPS[before].pose(0).hands;
      // Interrupted twice in a row, a hand can still be on its way out of the clip before last.
      const home = pose.hands.map((hand, i) => rest[i] ?? leaving?.home[i] ?? hand);
      this.leaving = { pose, home };
    } else this.leaving = null;
    this.clip = clip;
    this.start = null;
  }

  /** Draws him as he is at `now`, in milliseconds. False once he has nothing left to do. */
  tick(now: number): boolean {
    if (!this.clip) return false;
    if (this.start === null) this.start = now;
    else if (now - this.last > STALL_MS) this.start += now - this.last - FRAME_MS;
    this.last = now;
    const clip = CLIPS[this.clip];
    const t = Math.min((now - this.start) / 1000, clip.length);
    const pose = clip.pose(t);
    this.draw(
      this.leaving && t < TAKEOVER ? takenOver(this.leaving, pose, ramp(t, 0, TAKEOVER)) : pose,
    );
    if (t < clip.length) return true;
    this.clip = null;
    this.leaving = null;
    return false;
  }

  private draw(pose: Pose): void {
    const { ctx, stage } = this;
    this.pose = pose;
    const { width, height } = ctx.canvas;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.scale(width / stage.w, height / stage.h);
    ctx.translate(-stage.x, -stage.y);
    if (stage.floor === undefined) {
      drawMascot(ctx, pose);
      return;
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(stage.x, stage.y, stage.w, stage.floor - stage.y);
    ctx.clip();
    drawMascot(ctx, pose);
    ctx.restore();
  }
}
