import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { swallowSecondTap } from "./double-tap";

const heard = vi.fn();
let under: HTMLButtonElement;

/** A whole press by finger or mouse at one spot, begun and ended at these moments. */
function press(x: number, y: number, at: number, until = at) {
  const send = (type: string, time: number) => {
    const Kind = type.startsWith("pointer") ? PointerEvent : MouseEvent;
    const event = new Kind(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, detail: 1 }); // prettier-ignore
    Object.defineProperty(event, "timeStamp", { value: time });
    under.dispatchEvent(event);
  };
  send("pointerdown", at);
  send("mousedown", at);
  send("click", until);
}
const back = { clientX: 40, clientY: 30, detail: 1, timeStamp: 1_000 };

beforeEach(() => {
  vi.useFakeTimers();
  under = document.createElement("button");
  document.body.append(under);
  for (const type of ["pointerdown", "mousedown", "click"])
    under.addEventListener(type, (e) => heard(e.type));
});
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  heard.mockReset();
  document.body.replaceChildren();
});

describe("the second half of a double tap", () => {
  it.each([40, 180, 320, 480])("does not reach what lies there %i ms later", (gap) => {
    swallowSecondTap(back);
    press(46, 24, 1_000 + gap);
    expect(heard).not.toHaveBeenCalled();
  });

  it("is still the same press when the finger stays down", () => {
    swallowSecondTap(back);
    press(40, 30, 1_400, 1_900);
    expect(heard).not.toHaveBeenCalled();
  });

  it("is one that was tapped in time and handed on late by a busy phone", () => {
    swallowSecondTap(back);
    vi.advanceTimersByTime(1_200);
    press(40, 30, 1_200);
    expect(heard).not.toHaveBeenCalled();
  });
});

describe("everything else", () => {
  it("answers at once anywhere else", () => {
    swallowSecondTap(back);
    press(40, 90, 1_050);
    expect(heard.mock.calls.flat()).toEqual(["pointerdown", "mousedown", "click"]);
  });

  it("answers at that spot once somebody can have looked", () => {
    swallowSecondTap(back);
    press(40, 30, 1_501);
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it("answers to a key, whatever was pressed before it", () => {
    swallowSecondTap(back);
    under.click();
    expect(heard).toHaveBeenCalledExactlyOnceWith("click");
  });

  it("is not touched after a way back that was taken with a key", () => {
    swallowSecondTap({ clientX: 0, clientY: 0, detail: 0, timeStamp: 1_000 });
    press(0, 0, 1_050);
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it("is listened to no longer than it has to be", () => {
    swallowSecondTap(back);
    vi.runAllTimers();
    // Within a double tap by its own clock, so only a listener that is gone lets it through.
    press(40, 30, 1_050);
    expect(heard).toHaveBeenCalledTimes(3);
  });
});
