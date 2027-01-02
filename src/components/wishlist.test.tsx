import { render, screen, fireEvent } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { createQueryWrapper } from "@/test/query";
import type { Wishes } from "@/hooks/use-wishlist";
import { Wishlist } from "./wishlist";

vi.mock("@/hooks/use-back-step", () => ({
  useBackStep: (_: string, back: () => void) => ({ take: vi.fn(), back }),
}));
vi.mock("./ui/drawer", () => ({
  Drawer: "section",
  DrawerTitle: "h2",
  DrawerDescription: "p",
  DrawerContent: "div",
}));
function show(count: number) {
  const request = vi.fn();
  const items = Array.from({ length: count }, (_, i) => ({
    key: String(i),
    version: String(i),
    kind: "exact",
    label: `Hero ${i}`,
  }));
  const wishes = {
    state: { scope: "scope", available: true, live: true, joined: false, items },
    online: true,
    request,
  } as unknown as Wishes;
  render(<Wishlist w={wishes} close={vi.fn()} lookup={vi.fn()} backUrl={null} build={vi.fn()} />);
  return request;
}
it("keeps an empty account private until the collector deliberately joins", () => {
  const request = show(0);
  expect(screen.getByRole("button", { name: "Add cards" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Find trades" }));
  expect(screen.getByText(/No offer is sent/u)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Keep private" }));
  expect(request).not.toHaveBeenCalled();
});
it("explains the cap and keeps removal available", () => {
  show(8);
  expect(screen.getByText(/Your wishlist is full/u)).toBeVisible();
  expect(screen.getAllByRole("button", { name: /Remove Hero/u })).toHaveLength(8);
  expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
});
it("keeps a versioned wish until removal is explicitly confirmed", async () => {
  const request = show(1);
  const remove = () => fireEvent.click(screen.getByRole("button", { name: "Remove Hero 0" }));
  remove();
  fireEvent.click(screen.getByRole("button", { name: "Keep" }));
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValue({ items: [] });
  remove();
  fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
  expect(await screen.findByText("Wish removed.")).toBeVisible();
  expect(request).toHaveBeenCalledWith({
    action: "remove",
    key: "0",
    version: "0",
    scope: "scope",
  });
});

it("keeps keyboard focus inside the decision and restores Remove on Keep", () => {
  show(1);
  const remove = screen.getByRole("button", { name: "Remove Hero 0" });
  remove.focus();
  fireEvent.click(remove);
  const keep = screen.getByRole("button", { name: "Keep" });
  expect(keep).toHaveFocus();
  fireEvent.click(keep);
  expect(screen.getByRole("button", { name: "Remove Hero 0" })).toHaveFocus();
});

it("lets a collector reset a stale page or clear a pack filter after expiry", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({ leads: [], cursor: "page-two" })
    .mockResolvedValue(null);
  const clearFocus = vi.fn();
  const wishes = {
    state: { scope: "session", available: true, live: true, joined: true, items: [] },
    online: true,
    request,
  } as unknown as Wishes;
  render(
    <Wishlist
      w={wishes}
      focus="receipt"
      clearFocus={clearFocus}
      close={vi.fn()}
      lookup={vi.fn()}
      backUrl={null}
      build={vi.fn()}
    />,
    createQueryWrapper(),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
  fireEvent.click(await screen.findByRole("button", { name: "First page" }));
  expect(request).toHaveBeenLastCalledWith(
    expect.objectContaining({ cursor: undefined, focus: "receipt" }),
    expect.anything(),
  );
  const leads = document.getElementById("wishlist-leads");
  if (!leads) throw new Error("Missing leads region");
  leads.scrollIntoView = vi.fn();
  fireEvent.click(screen.getByRole("button", { name: /All matches/u }));
  expect(leads.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
  expect(clearFocus).toHaveBeenCalledOnce();
});
