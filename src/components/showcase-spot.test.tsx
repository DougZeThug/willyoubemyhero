// Add and Remove take each other's place, so the focus has to go along with a press, and only
// with a press: a card can also come and go because it was traded.
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ShowcaseSpot } from "./showcase-spot";

/** A Showcase that only stands up a card somebody still holds, which is what the real one does. */
function Page({ held = true }: { held?: boolean }) {
  const [pinned, setPinned] = useState(false);
  return (
    <>
      <button>elsewhere</button>
      <ShowcaseSpot
        id="s:one"
        name="Mr Test"
        display={{
          ready: true,
          isOn: () => pinned && held,
          toggle: () => setPinned((on) => !on),
        }}
      />
    </>
  );
}

describe("ShowcaseSpot", () => {
  it("keeps the focus on whichever button took the pressed one's place", async () => {
    render(<Page />);
    await userEvent.click(screen.getByRole("button", { name: "Add to Showcase" }));
    const out = screen.getByRole("button", { name: "Remove Mr Test from your Showcase" });
    expect(out).toHaveFocus();
    await userEvent.click(out);
    expect(screen.getByRole("button", { name: "Add to Showcase" })).toHaveFocus();
  });

  it("does not take the focus later, when a card comes back on its own", async () => {
    const { rerender } = render(<Page held={false} />);
    // Pressed for a card that has just been sold: nothing goes up.
    await userEvent.click(screen.getByRole("button", { name: "Add to Showcase" }));
    screen.getByText("elsewhere").focus();
    rerender(<Page />);
    expect(screen.getByRole("button", { name: /^Remove/ })).toBeInTheDocument();
    expect(screen.getByText("elsewhere")).toHaveFocus();
  });
});
