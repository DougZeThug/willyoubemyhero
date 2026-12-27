// The foil pack under a finger, with a stand-in for its drawing. The rules of the tear are pinned
// in foil-ceremony.test.ts; this is that they reach the screen, and that whatever happens to the
// pack the cards are dealt once and handed over once.
import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FoilOpening } from "./foil-opening";
import { FOIL_AT } from "@/lib/foil-ceremony";
import type { ImageUrlSet } from "@/lib/media";
import { TAP, TEAR } from "@/lib/pack";
import { installFakeFoil, motionSwitch, PACK_BOX, stages } from "@/test/fake-foil";
import { settle } from "@/test/fake-webgl";

vi.mock("@/lib/foil-pack", () => import("@/test/fake-foil"));
vi.mock("@/lib/card-sfx", () => ({ cue: vi.fn(), playTearTick: vi.fn() }));

const art = (url: string): ImageUrlSet => ({ thumb: url, medium: url, large: url });
const BACK = art("/back.webp?token=a");

type Props = React.ComponentProps<typeof FoilOpening>;
async function renderFoil(over: Partial<Props> = {}) {
  const calls = {
    onTear: vi.fn(() => true),
    onDone: vi.fn(),
    onReady: vi.fn(),
    onFail: vi.fn(),
  };
  const ui = (more: Partial<Props> = {}) => (
    <FoilOpening
      seed="day:me"
      wrapUrl="/foil.webp"
      backUrl={BACK}
      slots={3}
      {...calls}
      {...over}
      {...more}
    />
  );
  const view = render(ui());
  await settle(50);
  return { ...view, ...calls, update: (more: Partial<Props>) => view.rerender(ui(more)) };
}

const pack = () => screen.getByRole("button", { name: "Tear the pack open" });
const sealed = () => screen.queryByRole("button", { name: "Tear the pack open" }) !== null;
const torn = () => screen.getByTestId("foil-pack").querySelector("button")?.dataset.torn;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

let pointer = 0;
/** Drag across the pack, from one share of its width to another, and let go. */
function drag(from: number, to: number) {
  const at = (share: number) => ({
    pointerId: pointer,
    clientX: PACK_BOX.left + share * PACK_BOX.width,
    clientY: PACK_BOX.top + 40,
  });
  pointer++;
  const target = pack();
  fireEvent.pointerDown(target, at(from));
  for (let i = 1; i <= 6; i++) fireEvent.pointerMove(target, at(from + ((to - from) * i) / 6));
  fireEvent.pointerUp(target, at(to));
}
const tap = () => drag(0.5, 0.5);

let restore: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  restore = installFakeFoil();
});
afterEach(() => {
  restore();
  vi.useRealTimers();
});

describe("getting ready", () => {
  it("says so once, when there is foil on the screen", async () => {
    const { onReady, onFail } = await renderFoil();
    await pass(500);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(stages[0].frames).toBeGreaterThan(0);
    expect(onFail).not.toHaveBeenCalled();
    expect(pack()).toBeInTheDocument();
  });

  it("measures the page by its canvas, which leaves out the scrollbar the window counts", async () => {
    await renderFoil();
    const { canvas, stage } = stages[0];
    Object.defineProperties(canvas, { clientWidth: { value: 1009 }, clientHeight: { value: 700 } });
    await pass(100);
    expect(stage.place).toHaveBeenLastCalledWith(expect.anything(), { w: 1009, h: 700 });
  });

  it("cannot be seen, reached or named while another pack is on screen", async () => {
    await renderFoil({ standby: true });
    const root = screen.getByTestId("foil-pack");
    expect(sealed()).toBe(false);
    expect(root).toHaveAttribute("inert");
    expect(root).toHaveClass("invisible");
    expect(stages[0].canvas).toHaveClass("invisible");
  });

  it.each([
    ["there is no WebGL2", { webgl: false }],
    ["the picture cannot be read", { readable: false }],
  ])("gives up once when %s", async (_, browser) => {
    restore();
    restore = installFakeFoil(browser);
    const { onFail, onReady } = await renderFoil();
    await pass(500);
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onReady).not.toHaveBeenCalled();
  });
});

