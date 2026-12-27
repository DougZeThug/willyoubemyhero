import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VaultSection } from "./vault-section";

function renderSection(over: Partial<React.ComponentProps<typeof VaultSection>> = {}) {
  const props: React.ComponentProps<typeof VaultSection> = {
    title: "Cornhole Collection",
    open: true,
    onOpenChange: vi.fn(),
    canMoveUp: true,
    canMoveDown: true,
    onMove: vi.fn(),
    // Most cases here are about the move buttons, which only exist in reorder
    // mode; the two cases below cover the default, where they do not.
    rearranging: true,
    children: <p>Gary the Grill</p>,
    ...over,
  };
  return { props, ...render(<VaultSection {...props} />) };
}

describe("VaultSection", () => {
  it("heads the shelf with its name and what is on it", () => {
    renderSection({ meta: 4 });
    expect(screen.getByRole("heading", { name: "Cornhole Collection" })).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
  });

  it("drops its contents when it is rolled up", () => {
    // Not hidden — gone. Every tile in here runs a tilt, and a phone holding four
    // shut shelves in the DOM is paying for all of them.
    renderSection({ open: false });
    expect(screen.queryByText("Gary the Grill")).not.toBeInTheDocument();
  });

  it("rolls up when the header is tapped", async () => {
    const { props } = renderSection({ rearranging: false });
    // The exact name, not a pattern: the two move buttons carry the shelf's name
    // in their labels too, and a loose match finds all three.
    await userEvent.click(screen.getByRole("button", { name: "Cornhole Collection" }));
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
  });

  it("hides the move buttons until the vault is being rearranged", () => {
    // Two targets a thumb-width apart is the mistap this mode removes: with it
    // off the header row is collapse and nothing else.
    renderSection({ rearranging: false });
    expect(
      screen.queryByRole("button", { name: "Move Cornhole Collection up" }),
    ).not.toBeInTheDocument();
  });

  it("stops the header toggling while it is being rearranged", async () => {
    const { props } = renderSection();
    await userEvent.click(screen.getByRole("button", { name: "Cornhole Collection" }));
    expect(props.onOpenChange).not.toHaveBeenCalled();
  });

  it("moves one step in the direction that was pressed", async () => {
    const { props } = renderSection();
    await userEvent.click(screen.getByRole("button", { name: "Move Cornhole Collection up" }));
    expect(props.onMove).toHaveBeenCalledWith(-1);
    await userEvent.click(screen.getByRole("button", { name: "Move Cornhole Collection down" }));
    expect(props.onMove).toHaveBeenCalledWith(1);
  });

  it("does not roll the shelf up on its way past", async () => {
    // The reason the move buttons are siblings of the trigger and not inside it:
    // nested, every tap to reorder would also close what you are looking at.
    const { props } = renderSection();
    await userEvent.click(screen.getByRole("button", { name: "Move Cornhole Collection up" }));
    expect(props.onOpenChange).not.toHaveBeenCalled();
  });

  it("does nothing at the end of the list it is already at", async () => {
    const { props } = renderSection({ canMoveUp: false });
    const up = screen.getByRole("button", { name: "Move Cornhole Collection up" });
    expect(up).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(up);
    expect(props.onMove).not.toHaveBeenCalled();
  });

  it("keeps a dead move button reachable", () => {
    // aria-disabled: disabling the just-pressed button sends focus to <body> mid-rearrange.
    renderSection({ canMoveUp: false });
    const up = screen.getByRole("button", { name: "Move Cornhole Collection up" });
    expect(up).not.toBeDisabled();
    up.focus();
    expect(up).toHaveFocus();
  });

  it("wears the accent it is handed, and nothing when it is handed none", () => {
    // The set's colour is what says "not a roster card" now that the shelves sit as peers of
    // the roster. A tab beside the name rather than the name itself: a dark set colour must
    // never have to be read as type.
    const shelf = (name: string) => screen.getByRole("heading", { name }).closest("section")!;
    const { unmount } = renderSection({ accent: "oklch(0.9 0.19 160)" });
    const themed = shelf("Cornhole Collection");
    expect(themed.style.getPropertyValue("--set-accent")).toBe("oklch(0.9 0.19 160)");
    expect(themed.querySelector(".nf-shelf-tab")).not.toBeNull();
    unmount();

    renderSection({ title: "Roster" });
    expect(shelf("Roster").style.getPropertyValue("--set-accent")).toBe("");
    expect(shelf("Roster").querySelector(".nf-shelf-tab")).toBeNull();
  });
});

describe("the shelf's own control", () => {
  it("draws nothing extra when a shelf has none", () => {
    renderSection({ action: undefined });
    expect(screen.getByRole("button", { name: "Cornhole Collection" })).toBeInTheDocument();
  });

  it("draws it beside the trigger and never inside it", () => {
    // Nested, every tap on the roster's "Sort & filter" chip would roll the
    // shelf up as well — the same lesson the move buttons learned.
    renderSection({ action: <button type="button">Sort &amp; filter</button> });
    const trigger = screen.getByRole("button", { name: "Cornhole Collection" });
    const action = screen.getByRole("button", { name: "Sort & filter" });
    expect(action).toBeInTheDocument();
    expect(trigger.contains(action)).toBe(false);
  });

  it("keeps it reachable while the shelves are being rearranged", () => {
    // It is where Rearrange gets turned back off, so hiding it here would
    // strand the mode it started.
    renderSection({
      rearranging: true,
      action: <button type="button">Sort &amp; filter</button>,
    });
    expect(screen.getByRole("button", { name: "Sort & filter" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move Cornhole Collection up" })).toBeInTheDocument();
  });
});
