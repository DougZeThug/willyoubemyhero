import { prefersReducedMotionNow } from "@/lib/motion";
import { atHand, enter, type Actor } from "./actor";
import type { ClipName, StageName } from "./stages";

/**
 * One appearance: up, through `clip`, and gone, leaving nothing behind. Answers with what sends
 * him off early, or with null where he isn't coming.
 *
 * He isn't if he would have to be fetched first. He would turn up seconds after the thing he
 * came for, and nobody knew to expect him, so nobody is let down.
 */
export function visit(host: HTMLElement, stage: StageName, clip: ClipName): (() => void) | null {
  if (prefersReducedMotionNow() || !atHand()) return null;
  let actor: Actor | null = null;
  const gone = () => {
    actor?.leave();
    actor = null;
  };
  actor = enter(host, stage, clip, { onReady: () => undefined, onDone: gone, onFail: gone });
  if (!actor) return null;
  // Told before he has answered. The page is about to be busy with whatever he came for, and
  // the worker takes its messages in order whatever this thread is doing.
  actor.play(clip);
  return gone;
}
