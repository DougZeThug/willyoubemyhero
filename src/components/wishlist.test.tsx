import { render, screen, fireEvent } from "@testing-library/react";
import { expect, it, vi } from "vitest";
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
  expect(screen.getByText(/No offer is sent/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Keep private" }));
  expect(request).not.toHaveBeenCalled();
});
it("explains the cap and keeps removal available", () => {
  show(8);
  expect(screen.getByText(/Your wishlist is full/)).toBeVisible();
  expect(screen.getAllByRole("button", { name: /Remove Hero/ })).toHaveLength(8);
  expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
});
