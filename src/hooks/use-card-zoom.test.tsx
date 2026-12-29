// `view.current.zoom` drives gestures and `zoom` state drives chrome; written together, they once
// disagreed, losing gestures or chrome with no visible symptom.
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { DOUBLE_TAP_ZOOM, MIN_ZOOM, SWIPE } from "@/lib/zoom";
import { useCardZoom } from "./use-card-zoom";

/** A pointer event as the hook reads one; jsdom lacks pointer capture, so `?.` takes the real
 * pre-capture branch. */
function pointer(id: number, x: number, y: number, timeStamp = 0) {
  return {
    pointerId: id,
    clientX: x,
    clientY: y,
    timeStamp,
    currentTarget: {},
  } as unknown as React.PointerEvent;
}

/** A throw across the card, in the units `swipeDirection` reads. */
function throwCard(h: ReturnType<typeof useCardZoom>["handlers"], dx: number) {
  act(() => h.onPointerDown(pointer(1, 200, 200)));
  act(() => h.onPointerMove(pointer(1, 200 + dx, 200)));
  act(() => h.onPointerUp(pointer(1, 200 + dx, 200)));
}

/** A click at that moment, and whether it gets to the card. */
function clicks(h: ReturnType<typeof useCardZoom>["handlers"], timeStamp: number) {
  const event = { timeStamp, preventDefault: vi.fn(), stopPropagation: vi.fn() };
  h.onClickCapture(event as unknown as React.MouseEvent);
  return event.stopPropagation.mock.calls.length === 0;
}

describe("useCardZoom", () => {
  it("still answers a swipe after a pinch that ended a hair above 1x", () => {
    // 1.0004 is inside the state dedup but the ref took it, silently dropping swipe and
    // pull-to-close.
    const onSwipe = vi.fn();
    const onVerticalSwipe = vi.fn();
    const { result } = renderHook(() => useCardZoom({ onSwipe, onVerticalSwipe }));

    act(() => result.current.zoomTo(MIN_ZOOM + 0.0004));

    expect(result.current.zoom).toBe(MIN_ZOOM);
    expect(result.current.zoomed).toBe(false);
    throwCard(result.current.handlers, -(SWIPE.dist + 20));
    expect(onSwipe).toHaveBeenCalledWith(1);
  });

  it("comes back out of the magnified chrome when reset lands under the dead band", () => {
    // The stickier mirror: state at 1.0005, reset() writes 1 and the dedup refuses, leaving
    // `zoomed` stuck.
    const { result } = renderHook(() => useCardZoom({}));

    act(() => result.current.zoomTo(DOUBLE_TAP_ZOOM));
    expect(result.current.zoomed).toBe(true);

    act(() => result.current.zoomTo(MIN_ZOOM + 0.0005));
    act(() => result.current.reset());

    expect(result.current.zoom).toBe(MIN_ZOOM);
    expect(result.current.zoomed).toBe(false);
  });

  it("still treats a drag as a pan once the card is genuinely zoomed", () => {
    // The snap must not swallow a real zoom. Well clear of the dead band, a throw
    // is a pan and must never navigate.
    const onSwipe = vi.fn();
    const { result } = renderHook(() => useCardZoom({ onSwipe }));

    act(() => result.current.zoomTo(DOUBLE_TAP_ZOOM));
    throwCard(result.current.handlers, -(SWIPE.dist + 20));

    expect(onSwipe).not.toHaveBeenCalled();
    expect(result.current.zoomed).toBe(true);
  });
});

