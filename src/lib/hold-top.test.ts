import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/dom";
import { holdTop } from "./hold-top";

describe("holdTop", () => {
  let page: HTMLElement;
  /** The browser moving the page, and where that leaves it. */
  const scroll = (to: number) => {
    page.scrollTop = to;
    fireEvent.scroll(page);
    return page.scrollTop;
  };
  beforeEach(() => {
    vi.useFakeTimers();
    page = document.body.appendChild(document.createElement("div"));
    page.scrollTop = 300;
  });
  afterEach(() => {
    page.remove();
    vi.useRealTimers();
  });

  it("goes to the top and stays, for as long as the last scroll runs on", () => {
    holdTop(page);
    expect(page.scrollTop).toBe(0);
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(100);
      expect(scroll(40)).toBe(0);
    }
    expect(page.style.overflowY).toBe("hidden");
    vi.advanceTimersByTime(120);
    expect(page.getAttribute("style")).toBeFalsy();
    expect(scroll(40)).toBe(40);
  });

  it("waits for a trackpad that has not stopped, and not for ever", () => {
    holdTop(page);
    // Nothing scrolls while the page is held, so all there is to go by is the wheel.
    const wheelFor = (ms: number) => {
      for (let i = 0; i < ms; i += 50) {
        vi.advanceTimersByTime(50);
        fireEvent.wheel(page, { deltaY: 9 });
      }
    };
    wheelFor(600);
    expect(scroll(40)).toBe(0);
    wheelFor(600);
    expect(scroll(40)).toBe(40);
  });

  it.each([
    ["a finger", () => fireEvent.pointerDown(document.body)],
    ["a key", () => fireEvent.keyDown(document.body, { key: "PageDown" })],
  ])("lets go at once for %s on the new page", (_, act) => {
    holdTop(page);
    expect(scroll(40)).toBe(0);
    act();
    expect(scroll(40)).toBe(40);
    expect(page.style.overflowY).toBe("");
  });

  it("can be ended by hand", () => {
    const end = holdTop(page);
    scroll(40);
    end();
    expect(scroll(40)).toBe(40);
    expect(page.style.overflowY).toBe("");
  });
});