describe("tearing it", () => {
  it("opens for a tap: the plainest thing to do to a pack", async () => {
    const { onTear } = await renderFoil();
    tap();
    expect(onTear).toHaveBeenCalledTimes(1);
    expect(sealed()).toBe(false);
  });

  it("does not take a thumb left resting on it for a tap", async () => {
    const { onTear } = await renderFoil();
    const at = { pointerId: 77, clientX: PACK_BOX.left + 100, clientY: PACK_BOX.top + 200 };
    const target = pack();
    // jsdom stamps an event with the real clock, which the fake one here does not move.
    const down = createEvent.pointerDown(target, at);
    const up = createEvent.pointerUp(target, at);
    Object.defineProperty(down, "timeStamp", { value: 1000 });
    Object.defineProperty(up, "timeStamp", { value: 1000 + TAP.ms + 1 });
    fireEvent(target, down);
    fireEvent(target, up);
    expect(onTear).not.toHaveBeenCalled();
    expect(torn()).toBe("0.00");
  });

  it("springs shut from a short pull", async () => {
    const { onTear } = await renderFoil();
    drag(0.1, 0.22);
    expect(torn()).toBe("0.00");
    await pass(500);
    expect(stages[0].stage.cloth.front).toBe(0);
    expect(onTear).not.toHaveBeenCalled();
  });

  it("keeps a longer one, and the next pull carries on from it", async () => {
    const { onTear } = await renderFoil();
    drag(0.1, 0.4);
    const first = Number(torn());
    expect(first).toBeGreaterThan(0.25);
    expect(first).toBeLessThan(TEAR.threshold);
    await pass(2000);
    expect(stages[0].stage.cloth.front).toBeCloseTo(first, 2);
    expect(sealed()).toBe(true);

    // From the middle again: far too short to open a sealed pack.
    drag(0.1, 0.45);
    expect(onTear).toHaveBeenCalledTimes(1);
    expect(sealed()).toBe(false);
  });

  it("does not open for a nudge on a pack that is nearly open", async () => {
    const { onTear } = await renderFoil();
    drag(0.05, 0.5);
    drag(0.5, 0.58);
    expect(onTear).not.toHaveBeenCalled();
    expect(Number(torn())).toBeLessThan(TEAR.threshold);
  });

  it("waits half torn when there is nothing to deal, and can be tried again", async () => {
    const onTear = vi.fn(() => false);
    const { onDone } = await renderFoil({ onTear });
    drag(0.05, 0.95);
    expect(onTear).toHaveBeenCalledTimes(1);
    expect(torn()).toBe("0.55");
    expect(sealed()).toBe(true);
    await pass(FOIL_AT.done + 500);
    expect(stages[0].stage.cloth.front).toBe(0.55);
    expect(onDone).not.toHaveBeenCalled();

    onTear.mockReturnValue(true);
    drag(0.3, 0.5);
    expect(onTear).toHaveBeenCalledTimes(2);
    expect(sealed()).toBe(false);
  });

  it("opens for Enter from wherever it is torn to", async () => {
    const { onTear } = await renderFoil();
    drag(0.1, 0.4);
    fireEvent.keyDown(pack(), { key: "Enter" });
    expect(onTear).toHaveBeenCalledTimes(1);
    await pass(20);
    expect(stages[0].stage.cloth.front).toBeGreaterThan(0.25);
    expect(screen.getByRole("button", { name: "Skip" })).toHaveFocus();
  });
});

const openIt = () => fireEvent.keyDown(pack(), { key: "Enter" });

