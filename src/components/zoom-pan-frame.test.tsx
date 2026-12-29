import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ZoomPanFrame } from "./zoom-pan-frame";

/** touch-action decides whether the page scrolls through the card; claiming both axes trapped it.
 */
describe("ZoomPanFrame touch-action", () => {
  const frameOf = () => screen.getByTestId("child").parentElement!.parentElement!;

  it("gives the vertical axis to the page at 1x when the page scrolls", () => {
    render(
      <ZoomPanFrame subject="a" allowPageScroll>
        {() => <div data-testid="child">card</div>}
      </ZoomPanFrame>,
    );
    expect(frameOf().style.touchAction).toBe("pan-y");
  });

  it("gives it to a viewer that scrolls as well", () => {
    render(
      <ZoomPanFrame subject="a" scrolls=".nf-viewer">
        {() => <div data-testid="child">card</div>}
      </ZoomPanFrame>,
    );
    expect(frameOf().style.touchAction).toBe("pan-y");
  });

  it("claims the whole gesture in a full-screen viewer", () => {
    render(<ZoomPanFrame subject="a">{() => <div data-testid="child">card</div>}</ZoomPanFrame>);
    expect(frameOf().style.touchAction).toBe("none");
  });
});

describe("ZoomPanFrame from one card to the next", () => {
  const Frame = ({ subject }: { subject: string }) => (
    <ZoomPanFrame subject={subject} tools={<button type="button">Next</button>}>
      {({ zoomed }) => <div>{zoomed ? "close up" : "whole"}</div>}
    </ZoomPanFrame>
  );
  const button = (name: string) => screen.getByRole("button", { name });

  it("starts the next one whole, with the keyboard still on the bar", async () => {
    const { rerender } = render(<Frame subject="a" />);
    await userEvent.click(button("Zoom in"));
    expect(screen.getByText("close up")).toBeInTheDocument();
    button("Reset zoom").focus();
    rerender(<Frame subject="b" />);
    expect(screen.getByText("whole")).toBeInTheDocument();
    expect(screen.getByText("whole").parentElement!.style.transform).toMatch(/scale\(1(\.0+)?\)$/);
    expect(button("Zoom in")).toHaveFocus();
  });

  it("keeps the keyboard's place from all the way in, where Zoom in is refusing it", async () => {
    const { rerender } = render(<Frame subject="a" />);
    const allTheWay = async () => {
      while (!(button("Zoom in") as HTMLButtonElement).disabled)
        await userEvent.click(button("Zoom in"));
    };
    await allTheWay();
    await userEvent.click(button("Reset zoom"));
    expect(button("Zoom in")).toHaveFocus();
    await allTheWay();
    button("Reset zoom").focus();
    rerender(<Frame subject="b" />);
    expect(button("Zoom in")).toHaveFocus();
  });

  it("leaves a tap with the card it was on, and gives the next one its own", () => {
    vi.useFakeTimers();
    try {
      const turn = vi.fn();
      const At = ({ subject }: { subject: string }) => (
        <ZoomPanFrame subject={subject} onTap={() => turn(subject)}>
          {() => <div data-testid="card">{subject}</div>}
        </ZoomPanFrame>
      );
      const tap = () => {
        const at = { pointerId: 1, clientX: 100, clientY: 100 };
        fireEvent.pointerDown(screen.getByTestId("card"), at);
        fireEvent.pointerUp(screen.getByTestId("card"), at);
      };
      const { rerender } = render(<At subject="a" />);
      tap();
      rerender(<At subject="b" />);
      vi.runAllTimers();
      expect(turn).not.toHaveBeenCalled();
      tap();
      // Read again, it is the same card still.
      rerender(<At subject="b" />);
      vi.runAllTimers();
      expect(turn.mock.calls).toEqual([["b"]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves the focus on the arrow that turned to it, while nothing is magnified", () => {
    const { rerender } = render(<Frame subject="a" />);
    button("Next").focus();
    rerender(<Frame subject="b" />);
    expect(button("Next")).toHaveFocus();
  });

  it.each(["Reset zoom", "Zoom out"])(
    "keeps the keyboard's place when %s takes itself away",
    async (way) => {
      render(<Frame subject="a" />);
      await userEvent.click(button("Zoom in"));
      await userEvent.click(button(way));
      expect(screen.getByText("whole")).toBeInTheDocument();
      expect(button("Zoom in")).toHaveFocus();
    },
  );
});
