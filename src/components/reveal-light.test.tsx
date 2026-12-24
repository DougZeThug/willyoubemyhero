// The light behind the card, with a stand-in for its drawing: it is told each step and the turn
// once, it idles in between, and a browser that cannot draw it still gets a glow.
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RevealLight } from "./reveal-light";
import type { LeakLight } from "@/lib/leak-light";
import type { LightStep } from "@/lib/reveal-ladder";
import { settle } from "@/test/fake-webgl";

const drawn = vi.hoisted(() => ({
  light: null as null | Record<
    "climb" | "release" | "out" | "frame" | "stop",
    ReturnType<typeof vi.fn>
  >,
  dark: true,
}));
vi.mock("@/lib/leak-light", () => ({
  createLeakLight: () =>
    drawn.light && {
      ...drawn.light,
      get dark() {
        return drawn.dark;
      },
    },
}));

const STEP_1: LightStep = { step: 1, colour: "oklch(0.86 0.015 230)" };
const STEP_2: LightStep = { step: 2, colour: "oklch(0.82 0.14 210)" };
const light = () => drawn.light as unknown as { [K in keyof LeakLight]: ReturnType<typeof vi.fn> };
const show = (at: LightStep, turned = false) => (
  <RevealLight at={at} turned={turned} flipMs={1100} />
);
const glow = (root: HTMLElement) => root.querySelector<HTMLElement>("div[aria-hidden]");

beforeEach(() => {
  vi.useFakeTimers();
  drawn.dark = true;
  drawn.light = { climb: vi.fn(), release: vi.fn(), out: vi.fn(), frame: vi.fn(), stop: vi.fn() };
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a browser that can draw it", () => {
  it("is told each step, and then the turn", async () => {
    const { container, rerender } = render(show(null));
    await settle(50);
    expect(light().climb).not.toHaveBeenCalled();
    rerender(show(STEP_1));
    rerender(show(STEP_2));
    rerender(show(STEP_2, true));
    expect(light().climb.mock.calls).toEqual([
      [1, STEP_1?.colour],
      [2, STEP_2?.colour],
    ]);
    expect(light().release).toHaveBeenCalledExactlyOnceWith(1.1);
    expect(glow(container)).toBeNull();
  });

  it("puts the light out when its card has gone", async () => {
    const { rerender } = render(show(STEP_1));
    await settle(50);
    rerender(show(STEP_1, true));
    expect(light().out).not.toHaveBeenCalled();
    // The next card, face down, with its own climb still to come.
    rerender(show(null));
    expect(light().out).toHaveBeenCalledTimes(1);
  });

  it("catches up on a step taken before it was ready", async () => {
    render(show(STEP_2));
    expect(light().climb).not.toHaveBeenCalled();
    await settle(50);
    expect(light().climb).toHaveBeenCalledExactlyOnceWith(2, STEP_2?.colour);
  });

  it("draws while it is lit and stops when it is out", async () => {
    const { rerender } = render(show(null));
    await settle(500);
    const idle = light().frame.mock.calls.length;
    await settle(500);
    expect(light().frame.mock.calls.length).toBe(idle);
    drawn.dark = false;
    rerender(show(STEP_1));
    await settle(200);
    expect(light().frame.mock.calls.length).toBeGreaterThan(idle + 5);
  });

  it("lets go of the GPU when the stand goes", async () => {
    const { unmount } = render(show(null));
    await settle(50);
    unmount();
    expect(light().stop).toHaveBeenCalledTimes(1);
  });
});

describe("a browser that cannot", () => {
  it("gets a glow in the step's colour, which goes with the turn", async () => {
    drawn.light = null;
    const { container, rerender } = render(show(null));
    await settle(50);
    expect(glow(container)).toBeNull();
    rerender(show(STEP_2));
    expect(glow(container)?.style.boxShadow).toContain("oklch(0.82 0.14 210)");
    rerender(show(STEP_2, true));
    expect(glow(container)).toBeNull();
  });

  it("falls back to the same glow when the context is lost half way", async () => {
    const { container } = render(show(STEP_1));
    await settle(50);
    expect(glow(container)).toBeNull();
    act(() => void container.querySelector("canvas")?.dispatchEvent(new Event("webglcontextlost")));
    expect(glow(container)).not.toBeNull();
  });

  // Last, because the light stays missing for whatever runs after it.
  it("gets the same glow when the code that draws it never arrives", async () => {
    vi.resetModules();
    vi.doMock("@/lib/leak-light", () => {
      throw new Error("Failed to fetch dynamically imported module");
    });
    const { container } = render(show(STEP_2));
    await settle(50);
    expect(glow(container)?.style.boxShadow).toContain("oklch(0.82 0.14 210)");
  });
});