describe("a finger that rests on the card before it moves", () => {
  /** Down, a rest, and then ten even moves of 160 ms altogether. */
  function drag(rest: number, dx: number, dy: number, restless = 0) {
    const on = { onSwipe: vi.fn(), onVerticalSwipe: vi.fn(), onTap: vi.fn() };
    const { result, unmount } = renderHook(() => useCardZoom(on));
    const h = result.current.handlers;
    act(() => h.onPointerDown(pointer(1, 200, 200)));
    act(() => h.onPointerMove(pointer(1, 200, 200 + restless, rest / 2)));
    for (let i = 1; i <= 10; i++)
      act(() => h.onPointerMove(pointer(1, 200 + (dx * i) / 10, 200 + (dy * i) / 10, rest + 16 * i))); // prettier-ignore
    act(() => h.onPointerUp(pointer(1, 200 + dx, 200 + dy, rest + 170)));
    unmount();
    return on;
  }

  it.each([
    [0, 90],
    [0, -90],
    [90, 0],
    [-90, 0],
  ])("leans the card and goes nowhere, whichever way it ends (%s, %s)", (dx, dy) => {
    // The fourth of a second under a throw's limit that is left after the rest is all it took.
    const held = drag(400, dx, dy);
    expect(held.onSwipe).not.toHaveBeenCalled();
    expect(held.onVerticalSwipe).not.toHaveBeenCalled();
    // No finger is quite still.
    const restless = drag(400, dx, dy, 4);
    expect(restless.onSwipe).not.toHaveBeenCalled();
    expect(restless.onVerticalSwipe).not.toHaveBeenCalled();
  });

  it("is still a throw when it sets off at once", () => {
    expect(drag(0, 0, 90).onVerticalSwipe).toHaveBeenCalledWith(1);
    expect(drag(0, -90, 0).onSwipe).toHaveBeenCalledWith(1);
    expect(drag(200, 0, 90).onVerticalSwipe).toHaveBeenCalledWith(1);
  });

  it("does not end in the click a mouse makes by letting go, and swallows no other", () => {
    const { result } = renderHook(() => useCardZoom({ onSwipe: vi.fn() }));
    const h = result.current.handlers;
    const click = () => clicks(h, 900);
    const lean = (pointerType: "mouse" | "touch") => {
      const at = (x: number, ms: number) => ({ ...pointer(1, x, 200, ms), pointerType });
      act(() => h.onPointerDown(at(200, 0)));
      act(() => h.onPointerMove(at(240, 500)));
      act(() => h.onPointerUp(at(240, 900)));
    };
    lean("mouse");
    expect([click(), click()]).toEqual([false, true]);
    // A finger that has moved makes none, so the next one is somebody pressing the card.
    lean("touch");
    expect(click()).toBe(true);
  });
});

describe("the click a lift ends in", () => {
  it("is kept off the card after a swipe, and a key pressed later is not", () => {
    // A finger that swiped makes no click, so nothing came to take this one's place.
    const { result } = renderHook(() => useCardZoom({ onSwipe: vi.fn() }));
    const h = result.current.handlers;
    throwCard(h, -(SWIPE.dist + 20));
    expect(clicks(h, 5)).toBe(false);
    throwCard(h, -(SWIPE.dist + 20));
    expect(clicks(h, 2_000)).toBe(true);
  });
});

describe("a finger that is down while the card under it changes", () => {
  it("neither turns the next one, nor throws it, nor clicks it", () => {
    vi.useFakeTimers();
    try {
      for (const dx of [0, -(SWIPE.dist + 20)]) {
        const on = { onSwipe: vi.fn(), onVerticalSwipe: vi.fn(), onTap: vi.fn() };
        const { result } = renderHook(() => useCardZoom(on));
        const h = result.current.handlers;
        act(() => h.onPointerDown(pointer(1, 200, 200)));
        act(() => result.current.forget());
        act(() => h.onPointerMove(pointer(1, 200 + dx, 200, 50)));
        act(() => h.onPointerUp(pointer(1, 200 + dx, 200, 60)));
        expect(clicks(h, 60)).toBe(false);
        vi.runAllTimers();
        expect([on.onSwipe, on.onVerticalSwipe, on.onTap].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]); // prettier-ignore
        // And the next press is that card's own.
        act(() => h.onPointerDown(pointer(1, 200, 200, 100)));
        act(() => h.onPointerUp(pointer(1, 200, 200, 150)));
        vi.runAllTimers();
        expect(on.onTap).toHaveBeenCalledTimes(1);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
