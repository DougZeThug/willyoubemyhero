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
let atHand: typeof import("./actor").atHand;
let onCannotDraw: typeof import("./actor").onCannotDraw;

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
  ({ enter, atHand, onCannotDraw } = await import("./actor"));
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

  it("is given new dots on a sharper screen, where he is no bigger", () => {
    const actor = enter(host, "portrait", "blink", cues());
    const [on] = ofType("enter");
    vi.stubGlobal("devicePixelRatio", 2);
    window.dispatchEvent(new Event("resize"));
    expect(ofType("size")[0].width).toBeCloseTo(on.width * 2, -1);
    actor?.leave();
    vi.stubGlobal("devicePixelRatio", 1);
    window.dispatchEvent(new Event("resize"));
    expect(ofType("size")).toHaveLength(1);
  });

  it("is at hand once the worker has said a word, and is sent for by whoever asks", () => {
    expect(atHand()).toBe(false);
    expect(FakeWorker.made).toHaveLength(1);
    worker().say({ type: "awake" });
    expect(atHand()).toBe(true);
    worker().onerror?.();
    expect(atHand()).toBe(false);
  });
});

describe("where he can't be drawn", () => {
  it("leaves a browser without off-page canvases alone", () => {
    undo();
    expect(enter(host, "portrait", "blink", cues())).toBeNull();
    expect(atHand()).toBe(false);
    expect(host.childElementCount).toBe(0);
  });

  it("tells everybody once when the worker breaks, and never starts another", () => {
    const [first, second] = [cues(), cues()];
    enter(host, "portrait", "blink", first);
    enter(host, "figure", "shrug", second);
    worker().onerror?.();
    expect(first.onFail).toHaveBeenCalledOnce();
    expect(second.onFail).toHaveBeenCalledOnce();
    // Nothing left lying over the pictures, which are all there is now.
    expect(host.childElementCount).toBe(0);
    expect(worker().terminate).toHaveBeenCalled();
    expect(enter(host, "portrait", "blink", cues())).toBeNull();
    expect(FakeWorker.made).toHaveLength(1);
  });

  it("does not ask again on a device that has no way to draw on his canvas", () => {
    const he = cues();
    enter(host, "portrait", "blink", he);
    worker().say({ type: "awake" });
    worker().say({ id: worker().lead, type: "failed" });
    expect(he.onFail).toHaveBeenCalledOnce();
    expect(host.childElementCount).toBe(0);
    expect(atHand()).toBe(false);
    expect(enter(host, "portrait", "blink", cues())).toBeNull();
  });

  it("leaves the page as it was when the canvas can't be handed over", () => {
    HTMLCanvasElement.prototype.transferControlToOffscreen = () => {
      throw new Error("refused");
    };
    expect(enter(host, "portrait", "blink", cues())).toBeNull();
    expect(host.childElementCount).toBe(0);
    expect(atHand()).toBe(false);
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
    const told = vi.fn();
    onCannotDraw(told);
    expect(enter(host, "portrait", "blink", cues())).toBeNull();
    expect(host.childElementCount).toBe(0);
    // Or the button on his head would stay, with nobody in it to say hello.
    expect(told).toHaveBeenCalledTimes(1);
  });
});
