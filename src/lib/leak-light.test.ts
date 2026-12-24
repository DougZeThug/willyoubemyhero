// The light behind the card, read off the numbers it hands the shader. One light serves the whole
// pack, so what is pinned is that no climb carries anything over from the card before it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLeakLight, type LeakLight } from "./leak-light";
import { secretLadder } from "./reveal-ladder";
import { nth } from "./utils";
import { installFakeWebGl, type FakeWebGl } from "@/test/fake-webgl";

const FRAME = 1 / 60;
const [WHITE] = secretLadder("common").steps;
const TOP = secretLadder("mythic").steps;

let webgl: FakeWebGl;
let light: LeakLight;
beforeEach(() => {
  webgl = installFakeWebGl();
  light = createLeakLight(document.createElement("canvas"))!;
});
afterEach(() => {
  webgl.restore();
});

/** What is drawn over the next `n` frames. The clock runs on, and only sways what is lit. */
function frames(n: number) {
  const { uniforms } = nth(webgl.contexts, 0);
  return Array.from({ length: n }, () => {
    light.frame(FRAME);
    const { uTime: _, ...drawn } = uniforms;
    return drawn;
  });
}

describe("the next card's climb", () => {
  it.each([
    ["once the last light is out", 300, true],
    ["while the last light is still going out", 20, false],
  ])("starts from the dark in its own first colour, %s", (_, later, dark) => {
    light.climb(1, WHITE!);
    const first = frames(30);
    TOP.forEach((colour, i) => {
      light.climb(i + 1, colour);
      frames(25);
    });
    light.release(1.1);
    frames(later);
    expect(light.dark).toBe(dark);

    light.climb(1, WHITE!);
    expect(frames(30)).toEqual(first);
  });

  it("finds the last card's light out by the time it is there to be lit", () => {
    TOP.forEach((colour, i) => {
      light.climb(i + 1, colour);
      frames(25);
    });
    // Turned, and stepped past at once.
    light.release(1.1);
    frames(4);
    light.out();
    const last = nth(frames(24), 23);
    expect(last.uLit).toBeLessThan(0.01);
    expect(last.uBurst).toBe(0);
    expect(last.uDoor).toBe(0);
    expect(light.dark).toBe(true);
  });

  it("keeps what it had from one step of a climb to the next", () => {
    light.climb(1, WHITE!);
    const before = nth(frames(30), 29);
    light.climb(2, TOP[1]!);
    const after = nth(frames(1), 0);
    expect(after.uLit).toBeGreaterThanOrEqual(before.uLit as number);
    expect(after.uStep).toBeGreaterThan(before.uStep as number);
  });
});
