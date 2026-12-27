import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FavouriteButton } from "./favourite-button";

describe("FavouriteButton", () => {
  it("says which card it pins, and which way the tap goes", async () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <FavouriteButton name="Alice Ace" on={false} onToggle={onToggle} />,
    );
    const off = screen.getByRole("button", { name: "Add Alice Ace to your favorites" });
    expect(off).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(off);
    expect(onToggle).toHaveBeenCalledTimes(1);

    // The same control reporting a new state, not a different control: a screen
    // reader announces the change on the button the user just operated.
    rerender(<FavouriteButton name="Alice Ace" on onToggle={onToggle} />);
    const on = screen.getByRole("button", { name: "Remove Alice Ace from your favorites" });
    expect(on).toHaveAttribute("aria-pressed", "true");
  });

  it("neither navigates nor reaches the card underneath it", () => {
    // The star sits on a card-wide <Link>, so letting the click through would navigate on every
    // pin.
    const onToggle = vi.fn();
    const tile = vi.fn();
    render(
      <a href="/players/alice" onClick={tile}>
        <FavouriteButton name="Alice Ace" on={false} onToggle={onToggle} />
      </a>,
    );
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    screen.getByRole("button").dispatchEvent(click);

    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(click.defaultPrevented).toBe(true);
    expect(tile).not.toHaveBeenCalled();
  });
});
