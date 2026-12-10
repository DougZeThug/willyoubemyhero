// `view.current.zoom` drives gestures and `zoom` state drives chrome; written together, they once
// disagreed, losing gestures or chrome with no visible symptom.
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { DOUBLE_TAP_ZOOM, MIN_ZOOM, SWIPE } from "@/lib/zoom";
import { useCardZoom } from "./use-card-zoom";

/** A pointer event as the hook reads one; jsdom lacks pointer capture, so `?.` takes the real
 * pre-capture branch. */
function pointer(id: number, x: number, y: number) {
  return {
    pointerId: id,
    clientX: x,
    clientY: y,
    currentTarget: {},
  } as unknown as React.PointerEvent;
}

/** A throw across the card, in the units `swipeDirection` reads. */
function throwCard(h: ReturnType<typeof useCardZoom>["handlers"], dx: number) {
  act(() => h.onPointerDown(pointer(1, 200, 200)));
  act(() => h.onPointerMove(pointer(1, 200 + dx, 200)));
  act(() => h.onPointerUp(pointer(1, 200 + dx, 200)));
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
