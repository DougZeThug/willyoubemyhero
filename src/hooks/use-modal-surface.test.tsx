// The reveals' shared focus rules: take focus, trap Tab, return it to the opener; role="dialog"
// does none.
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useBodyScrollLock, useModalSurface } from "./use-modal-surface";

function Surface({ active = true, lent = false, buttons = 2 }) {
  const ref = useModalSurface<HTMLDivElement>(active, lent);
  return (
    <div ref={ref} tabIndex={-1} data-testid="surface">
      {Array.from({ length: buttons }, (_, i) => (
        <button key={i} data-testid={`in-${i}`}>
          in {i}
        </button>
      ))}
    </div>
  );
}

type Over = { open: boolean; lent?: boolean; buttons?: number };
function Harness({ open, lent = false, buttons = 2 }: Over) {
  return (
    <>
      <button data-testid="opener">open</button>
      {open && <Surface lent={lent} buttons={buttons} />}
    </>
  );
}

describe("useModalSurface", () => {
  it("takes focus when it opens", () => {
    render(<Surface />);
    expect(document.activeElement).toBe(screen.getByTestId("surface"));
  });

  it("leaves focus alone while inactive", () => {
    render(<Surface active={false} />);
    expect(document.activeElement).not.toBe(screen.getByTestId("surface"));
  });

  it("wraps Tab from the last control back to the first", () => {
    render(<Surface />);
    screen.getByTestId("in-1").focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByTestId("in-0"));
  });

  it("counts a closed disclosure as somewhere Tab can go", () => {
    // Without it Tab wrapped from the last button, and the details after it could not be reached.
    function WithDetails() {
      const ref = useModalSurface<HTMLDivElement>(true);
      return (
        <div ref={ref} tabIndex={-1}>
          <button>first</button>
          <details>
            <summary>Print details</summary>
          </details>
        </div>
      );
    }
    render(<WithDetails />);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(screen.getByText("Print details")).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(screen.getByText("first")).toHaveFocus();
  });

  it("keeps Tab in from a heading that was given the focus and has nothing after it", () => {
    function LastLook({ settled }: { settled: boolean }) {
      const ref = useModalSurface<HTMLDivElement>(true);
      return (
        <div ref={ref} tabIndex={-1}>
          <button>Back</button>
          <h2 tabIndex={-1}>Does this look right?</h2>
          <button disabled={!settled}>Send offer</button>
        </div>
      );
    }
    const { rerender } = render(<LastLook settled={false} />);
    const heading = screen.getByRole("heading");
    heading.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(screen.getByText("Back")).toHaveFocus();
    // With something after it the browser's own Tab goes there, and nothing is in its way.
    rerender(<LastLook settled />);
    heading.focus();
    expect(fireEvent.keyDown(document, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(document, { key: "Tab", shiftKey: true })).toBe(true);
  });

  it("wraps Shift+Tab from the surface to the last control", () => {
    render(<Surface />);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(screen.getByTestId("in-1"));
  });

  it("pulls focus back in when it has escaped the surface", () => {
    render(<Harness open />);
    screen.getByTestId("opener").focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByTestId("in-0"));
  });

  it("does not move the page to give focus back", () => {
    const { rerender } = render(<Harness open={false} />);
    const opener = screen.getByTestId("opener");
    opener.focus();
    rerender(<Harness open />);
    const focus = vi.spyOn(opener, "focus");
    rerender(<Harness open={false} />);
    expect(document.activeElement).toBe(opener);
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  });

  it("looks after the opener of the surface it took over from", () => {
    // jsdom focuses inside `inert`, so the page behind is played by a disabled button.
    const page = (up: "a" | "b" | null) => (
      <>
        <button data-testid="opener" disabled={up !== null}>
          open
        </button>
        {up && <Surface key={up} />}
      </>
    );
    const { rerender } = render(page(null));
    screen.getByTestId("opener").focus();
    const opener = screen.getByTestId("opener");
    rerender(page("a"));
    rerender(page("b"));
    expect(document.activeElement).toBe(screen.getByTestId("surface"));
    rerender(page(null));
    expect(document.activeElement).toBe(opener);
  });

  it("holds focus on a surface with nothing to cycle between", () => {
    render(<Surface buttons={0} />);
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByTestId("surface"));
  });

  it("gives focus back to the opener on close", () => {
    const { rerender } = render(<Harness open={false} />);
    const opener = screen.getByTestId("opener");
    opener.focus();
    rerender(<Harness open />);
    expect(document.activeElement).toBe(screen.getByTestId("surface"));
    rerender(<Harness open={false} />);
    expect(document.activeElement).toBe(opener);
  });
});

describe("a surface with a sheet over it", () => {
  it("leaves the focus where it is, and still knows its opener afterwards", () => {
    const { rerender } = render(<Harness open={false} />);
    const opener = screen.getByTestId("opener");
    opener.focus();
    rerender(<Harness open />);
    const pressed = screen.getByTestId("in-1");
    pressed.focus();
    rerender(<Harness open lent />);
    expect(document.activeElement).toBe(pressed);
    fireEvent.keyDown(document, { key: "Tab" });
    // Not to its first control, as it would have without the sheet.
    expect(document.activeElement).toBe(pressed);
    rerender(<Harness open />);
    expect(document.activeElement).toBe(pressed);
    rerender(<Harness open={false} />);
    expect(document.activeElement).toBe(opener);
  });
});

describe("useBodyScrollLock", () => {
  function Lock({ children }: { children?: React.ReactNode }) {
    useBodyScrollLock();
    return children;
  }
  const page = () => document.body.style.overflow;

  it("holds the page and gives back what was there", () => {
    document.body.style.overflow = "clip";
    const { unmount } = render(<Lock />);
    expect(page()).toBe("hidden");
    unmount();
    expect(page()).toBe("clip");
    document.body.style.overflow = "";
  });

  // One surface over another: the film goes first, or both go when their card does.
  it("holds it until the last of two is gone, and never forgets to let go", () => {
    const { rerender, unmount } = render(
      <Lock>
        <Lock />
      </Lock>,
    );
    rerender(<Lock />);
    expect(page()).toBe("hidden");
    rerender(
      <Lock>
        <Lock />
      </Lock>,
    );
    unmount();
    expect(page()).toBe("");
  });
});