describe("handing over", () => {
  it("gives the stand the deck where it left it, once", async () => {
    const { onTear, onDone } = await renderFoil();
    openIt();
    await pass(FOIL_AT.done - 200);
    expect(onDone).not.toHaveBeenCalled();
    await pass(3000);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onTear).toHaveBeenCalledTimes(1);
    const [from] = onDone.mock.calls[0];
    expect(from.cards).toHaveLength(3);
    expect(from.w).toBeGreaterThan(PACK_BOX.width * 0.8);
    expect(from.cards[0].cx).toBeCloseTo(PACK_BOX.left + PACK_BOX.width / 2, -1);
  });

  it("gives it nothing to catch for a skip, however often it is pressed", async () => {
    const { onDone } = await renderFoil();
    openIt();
    await pass(300);
    const skip = screen.getByRole("button", { name: "Skip" });
    fireEvent.click(skip);
    fireEvent.click(skip);
    await pass(FOIL_AT.done + 500);
    expect(onDone.mock.calls).toEqual([[null]]);
  });

  it("takes a touch on the pack for a skip only once the strip is off", async () => {
    const { onDone } = await renderFoil();
    const target = pack();
    openIt();
    await pass(100);
    fireEvent.pointerDown(target, { pointerId: 90 });
    expect(onDone).not.toHaveBeenCalled();
    await pass(FOIL_AT.parted + 100);
    fireEvent.pointerDown(target, { pointerId: 91 });
    expect(onDone.mock.calls).toEqual([[null]]);
  });

  it("ends when less motion is asked for half way", async () => {
    const motion = motionSwitch();
    const { onDone } = await renderFoil();
    openIt();
    await pass(300);
    act(() => motion.reduce());
    await pass(FOIL_AT.done + 500);
    expect(onDone.mock.calls).toEqual([[null]]);
  });
});

describe("what changes around it", () => {
  it("keeps the pack, and its tear, when the back of its cards is signed again", async () => {
    const { update, onReady } = await renderFoil();
    drag(0.1, 0.4);
    const was = torn();
    update({ backUrl: art("/back.webp?token=b") });
    await settle(50);
    expect(stages).toHaveLength(1);
    expect(stages[0].stopped).toBe(false);
    expect(torn()).toBe(was);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Partial<Props>]>([
    ["a new day or a new person", { seed: "day2:me" }],
    ["another wrapper", { wrapUrl: "/other.webp" }],
  ])("starts a new pack for %s, on a canvas of its own", async (_, change) => {
    const { update, onReady, onFail } = await renderFoil();
    drag(0.1, 0.4);
    update(change);
    await settle(50);
    expect(stages).toHaveLength(2);
    expect(stages[0].stopped).toBe(true);
    expect(stages[1].canvas).not.toBe(stages[0].canvas);
    expect(stages[1].seed).toBe(change.seed ?? "day:me");
    expect(torn()).toBeUndefined();
    // Each says which pack it drew, so the word of the old one is never taken for the new.
    const said = onReady.mock.calls.map(([key]) => key);
    expect(new Set(said).size).toBe(2);
    expect(onFail).not.toHaveBeenCalled();
  });

  it("changes nothing once it is torn: the opening still ends, once", async () => {
    const { update, onTear, onDone, onFail } = await renderFoil();
    openIt();
    await pass(300);
    update({ seed: "day2:you", backUrl: null });
    await settle(50);
    expect(stages).toHaveLength(1);
    expect(stages[0].stopped).toBe(false);
    await pass(FOIL_AT.done + 500);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone.mock.calls[0][0]).not.toBeNull();
    expect(onTear).toHaveBeenCalledTimes(1);
    expect(onFail).not.toHaveBeenCalled();
  });
});

describe("when the drawing goes away", () => {
  const ways: [string, () => void][] = [
    ["the context is lost", () => stages[0].canvas.dispatchEvent(new Event("webglcontextlost"))],
    ["a frame throws", () => (stages[0].breaks = true)],
  ];

  it.each(ways)("hands a sealed pack back once, when %s", async (_, lose) => {
    const { onFail, onDone } = await renderFoil();
    act(lose);
    act(lose);
    const { frames } = stages[0];
    await pass(1000);
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    expect(stages[0].frames).toBe(frames);
  });

  it.each(ways)("ends a torn one with its cards, once, when %s", async (_, lose) => {
    const { onFail, onDone } = await renderFoil();
    openIt();
    await pass(300);
    act(lose);
    await pass(FOIL_AT.done + 500);
    expect(onDone.mock.calls).toEqual([[null]]);
    expect(onFail).not.toHaveBeenCalled();
  });

  it("lets go of the GPU when the screen is left", async () => {
    const { unmount, onFail, onDone } = await renderFoil();
    unmount();
    expect(stages[0].stopped).toBe(true);
    await pass(1000);
    expect(onFail).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });
});
