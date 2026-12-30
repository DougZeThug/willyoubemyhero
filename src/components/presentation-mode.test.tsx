// Presentation mode's flag, not its animation: every failure strands a phone with no navigation.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PresentationMode, PresentationProvider } from "./presentation-mode";
import { useIsPresenting } from "@/hooks/use-presentation";

/** Stands in for SiteNav, which needs a router and is not what is under test. */
function Chrome() {
  return <div data-testid="chrome">{useIsPresenting() ? "hidden" : "shown"}</div>;
}

function renderShell(active: boolean) {
  return render(
    <PresentationProvider>
      <Chrome />
      <PresentationMode active={active} />
    </PresentationProvider>,
  );
}

const chrome = () => screen.getByTestId("chrome").textContent;

describe("presentation mode", () => {
  it("leaves the chrome alone until a screen asks for the device", () => {
    renderShell(false);
    expect(chrome()).toBe("shown");
  });

  it("stands the chrome down while a scene is playing", () => {
    renderShell(true);
    expect(chrome()).toBe("hidden");
  });

  it("gives the screen back when the scene ends", () => {
    const { rerender } = renderShell(true);
    expect(chrome()).toBe("hidden");
    rerender(
      <PresentationProvider>
        <Chrome />
        <PresentationMode active={false} />
      </PresentationProvider>,
    );
    expect(chrome()).toBe("shown");
  });

  /** A back gesture mid-ceremony unmounts with the flag set; without cleanup, no header or nav ever
   * returns. */
  it("gives the screen back when the presenting route simply leaves", () => {
    function Shell({ present }: { present: boolean }) {
      return (
        <PresentationProvider>
          <Chrome />
          {present && <PresentationMode active />}
        </PresentationProvider>
      );
    }
    const { rerender } = render(<Shell present />);
    expect(chrome()).toBe("hidden");

    rerender(<Shell present={false} />);
    expect(chrome()).toBe("shown");
  });
});

describe("two screens at once", () => {
  // An introduction over the vault's viewer: the one underneath still wants the device.
  function Shell({ under, over }: { under: boolean; over: boolean }) {
    return (
      <PresentationProvider>
        <Chrome />
        {under && <PresentationMode active />}
        {over && <PresentationMode active />}
      </PresentationProvider>
    );
  }

  it.each([
    ["the one on top", { under: true, over: false }],
    ["the one underneath", { under: false, over: true }],
  ])("keeps the chrome away when %s goes first", (_, left) => {
    const { rerender } = render(<Shell under over />);
    expect(chrome()).toBe("hidden");
    rerender(<Shell {...left} />);
    expect(chrome()).toBe("hidden");
    rerender(<Shell under={false} over={false} />);
    expect(chrome()).toBe("shown");
  });
});

describe("what the page itself is told", () => {
  // The install service's badge is not ours to leave out of the tree, so the stylesheet hides it
  // while this is on the page.
  const told = () => document.documentElement.hasAttribute("data-presenting");

  it("says so from the first presentation to the last, and not a moment longer", () => {
    function Shell({ under, over }: { under: boolean; over: boolean }) {
      return (
        <PresentationProvider>
          {under && <PresentationMode active />}
          {over && <PresentationMode active />}
        </PresentationProvider>
      );
    }
    const { rerender, unmount } = render(<Shell under={false} over={false} />);
    expect(told()).toBe(false);
    rerender(<Shell under over={false} />);
    expect(told()).toBe(true);
    rerender(<Shell under over />);
    rerender(<Shell under over={false} />);
    expect(told()).toBe(true);
    rerender(<Shell under={false} over={false} />);
    expect(told()).toBe(false);

    rerender(<Shell under over={false} />);
    unmount();
    expect(told()).toBe(false);
  });
});
