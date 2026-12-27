import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { fakePen } from "@/test/fake-stage";
import type { FromWorker, ToWorker } from "./messages";

// The worker talks through its global, which under a test is the window.
const heard: FromWorker[] = [];
const first: FromWorker[] = [];
const frames: ((now: number) => void)[] = [];
let tell: (message: ToWorker) => void;
beforeAll(async () => {
  vi.stubGlobal("postMessage", (message: FromWorker) => heard.push(message));
  vi.stubGlobal("requestAnimationFrame", (tick: (now: number) => void) => frames.push(tick));
  await import("./mascot.worker");
  first.push(...heard);
  tell = (data) => (window.onmessage as (event: { data: ToWorker }) => void)({ data });
});
beforeEach(() => {
  heard.length = 0;
  frames.length = 0;
});

const canvas = (pen: unknown = fakePen().pen) =>
  ({ width: 0, height: 0, getContext: () => pen }) as unknown as OffscreenCanvas;
const come = (id: number, on = canvas()) => {
  tell({
    id,
    type: "enter",
    canvas: on,
    stage: "portrait",
    opening: "blink",
    width: 60,
    height: 50,
  });
  return on;
};
/** Runs the clock until nobody asks for another frame. */
function run() {
  let now = 0;
  while (frames.length && now < 20_000) frames.shift()?.((now += 1000 / 60));
  return now;
}

it("says it is there before anybody has come on", () => {
  expect(first).toEqual([{ type: "awake" }]);
});

it("is drawn standing, and says so, before anything moves", () => {
  const on = come(1);
  expect([on.width, on.height]).toEqual([60, 50]);
  expect(heard).toEqual([{ id: 1, type: "ready" }]);
  expect(frames).toHaveLength(0);
});

it("asks for frames only for as long as somebody is moving", () => {
  come(2);
  come(3);
  tell({ id: 2, type: "play", clip: "blink" });
  tell({ id: 3, type: "play", clip: "greet" });
  expect(frames).toHaveLength(1);
  run();
  expect(heard.slice(2)).toEqual([
    { id: 2, type: "done", clip: "blink" },
    { id: 3, type: "done", clip: "greet" },
  ]);
  expect(frames).toHaveLength(0);

  tell({ id: 2, type: "play", clip: "blink" });
  expect(frames).toHaveLength(1);
  run();
});

it("forgets who has left, in the middle of a clip as well", () => {
  come(4);
  tell({ id: 4, type: "play", clip: "blink" });
  tell({ id: 4, type: "leave" });
  tell({ id: 4, type: "play", clip: "blink" });
  run();
  expect(heard).toEqual([{ id: 4, type: "ready" }]);
});

it("takes new dots while standing still", () => {
  const on = come(5);
  tell({ id: 5, type: "size", width: 90, height: 80 });
  expect([on.width, on.height]).toEqual([90, 80]);
});

it("says so where there is no pen", () => {
  come(6, canvas(null));
  expect(heard).toEqual([{ id: 6, type: "failed" }]);
});
