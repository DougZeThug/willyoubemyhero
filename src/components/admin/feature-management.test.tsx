import { render, screen, fireEvent, within, waitFor } from "@testing-library/react";
import { it, expect, vi, beforeEach } from "vitest";
import { createQueryWrapper } from "@/test/query";
import type { ManagementState } from "@/lib/wishlist-management";
import FeatureManagement from "./feature-management";

const service = vi.hoisted(() => ({
  getWishlistManagement: vi.fn(),
  updateWishlistManagement: vi.fn(),
}));
vi.mock("@/lib/wishlist-management.functions", () => service);
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));

const revision = "00000000-0000-4000-8000-0000000000cc";
const member = { id: "00000000-0000-4000-8000-0000000000aa", name: "Avery Ace" };
const print = {
  id: "00000000-0000-4000-8000-0000000000bb",
  name: "Orbit",
  collection: null,
  setName: null,
};
const initial: ManagementState = {
  revision,
  core: false,
  matching: false,
  notices: false,
  delivery: false,
  installed: true,
  trade: true,
  pilot: [],
  members: [member],
  prints: [print],
  labels: [],
};
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const confirm = (name: string) =>
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name }));
async function show(state: Partial<ManagementState> = {}) {
  service.getWishlistManagement.mockResolvedValue({ ...initial, ...state });
  render(<FeatureManagement />, createQueryWrapper());
  await screen.findByText("Pilot setup");
}
beforeEach(() => {
  vi.resetAllMocks();
  service.updateWishlistManagement.mockResolvedValue({ ok: true });
});
it("keeps every switch off, and membership changes require an explicit review", async () => {
  await show();
  const switches = screen.getAllByRole("switch");
  expect(switches).toHaveLength(4);
  for (const control of switches) {
    expect(control).toHaveAttribute("aria-checked", "false");
    expect(control).toBeDisabled();
  }
  click(/Pilot members/u);
  fireEvent.click(screen.getByRole("checkbox", { name: member.name }));
  click("Review pilot");
  expect(screen.getByText(/resets matching consent/u)).toBeVisible();
  confirm("Cancel");
  expect(service.updateWishlistManagement).not.toHaveBeenCalled();
  click("Review pilot");
  confirm("Save pilot");
  expect(service.updateWishlistManagement).toHaveBeenCalledWith({
    data: { action: "pilot", revision, members: [member] },
  });
  await screen.findByText("Saved.");
});
it("shows only confirmed changes and keeps device delivery locked", async () => {
  await show({ pilot: [member.id] });
  const core = screen.getByRole("switch", { name: "Private wishlists" });
  fireEvent.click(core);
  expect(core).toHaveAttribute("aria-checked", "false");
  service.getWishlistManagement.mockResolvedValue({
    ...initial,
    pilot: [member.id],
    core: true,
    matching: true,
    notices: true,
    revision: member.id,
  });
  confirm("Turn on");
  await waitFor(() =>
    expect(screen.getByRole("switch", { name: "Private wishlists" })).toHaveAttribute(
      "aria-checked",
      "true",
    ),
  );
  expect(screen.getByRole("switch", { name: "Device alerts" })).toBeDisabled();
  click("Pause all");
  confirm("Pause all");
  expect(service.updateWishlistManagement).toHaveBeenLastCalledWith({ data: { action: "stop" } });
  await screen.findByText("All Stage 3 features paused.");
});
it("previews a reviewed series without publishing the names and handles a stale snapshot", async () => {
  await show({ pilot: [member.id] });
  click(/Print & set approvals/u);
  click("Set matching");
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.change(screen.getByLabelText("Set label"), { target: { value: "Hero Art" } });
  click("Review approval");
  expect(
    within(screen.getByRole("alertdialog")).getByText(/doesn’t publish individual names/u),
  ).toBeVisible();
  expect(service.updateWishlistManagement).not.toHaveBeenCalled();
  service.updateWishlistManagement.mockResolvedValue({ error: "stale" });
  confirm("Publish");
  expect(service.updateWishlistManagement).toHaveBeenCalledWith({
    data: { action: "publish", revision, effect: "set", label: "Hero Art", prints: [print] },
  });
  await screen.findByText(/Settings or print details changed/u);
});
it("keeps revocation separate from approval and confirms the consequence", async () => {
  await show({
    pilot: [member.id],
    labels: [{ id: revision, label: "Orbit", effect: "search", prints: [print.id] }],
  });
  click(/Print & set approvals/u);
  click("Revoke Orbit");
  expect(screen.getByText(/deletes wishes/u)).toBeVisible();
  confirm("Revoke");
  expect(service.updateWishlistManagement).toHaveBeenCalledWith({
    data: { action: "revoke", revision, id: revision },
  });
  await screen.findByText("Saved.");
});
it("never assumes a failed read means off", async () => {
  service.getWishlistManagement.mockRejectedValue(new Error("Unavailable"));
  render(<FeatureManagement />, createQueryWrapper());
  await screen.findByRole("alert");
  expect(screen.queryAllByRole("switch")).toHaveLength(0);
  service.getWishlistManagement.mockResolvedValue(initial);
  click("Refresh settings");
  await screen.findByText("Pilot setup");
});
