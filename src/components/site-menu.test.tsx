// Everything that is not the cards. Pinned: game day answers to the commissioner's switches in
// here too, a tap closes it behind you, and the four settings are the same ones as on your page.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SiteMenu } from "./site-menu";
import { eventTabs, navTabs } from "@/lib/nav";

const access = vi.hoisted(() => vi.fn(() => false));
vi.mock("@/hooks/use-admin-menu", () => ({ useAdminMenu: access }));

const community = vi.hoisted(() => ({
  summary: null as null | { enabled: boolean; trades: boolean },
}));
vi.mock("@/hooks/use-community", () => ({ useCommunity: () => community }));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, onClick }: { to: string; children: ReactNode; onClick: () => void }) => (
    <a
      href={to}
      onClick={(e) => {
        e.preventDefault();
        onClick();
      }}
    >
      {children}
    </a>
  ),
}));

// vaul claims the pointer on press and jsdom has no pointer capture.
beforeAll(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
});
afterAll(() => {
  delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
});

function open(hidden: string[] = []) {
  const onOpenChange = vi.fn();
  render(<SiteMenu open onOpenChange={onOpenChange} events={eventTabs(navTabs({ hidden }))} />);
  return onOpenChange;
}
const places = () =>
  within(screen.getByRole("navigation", { name: "More" }))
    .getAllByRole("link")
    .map((a) => a.getAttribute("href"));

describe("SiteMenu", () => {
  it("gives admins a direct console link that closes the menu", async () => {
    access.mockReturnValue(true);
    try {
      const close = open(["league", "board"]);
      expect(places()).toEqual(["/you", "/admin"]);
      await userEvent.click(screen.getByRole("link", { name: /Admin console/u }));
      expect(close).toHaveBeenCalledExactlyOnceWith(false);
    } finally {
      access.mockReturnValue(false);
    }
  });
  it("keeps the community link below the pass even between seasons", () => {
    community.summary = { enabled: true, trades: false };
    try {
      open(["board", "league"]);
      expect(places()).toEqual(["/you", "/community"]);
      expect(screen.getByText("Pulls and sets")).toBeVisible();
    } finally {
      community.summary = null;
    }
  });
  it("leads with your pass, then game day", () => {
    open();
    expect(places()).toEqual(["/you", "/leaderboard", "/league", "/awards"]);
  });

  it("does not smuggle back a row the commissioner switched off, nor what hangs off it", () => {
    open(["league"]);
    expect(places()).toEqual(["/you", "/leaderboard"]);
  });

  it("closes behind whoever goes somewhere", async () => {
    const onOpenChange = open();
    await userEvent.click(screen.getByRole("link", { name: /league/i }));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("carries the settings of this handset, with the sound off until somebody asks", () => {
    open();
    const pressed = (name: RegExp) =>
      screen.getByRole("button", { name }).getAttribute("aria-pressed");
    expect(pressed(/^sound/i)).toBe("false");
    expect(pressed(/^haptics/i)).toBe("true");
    expect(pressed(/^tilt/i)).toBe("false");
    expect(pressed(/^reduce motion/i)).toBe("false");
  });
});
