// The celebration stays mounted all combine, so the risks are the second finisher and the
// re-renders.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { FinishCelebration } from "./finish-celebration";

vi.mock("canvas-confetti", () => ({ default: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("FinishCelebration", () => {
  it("shows the finisher and auto-dismisses after the hold", () => {
    const onDone = vi.fn();
    render(
      <FinishCelebration runId="r-aj" name="AJ" timeMs={60_810} deltaMs={0} onDone={onDone} />,
    );
    expect(screen.getByText("AJ")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(4_200));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("celebrates the second finisher too, timer and all", () => {
    // The old one-shot latch fired once per session: finishers two through
    // thirteen got a blocking overlay with no confetti and no auto-dismiss.
    const onDone = vi.fn();
    const { rerender } = render(
      <FinishCelebration runId="r-aj" name="AJ" timeMs={60_810} deltaMs={0} onDone={onDone} />,
    );
    act(() => vi.advanceTimersByTime(4_200));
    expect(onDone).toHaveBeenCalledTimes(1);

    // /live never renders null between finishers; the no-gap cases below match it.
    rerender(
      <FinishCelebration runId={null} name={null} timeMs={null} deltaMs={null} onDone={onDone} />,
    );
    rerender(
      <FinishCelebration
        runId="r-doug"
        name="Doug"
        timeMs={66_410}
        deltaMs={5_600}
        onDone={onDone}
      />,
    );
    expect(screen.getByText("Doug")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(4_200));
    expect(onDone).toHaveBeenCalledTimes(2);
  });

  it("keeps one auto-dismiss timer across parent re-renders", () => {
    // A fresh onDone every render is normal; it must neither reset the timer nor re-fire.
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(
      <FinishCelebration runId="r-aj" name="AJ" timeMs={60_810} deltaMs={0} onDone={first} />,
    );
    act(() => vi.advanceTimersByTime(2_000));
    rerender(
      <FinishCelebration runId="r-aj" name="AJ" timeMs={60_810} deltaMs={0} onDone={second} />,
    );
    // 4.2s from the finish, not from the re-render — and the latest callback wins.
    act(() => vi.advanceTimersByTime(2_200));
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it("hands the timer to a finisher who lands mid-celebration", () => {
    // Back-to-back runs: the new payload replaces the old with no null gap
    // in between. The new finisher gets their own full hold.
    const onDone = vi.fn();
    const { rerender } = render(
      <FinishCelebration runId="r-aj" name="AJ" timeMs={60_810} deltaMs={0} onDone={onDone} />,
    );
    act(() => vi.advanceTimersByTime(3_000));
    rerender(
      <FinishCelebration
        runId="r-doug"
        name="Doug"
        timeMs={66_410}
        deltaMs={5_600}
        onDone={onDone}
      />,
    );
    act(() => vi.advanceTimersByTime(1_300));
    // AJ's timer would have fired by now; Doug's must not have.
    expect(onDone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(2_900));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("takes focus, keeps Tab inside, and gives it back once the athlete clears", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    const { rerender } = render(
      <FinishCelebration runId="r-aj" name="AJ" timeMs={60_810} deltaMs={0} onDone={vi.fn()} />,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(dialog);
    rerender(
      <FinishCelebration runId={null} name={null} timeMs={null} deltaMs={null} onDone={vi.fn()} />,
    );
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it("renders nothing between finishes", () => {
    render(
      <FinishCelebration runId={null} name={null} timeMs={null} deltaMs={null} onDone={vi.fn()} />,
    );
    expect(screen.queryByText("Finish")).toBeNull();
  });
});

describe("FinishCelebration when two finishes look identical", () => {
  it("celebrates the second of two runs sharing a name and a time", () => {
    // Keyed on name and time, two runs with one time (concurrent admins) left the overlay stuck.
    const onDone = vi.fn();
    const { rerender } = render(
      <FinishCelebration runId="run-1" name="AJ" timeMs={60_810} deltaMs={0} onDone={onDone} />,
    );
    act(() => vi.advanceTimersByTime(4_200));
    expect(onDone).toHaveBeenCalledTimes(1);

    rerender(
      <FinishCelebration runId="run-2" name="AJ" timeMs={60_810} deltaMs={0} onDone={onDone} />,
    );
    act(() => vi.advanceTimersByTime(4_200));
    expect(onDone).toHaveBeenCalledTimes(2);
  });

  it("gives the second one its own full hold rather than the first one's remainder", () => {
    const onDone = vi.fn();
    const { rerender } = render(
      <FinishCelebration runId="run-1" name="AJ" timeMs={60_810} deltaMs={0} onDone={onDone} />,
    );
    act(() => vi.advanceTimersByTime(3_000));
    rerender(
      <FinishCelebration runId="run-2" name="AJ" timeMs={60_810} deltaMs={0} onDone={onDone} />,
    );
    act(() => vi.advanceTimersByTime(1_300));
    expect(onDone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(2_900));
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
