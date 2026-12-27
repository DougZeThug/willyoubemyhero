import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { LockedCard, LOCKED_EDITION, LOCKED_RARITY } from "./locked-card";

const BACK = {
  thumb: "https://cdn.test/back-320.webp",
  medium: "https://cdn.test/back-800.webp",
  large: "https://cdn.test/back-1200.webp",
};

function renderLocked(over: Partial<React.ComponentProps<typeof LockedCard>> = {}) {
  return render(<LockedCard back={null} name="Alice Ace" {...over} />);
}

describe("LockedCard", () => {
  it("wears the event's card back when there is one", () => {
    const { container } = renderLocked({ back: BACK });
    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    expect(img!.getAttribute("src")).toBe(BACK.large);
  });

  it("wears plain foil on an event with no uploaded one, and says nothing on it", () => {
    // It also stands in for the moment before an uploaded back has arrived. A picture or
    // a name here would be shown to everybody whichever back their event had chosen.
    const { container } = renderLocked();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByTestId("plain-back")).toHaveTextContent("");
  });

  it("names the player behind the slot, and says it is shut", () => {
    // The whole accessible content of the slot: which card this is, and that it
    // has not been packed. Nothing about the art, the tier or the time.
    renderLocked({ back: BACK });
    expect(
      screen.getByRole("img", { name: "Alice Ace — missing from your Vault" }),
    ).toBeInTheDocument();
  });

  it("wears the neutral bezel rather than the tier it is hiding", () => {
    // Owned by the component, so no prop can put a champion's gold on a card hiding one.
    expect(LOCKED_RARITY.tier).toBe("base");
    renderLocked({ back: BACK });
    const slot = screen.getByRole("img", { name: /missing from your Vault/i });
    expect(slot).toHaveStyle({ borderColor: LOCKED_RARITY.border });
  });

  it("wears no finish either, and has no prop to be given one", () => {
    // A finish is pure luck and knowable nowhere else, so leaking it spoils the pull. No prop
    // exists; this constant is what other surfaces must use.
    expect(LOCKED_EDITION).toBe("standard");
    const { container } = renderLocked({ back: BACK });
    expect(container.querySelector('[class*="card-edition"]')).toBeNull();
  });

  it("hides the back image from the accessibility tree", () => {
    // One image announced, not two — the back is decoration inside the slot, and
    // it is the same picture on all eighteen of them.
    renderLocked({ back: BACK });
    expect(screen.getAllByRole("img")).toHaveLength(1);
  });

  it("says nothing in a shelf, where the link around it does", () => {
    const { container } = renderLocked({ back: BACK, inGrid: true });
    expect(screen.queryByRole("img")).toBeNull();
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });
});
