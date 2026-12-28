// The phone and the finger both want the card. These pin who wins, and that a phone lying still
// costs nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { useCardTilt, type TiltListener } from "./use-card-tilt";

const told = vi.fn<TiltListener>();
const listenerRef = { current: told };
const renders = vi.fn();

function Card({ interactive = true, gyro = true }: { interactive?: boolean; gyro?: boolean }) {
  renders();
  const tilt = useCardTilt({
    variant: "hero",
    interactive,
    reduced: false,
    touchTilt: true,
    pageScroll: false,
    gyro,
    flick: false,
    onFlick: () => undefined,
    listenerRef,
  });
  return (
    <div ref={tilt.sceneRef} data-testid="scene" {...tilt.handlers}>
      <div ref={tilt.tiltRef}>
        <div ref={tilt.cardRef} />
      </div>
    </div>
  );
}

function read(beta: number, gamma: number) {
  window.dispatchEvent(Object.assign(new Event("deviceorientation"), { beta, gamma }));
  vi.advanceTimersByTime(20);
}

function mount() {
  const view = render(<Card />);
  const scene = view.getByTestId("scene");
  scene.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 140 }) as DOMRect;
  read(10, 0); // the baseline: however the phone happens to be held
  told.mockClear();
  return { ...view, scene };
}

const at = (x: number, y: number) => ({ pointerId: 1, pointerType: "touch", clientX: x, clientY: y }); // prettier-ignore

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("leaning with the phone", () => {
  it("tells the listener each tilt, without rendering", () => {
    mount();
    const before = renders.mock.calls.length;
    read(10, 15);
    expect(told).toHaveBeenLastCalledWith(1, 0.5, 1);
    read(10, 6);
    expect(told).toHaveBeenLastCalledWith(0.7, 0.5, 1);
    expect(renders.mock.calls.length).toBe(before);
  });

  it("schedules nothing for the noise of a phone at rest, but still hears a slow lean", () => {
    mount();
    for (const noise of [0.1, -0.12, 0.2, 0]) {
      window.dispatchEvent(
        Object.assign(new Event("deviceorientation"), { beta: 10 + noise, gamma: noise }),
      );
    }
    expect(vi.getTimerCount()).toBe(0);
    // A tenth of a degree at a time: no single step clears the deadband.
    for (let g = 0; g <= 10; g++) read(10, g / 10);
    expect(told).toHaveBeenCalled();
  });

  it("leaves the card to a finger that is on it, and takes it back after", () => {
    const { scene } = mount();
    fireEvent.pointerDown(scene, at(50, 70));
    vi.advanceTimersByTime(20);
    told.mockClear();
    read(10, 15);
    expect(told).not.toHaveBeenCalled();

    fireEvent.pointerUp(scene, at(50, 70));
    expect(told).toHaveBeenLastCalledWith(0.5, 0.5, 0);
    // The phone has not moved since, and the card is flat under it: that still counts.
    read(10, 15);
    expect(told).toHaveBeenLastCalledWith(1, 0.5, 1);
  });

  it("leans by the finger's own travel when the card slides along under it", () => {
    const { scene } = mount();
    fireEvent.pointerDown(scene, at(50, 70));
    // The reveal stand moves the card with a throw.
    scene.getBoundingClientRect = () => ({ left: -9, top: 0, width: 100, height: 140 }) as DOMRect;
    fireEvent.pointerMove(scene, at(40, 70));
    vi.advanceTimersByTime(20);
    expect(told).toHaveBeenLastCalledWith(expect.closeTo(0.29), 0.5, 1);
  });

  it("stays with the finger that landed last when the other one lifts", () => {
    const { scene } = mount();
    // jsdom knows one pointer, the mouse at id 1, and refuses to capture any other. A real second
    // finger is live by the time its pointerdown arrives, so here the capture is let through.
    scene.setPointerCapture = vi.fn();
    fireEvent.pointerDown(scene, at(50, 70));
    fireEvent.pointerDown(scene, { ...at(80, 70), pointerId: 2 });
    fireEvent.pointerUp(scene, at(50, 70));
    vi.advanceTimersByTime(20);
    told.mockClear();
    read(10, 15);
    expect(told).not.toHaveBeenCalled();
  });

  it("is ignored while the card is not interactive", () => {
    const { rerender } = mount();
    read(10, 15);
    rerender(<Card interactive={false} />);
    expect(told).toHaveBeenLastCalledWith(0.5, 0.5, 0);
    told.mockClear();
    read(10, 0);
    read(10, 15);
    expect(told).not.toHaveBeenCalled();
  });
});
