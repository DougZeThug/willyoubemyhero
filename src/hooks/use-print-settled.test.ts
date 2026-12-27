import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePrintSettled } from "./use-print-settled";

const images: EventTarget[] = [];

describe("usePrintSettled", () => {
  beforeEach(() => {
    images.length = 0;
    vi.useFakeTimers();
    vi.stubGlobal(
      "Image",
      class extends EventTarget {
        src = "";
        constructor() {
          super();
          images.push(this);
        }
      },
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // A picture that is not coming must not take the pack's button with it.
  it.each(["load", "error"])("is settled on %s", (event) => {
    const { result } = renderHook(() => usePrintSettled("/foil.webp"));
    expect(result.current).toBe(false);
    act(() => void images[0]?.dispatchEvent(new Event(event)));
    expect(result.current).toBe(true);
  });

  it("does not wait for ever on slow data", () => {
    const { result } = renderHook(() => usePrintSettled("/foil.webp"));
    act(() => vi.advanceTimersByTime(2400));
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(200));
    expect(result.current).toBe(true);
  });

  it("starts again for another picture", () => {
    const { result, rerender } = renderHook(({ url }) => usePrintSettled(url), {
      initialProps: { url: "/one.webp" },
    });
    act(() => void images[0]?.dispatchEvent(new Event("load")));
    rerender({ url: "/two.webp" });
    expect(result.current).toBe(false);
    act(() => void images[0]?.dispatchEvent(new Event("load")));
    expect(result.current).toBe(false);
  });
});
