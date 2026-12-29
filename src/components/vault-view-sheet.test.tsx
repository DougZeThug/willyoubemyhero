// How the vault is laid out, which used to be a row of four on the page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VaultViewSheet } from "./vault-view-sheet";

beforeEach(() => {
  // A vaul Drawer claims the pointer on press, and jsdom has none to give.
  HTMLElement.prototype.setPointerCapture = vi.fn();
});
afterEach(() => {
  delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
});

function sheet() {
  const calls = { onOpenChange: vi.fn(), onView: vi.fn(), onShowcase: vi.fn() };
  render(<VaultViewSheet open view="gallery" {...calls} />);
  return calls;
}

describe("VaultViewSheet", () => {
  it("says which of the three it is on, in more than a colour", () => {
    sheet();
    const views = within(screen.getByRole("group", { name: "View" })).getAllByRole("button");
    expect(views.map((view) => view.querySelector("b")!.textContent)).toEqual([
      "Binder",
      "Gallery",
      "Compact",
    ]);
    const [binder, gallery] = views;
    expect(gallery).toHaveAttribute("aria-pressed", "true");
    expect(gallery!.querySelectorAll("svg")).toHaveLength(2);
    expect(binder!.querySelectorAll("svg")).toHaveLength(1);
  });

  it("has the focus itself, where Tab goes on to the first choice", async () => {
    sheet();
    const dialog = screen.getByRole("dialog", { name: "View" });
    await waitFor(() => expect(dialog).toHaveFocus());
    await userEvent.tab();
    expect(screen.getByRole("button", { name: /^Binder/ })).toHaveFocus();
  });

  it("puts a choice in place and gets out of the way of it", async () => {
    const { onView, onOpenChange } = sheet();
    await userEvent.click(screen.getByRole("button", { name: /^Compact/ }));
    expect(onView).toHaveBeenCalledWith("compact");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("leads to the Showcase without calling it a view", async () => {
    const { onView, onOpenChange, onShowcase } = sheet();
    const showcase = screen.getByRole("button", { name: /^Showcase/ });
    expect(showcase).not.toHaveAttribute("aria-pressed");
    await userEvent.click(showcase);
    expect(onShowcase).toHaveBeenCalledOnce();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onView).not.toHaveBeenCalled();
  });
});
