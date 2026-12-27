import { vi } from "vitest";
import type { FromWorker, ToWorker } from "@/lib/mascot/messages";

/*
 * jsdom has no worker and no way to hand a canvas to one, so the mascot is a picture in every
 * other test, as he is on a browser without them. These two give him what he needs.
 */

/** Stands in for the worker: keeps what it was told, and answers when the test says so. */
export class FakeWorker {
  static made: FakeWorker[] = [];
  told: ToWorker[] = [];
  onmessage: ((event: { data: FromWorker }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate = vi.fn();
  constructor() {
    FakeWorker.made.push(this);
  }
  postMessage(message: ToWorker) {
    this.told.push(message);
  }
  say(message: FromWorker) {
    this.onmessage?.({ data: message });
  }
  /** The actor that came on last. */
  get lead(): number {
    return this.told.filter((m) => m.type === "enter").at(-1)?.id ?? -1;
  }
  get played() {
    return this.told.flatMap((m) => (m.type === "play" ? [m.clip] : []));
  }
}

/** Gives the browser a worker and off-page drawing. Undo with `vi.unstubAllGlobals()` and this. */
export function fakeStage(): () => void {
  FakeWorker.made = [];
  vi.stubGlobal("Worker", FakeWorker);
  const spot = HTMLCanvasElement.prototype as { transferControlToOffscreen?: () => unknown };
  spot.transferControlToOffscreen = () => ({});
  return () => {
    delete spot.transferControlToOffscreen;
    vi.unstubAllGlobals();
  };
}

/** A pen that draws nothing and writes down every number it was given. */
export function fakePen(width = 100, height = 100) {
  const numbers: number[] = [];
  const calls: string[] = [];
  const kept: Record<string, unknown> = { canvas: { width, height } };
  const pen = new Proxy(kept, {
    get: (target, name: string) => {
      if (name in target) return target[name];
      return (...args: unknown[]) => {
        calls.push(name);
        for (const arg of args) if (typeof arg === "number") numbers.push(arg);
        return { addColorStop: () => undefined };
      };
    },
    set: (target, name: string, value) => {
      if (typeof value === "number") numbers.push(value);
      target[name] = value;
      return true;
    },
  });
  return { pen: pen as unknown as OffscreenCanvasRenderingContext2D, numbers, calls };
}
