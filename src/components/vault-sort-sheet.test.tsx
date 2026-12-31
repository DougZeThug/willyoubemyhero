// The sheet that replaced five controls: state is said out loud with `aria-pressed`, not colour,
// which the old sort chips got wrong.
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VaultSortTool, VaultSortSheet } from "./vault-sort-sheet";

beforeEach(() => {
  // The sheet is a vaul Drawer, which claims the pointer on press. jsdom has no
  // pointer capture at all — the same stubs market-panel.test.tsx installs.
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

function renderSheet(over: Partial<React.ComponentProps<typeof VaultSortSheet>> = {}) {
  const props: React.ComponentProps<typeof VaultSortSheet> = {
    open: true,
    onOpenChange: vi.fn(),
    sort: "name",
    onSort: vi.fn(),
    filter: "all",
    onFilter: vi.fn(),
    rearranging: false,
    onRearranging: vi.fn(),
    someHidden: false,
    ...over,
  };
  return { props, ...render(<VaultSortSheet {...props} />) };
}

describe("the sheet's description", () => {
  it("talks about the binder, because card size changes every shelf", () => {
    renderSheet();
    expect(screen.getByText("How your binder reads. Kept on this device.")).toBeInTheDocument();
  });
});

describe("sorting", () => {
  it("offers every order the roster has, including the one that re-deals", () => {
    renderSheet();
    for (const label of ["Name", "Order", "Pick", "Rarity", "Newest", "Shuffle"]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }
  });

  it("says which one is chosen rather than only colouring it", () => {
    // A colour swap alone left a screen reader hearing six identical controls
    // and no answer to "sorted by what".
    renderSheet({ sort: "rarity" });
    expect(screen.getByRole("button", { name: "Rarity" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Name" })).toHaveAttribute("aria-pressed", "false");
  });

  it("hands the choice back", async () => {
    const { props } = renderSheet();
    await userEvent.click(screen.getByRole("button", { name: "Newest" }));
    expect(props.onSort).toHaveBeenCalledWith("newest");
  });

  it("lets shuffle be pressed again, because a re-deal is not a no-op", async () => {
    const { props } = renderSheet({ sort: "shuffle" });
    await userEvent.click(screen.getByRole("button", { name: "Shuffle" }));
    expect(props.onSort).toHaveBeenCalledWith("shuffle");
  });
});

describe("filtering", () => {
  it("offers all four, single-choice — owned and missing are opposites", async () => {
    const { props } = renderSheet({ filter: "spares" });
    expect(screen.getByRole("button", { name: "Spares" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(screen.getByRole("button", { name: "Missing" }));
    expect(props.onFilter).toHaveBeenCalledWith("missing");
  });
});

describe("rearranging", () => {
  it("closes the sheet on the way in, because the arrows are behind it", async () => {
    const { props } = renderSheet({ rearranging: false });
    await userEvent.click(screen.getByRole("button", { name: /rearrange shelves/i }));
    expect(props.onRearranging).toHaveBeenCalledWith(true);
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
  });

  it("is also where it gets turned off, so the control is never stranded", async () => {
    const { props } = renderSheet({ rearranging: true });
    await userEvent.click(screen.getByRole("button", { name: /done rearranging/i }));
    expect(props.onRearranging).toHaveBeenCalledWith(false);
  });

  it("is not on offer while some shelves are out of sight, and says why", async () => {
    const { props, rerender } = renderSheet({ someHidden: true });
    expect(screen.getByRole("button", { name: /rearrange shelves/i })).toBeDisabled();
    expect(screen.getByText(/clear the search or the filter to move shelves/i)).toBeInTheDocument();
    rerender(<VaultSortSheet {...props} someHidden={false} />);
    expect(screen.getByRole("button", { name: /rearrange shelves/i })).toBeEnabled();
    expect(screen.queryByText(/clear the search or the filter to move shelves/i)).toBeNull();
  });
});

describe("the word the sheet is behind", () => {
  it("sits quiet on the defaults", () => {
    render(<VaultSortTool onOpen={vi.fn()} active={false} />);
    const tool = screen.getByRole("button", { name: "Sort and filter" });
    expect(tool.querySelector(".nf-tool-mark")).toBeNull();
  });

  it("opens the sheet", async () => {
    const onOpen = vi.fn();
    render(<VaultSortTool onOpen={onOpen} active={false} />);
    await userEvent.click(screen.getByRole("button", { name: /sort and filter/i }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("is marked while anything is off the default, and says so", () => {
    // So a filtered shelf never reads as a shelf that has lost cards.
    render(<VaultSortTool onOpen={vi.fn()} active />);
    const tool = screen.getByRole("button", { name: "Sort and filter, changed" });
    expect(tool.querySelector(".nf-tool-mark")).not.toBeNull();
  });
});
