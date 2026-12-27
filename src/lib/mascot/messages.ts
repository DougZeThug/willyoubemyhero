import type { ClipName, StageName } from "./stages";

/** What the page says to the worker, about the actor called `id`. */
export type ToWorker =
  | {
      id: number;
      type: "enter";
      canvas: OffscreenCanvas;
      stage: StageName;
      /** Whose first moment he stands in until he is told to play something. */
      opening: ClipName;
      width: number;
      height: number;
    }
  | { id: number; type: "size"; width: number; height: number }
  | { id: number; type: "play"; clip: ClipName }
  | { id: number; type: "leave" };

export type FromWorker =
  /** The script has arrived and runs. Said once, before anybody has come on. */
  | { type: "awake" }
  /** He is drawn and can be shown. */
  | { id: number; type: "ready" }
  /** The clip is over and he is standing still. */
  | { id: number; type: "done"; clip: ClipName }
  /** No drawing here on this device. The picture stays. */
  | { id: number; type: "failed" };
