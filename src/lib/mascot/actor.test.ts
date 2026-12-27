import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeWorker, fakeStage } from "@/test/fake-stage";
import type { ToWorker } from "./messages";
import { STAGES } from "./stages";

let undo: () => void;
let resized: (() => void)[];
let host: HTMLElement;
let size: number;
/** Fresh each time: the module holds the one worker, and remembers a browser that failed. */
let enter: typeof import("./actor").enter;

beforeEach(async () => {
  undo = fakeStage();
  resized = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(call: () => void) {
        resized.push(call);
      }
      observe() {}
      disconnect() {
        resized = [];
      }
    },
  );
  size = 50;
  host = document.createElement("span");
  Object.defineProperty(host, "offsetWidth", { get: () => size });
  vi.resetModules();
  ({ enter } = await import("./actor"));
});
afterEach(() => undo());

const cues = () => ({ onReady: vi.fn(), onDone: vi.fn(), onFail: vi.fn() });
const worker = () => FakeWorker.made[0];
const ofType = <T extends ToWorker["type"]>(type: T) =>
  worker().told.filter((m): m is Extract<ToWorker, { type: T }> => m.type === type);

describe("a mascot on the page", () => {
  it("lies over his picture with room round it, at the screen's own dots", () => {
    enter(host, "portrait", "blink", cues());
    const { portrait } = STAGES;
    const canvas = host.querySelector("canvas");
    expect(parseFloat(canvas?.style.left ?? "")).toBeCloseTo((portrait.x / portrait.size) * 100);
    expect(parseFloat(canvas?.style.width ?? "")).toBeCloseTo((portrait.w / portrait.size) * 100);
    const [on] = ofType("enter");
    expect(on).toMatchObject({ stage: "portrait", opening: "blink" });
    expect(on.width).toBe(Math.round((50 * portrait.w) / portrait.size));
  });

  it("shares one worker, and hears only about himself", () => {
    const [first, second] = [cues(), cues()];
    enter(host, "portrait", "blink", first);
    const one = worker().lead;
    enter(host, "figure", "shrug", second)?.play("shrug");
    const two = worker().lead;
    expect(FakeWorker.made).toHaveLength(1);
    expect(ofType("play")).toEqual([{ id: two, type: "play", clip: "shrug" }]);

    worker().say({ id: one, type: "ready" });
    worker().say({ id: two, type: "done", clip: "shrug" });
    expect(first.onReady).toHaveBeenCalledOnce();
    expect(first.onDone).not.toHaveBeenCalled();
    expect(second.onReady).not.toHaveBeenCalled();
    expect(second.onDone).toHaveBeenCalledWith("shrug");
  });

  it("takes his canvas with him and hears nothing more", () => {
    const he = cues();
    const actor = enter(host, "portrait", "blink", he);
    actor?.leave();
    expect(host.querySelector("canvas")).toBeNull();
    expect(ofType("leave")).toHaveLength(1);
    worker().say({ id: worker().lead, type: "ready" });
    expect(he.onReady).not.toHaveBeenCalled();
  });

  it("is given new dots when he is made bigger, and not when nothing changed", () => {
    enter(host, "portrait", "blink", cues());
    for (const call of resized) call();
    expect(ofType("size")).toHaveLength(0);
    size = 60;
    for (const call of resized) call();
    expect(ofType("size")).toHaveLength(1);
  });
});

describe("where he can't be drawn", () => {
  it("leaves a browser without off-page canvases alone", () => {
    undo();
    expect(enter(host, "portrait", "blink", cues())).toBeNull();
    expect(host.childElementCount).toBe(0);
  });

  it("tells everybody once when the worker breaks, and never starts another", () => {
    const [first, second] = [cues(), cues()];
    enter(host, "portrait", "blink", first);
    enter(host, "figure", "shrug", second);
    worker().onerror?.();
    expect(first.onFail).toHaveBeenCalledOnce();
    expect(second.onFail).toHaveBeenCalledOnce();
    expect(worker().terminate).toHaveBeenCalled();
    expect(enter(host, "portrait", "blink", cues())).toBeNull();
    expect(FakeWorker.made).toHaveLength(1);
  });

  it("takes a browser that refuses the worker for one without", () => {
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("refused");
        }
      },
    );
    expect(enter(host, "portrait", "blink", cues())).toBeNull();
    expect(host.childElementCount).toBe(0);
  });
});
