import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ZoomPanFrame } from "./zoom-pan-frame";

/** touch-action decides whether the page scrolls through the card; claiming both axes trapped it.
 */
describe("ZoomPanFrame touch-action", () => {
  const frameOf = () => screen.getByTestId("child").parentElement!.parentElement!;

  it("gives the vertical axis to the page at 1x when the page scrolls", () => {
    render(
      <ZoomPanFrame allowPageScroll>{() => <div data-testid="child">card</div>}</ZoomPanFrame>,
    );
    expect(frameOf().style.touchAction).toBe("pan-y");
  });

  it("claims the whole gesture in a full-screen viewer", () => {
    render(<ZoomPanFrame>{() => <div data-testid="child">card</div>}</ZoomPanFrame>);
    expect(frameOf().style.touchAction).toBe("none");
  });
});
