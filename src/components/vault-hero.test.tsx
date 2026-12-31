// The binder's title line, and the not-yet-signed-in prompts over it, each of which got wrong
// once already.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { VaultHero, VaultNotices } from "./vault-hero";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, ...rest }: { children: React.ReactNode; to: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

describe("VaultHero", () => {
  it("keeps the heading the rest of the app navigates by", () => {
    render(<VaultHero summary="11 / 13" />);
    expect(screen.getByRole("heading", { level: 1, name: /my vault/i })).toBeInTheDocument();
    expect(screen.getByText("11 / 13")).toBeInTheDocument();
  });

  it("puts the screen's own controls beside the title", () => {
    render(<VaultHero summary={null} actions={<button>Search</button>} />);
    expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
  });

  it("counts nothing but the collection", () => {
    // "N of M printed" was an admin concept, and the dust total stands in the header.
    render(<VaultHero summary="11 / 13" />);
    expect(screen.queryByText(/printed|packs? opened|secrets? pulled|dust/i)).toBeNull();
  });
});

function renderNotices(over: Partial<React.ComponentProps<typeof VaultNotices>> = {}) {
  return render(<VaultNotices isMember wasMember={false} {...over} />);
}

describe("VaultNotices", () => {
  it("tells a guest where their cards are, with the way to keep them", () => {
    renderNotices({ isMember: false });
    const link = screen.getByRole("link", { name: /save your collection/i });
    expect(link).toHaveAttribute("href", "/claim");
    expect(link).toHaveTextContent("Guest · Saved on this device only");
  });

  it("doesn't call them saved where the browser keeps nothing, or offer to save them", () => {
    // Signing in needs the same storage, so that way on would fail a screen later.
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    renderNotices({ isMember: false });
    expect(screen.getByRole("status")).toHaveTextContent(/not saved/i);
    expect(screen.queryByText(/saved on this device/i)).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    blocked.mockRestore();
  });

  it("leaves somebody signed in without a name to the box that asks for one", () => {
    const { container } = renderNotices({ isMember: false, signedIn: true });
    expect(container).toBeEmptyDOMElement();
  });

  it("calls nobody a guest before it is known who this is", () => {
    const { container, rerender } = renderNotices({ isMember: false, known: false });
    expect(container).toBeEmptyDOMElement();
    rerender(<VaultNotices isMember={false} wasMember={false} known />);
    expect(screen.getByRole("link", { name: /save your collection/i })).toBeInTheDocument();
  });

  it("does not wait with the warning where the browser keeps nothing", () => {
    // Nobody can be signed in there, so there is nothing to wait for.
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    renderNotices({ isMember: false, known: false });
    expect(screen.getByRole("status")).toHaveTextContent(/not saved/i);
    blocked.mockRestore();
  });

  it("takes no room at all from a member", () => {
    const { container } = renderNotices({ isMember: true });
    expect(container).toBeEmptyDOMElement();
  });

  it("tells a member on a new phone where their collection went", () => {
    renderNotices({ isMember: false, wasMember: true });
    expect(screen.getByText(/under your name, not on this phone/i)).toBeInTheDocument();
  });

  it("says why the shelf is empty when linking failed", () => {
    // The message used to live only on /auth, so a deep link into the vault
    // showed an empty shelf and no reason for it.
    renderNotices({
      syncError: "Your cards are safe, but this phone could not finish linking them.",
    });
    expect(screen.getByText(/could not finish linking them/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /try again/i })).toHaveAttribute("href", "/auth");
  });

  it("gives the sync-error retry link a thumb-sized target", () => {
    renderNotices({ syncError: "Could not link." });
    const link = screen.getByRole("link", { name: /try again/i });
    // A pseudo-element hit area, not min-h-11: that would stretch the small
    // paragraph's line box to 44px and space its lines unevenly.
    expect(link.className).toContain("before:-inset-y-4");
    expect(link.className).not.toContain("min-h-11");
    expect(link.className).not.toContain("inline-flex");
  });
});
