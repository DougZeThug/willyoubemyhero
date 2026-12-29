// Which drags on a card are the page's and which stay the card's. The browser's half of it, the
// scrolling itself, is in e2e/big-collection.spec.ts with a real finger.
import { useRef } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { useSwipeScroll } from "./use-swipe-scroll";

function Print() {
  const frame = useRef<HTMLDivElement>(null);
  useSwipeScroll(frame, ".page");
  return (
    <div className="page" data-testid="page">
      <div ref={frame} data-testid="print" />
    </div>
  );
}

/** A finger down, then these moves of it; true where the card kept the last one. */
function drag(
  { left, at }: { left: number; at: number },
  moves: { dx?: number; dy: number; ms: number }[],
  fingers = 1,
) {
  const { unmount } = render(<Print />);
  const page = screen.getByTestId("page");
  Object.defineProperties(page, {
    scrollHeight: { value: 800 + left },
    clientHeight: { value: 800 },
    scrollTop: { value: at },
  });
  const touch = (type: string, x: number, y: number, ms: number) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    const points = Array.from({ length: fingers }, () => ({ clientX: x, clientY: y }));
    Object.defineProperties(event, { touches: { value: points }, timeStamp: { value: ms } });
    screen.getByTestId("print").dispatchEvent(event);
    return event.defaultPrevented;
  };
  touch("touchstart", 100, 300, 1000);
  let kept = false;
  for (const { dx = 0, dy, ms } of moves) kept = touch("touchmove", 100 + dx, 300 + dy, 1000 + ms);
  unmount();
  return kept;
}

describe("useSwipeScroll", () => {
  const middle = { left: 400, at: 150 };

  it("leaves a swipe either way to a page that can still go there", () => {
    expect(drag(middle, [{ dy: -12, ms: 20 }])).toBe(false);
    expect(drag(middle, [{ dy: 12, ms: 20 }])).toBe(false);
    expect(drag({ left: 400, at: 0 }, [{ dy: -12, ms: 20 }])).toBe(false);
    // To its end and on: the page's still, so a flick there opens nothing.
    expect(drag({ left: 400, at: 400 }, [{ dy: -12, ms: 20 }])).toBe(false);
  });

  it("keeps a pull down at the top, and every drag where there is nothing to scroll", () => {
    expect(drag({ left: 400, at: 0 }, [{ dy: 12, ms: 20 }])).toBe(true);
    expect(drag({ left: 0, at: 0 }, [{ dy: -12, ms: 20 }])).toBe(true);
  });

  it("keeps the drag of a finger that rested first, to the end of it", () => {
    const rested = { dy: -12, ms: 420 };
    expect(drag(middle, [rested])).toBe(true);
    expect(drag(middle, [{ dy: -2, ms: 40 }, rested, { dy: -90, ms: 900 }])).toBe(true);
  });

  it("does not change its mind about a swipe that slows down", () => {
    expect(drag(middle, [{ dy: -12, ms: 20 }, { dy: -90, ms: 900 }])).toBe(false); // prettier-ignore
  });

  it("has no say over two fingers", () => {
    expect(drag({ left: 0, at: 0 }, [{ dy: 40, ms: 500 }], 2)).toBe(false);
  });
});
