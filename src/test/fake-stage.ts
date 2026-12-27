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

/**
 * The highest point `draw` puts ink on, in the space it draws in. Control points count as ink, so
 * this errs high, which is the safe side for somebody who is meant to be out of sight.
 */
export function highestInk(draw: (pen: OffscreenCanvasRenderingContext2D) => void): number {
  /** Where a point's y comes from: the second row of the pen's matrix. */
  let row = { x: 0, y: 1, at: 0, clipped: false };
  const kept: (typeof row)[] = [];
  let path: number[] = [];
  let top = Infinity;
  const mark = (x: number, y: number) => path.push(row.x * x + row.y * y + row.at);
  const points = (...at: number[]) => {
    for (let i = 0; i + 1 < at.length; i += 2) mark(at[i] ?? NaN, at[i + 1] ?? NaN);
  };
  const ring = (x: number, y: number, rx: number, ry = rx) =>
    points(x - rx, y - ry, x + rx, y - ry, x - rx, y + ry, x + rx, y + ry);
  const ink = () => {
    if (!row.clipped) top = Math.min(top, ...path);
  };
  const pen: Record<string, (...args: number[]) => void> = {
    save: () => void kept.push({ ...row }),
    restore: () => void (row = kept.pop() ?? row),
    translate: (x = 0, y = 0) => void (row.at += row.x * x + row.y * y),
    scale: (x = 1, y = 1) => void (row = { ...row, x: row.x * x, y: row.y * y }),
    rotate: (a = 0) => {
      const [c, s] = [Math.cos(a), Math.sin(a)];
      row = { ...row, x: row.x * c + row.y * s, y: row.y * c - row.x * s };
    },
    beginPath: () => void (path = []),
    clip: () => void (row.clipped = true),
    moveTo: points,
    lineTo: points,
    quadraticCurveTo: points,
    bezierCurveTo: points,
    arcTo: (x1 = 0, y1 = 0, x2 = 0, y2 = 0) => points(x1, y1, x2, y2),
    arc: (x = 0, y = 0, r = 0) => ring(x, y, r),
    ellipse: (x = 0, y = 0, rx = 0, ry = 0) => ring(x, y, Math.max(rx, ry)),
    fill: ink,
    stroke: ink,
  };
  draw(
    new Proxy({} as Record<string, unknown>, {
      get: (own, name: string) =>
        own[name] ?? pen[name] ?? (() => ({ addColorStop: () => undefined })),
    }) as unknown as OffscreenCanvasRenderingContext2D,
  );
  return top;
}
