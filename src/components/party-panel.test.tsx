// Who a guests-only set is for, in Admin: read off the code on the wall, and put right by hand.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { createQueryWrapper } from "@/test/query";
import type { Party } from "@/lib/party";
import { PartyPanel } from "./party-panel";

const fns = vi.hoisted(() => ({
  getParties: vi.fn(),
  addPartyGuest: vi.fn(),
  removePartyGuest: vi.fn(),
  keepPartyOpen: vi.fn(),
}));
vi.mock("@/lib/party.functions", () => fns);
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const party = (over: Partial<Party> = {}): Party => ({
  set: "party",
  label: "Garden Party",
  code: "TESTC0DE99",
  closesAt: "2999-06-02T04:00:00Z",
  guests: [
    { id: "g1", name: "Alice", byHand: false },
    { id: "g2", name: "Bob", byHand: true },
  ],
  nameless: 2,
  others: [{ id: "p-carol", name: "Carol" }],
  ...over,
});

function mount(...parties: Party[]) {
  fns.getParties.mockResolvedValue(parties);
  return render(<PartyPanel />, { wrapper: createQueryWrapper().wrapper });
}

beforeEach(() => {
  for (const fn of Object.values(fns)) fn.mockReset().mockResolvedValue({ ok: true });
  vi.mocked(toast.success).mockReset();
});

describe("the party's list", () => {
  it("is not there while no set belongs to a party", async () => {
    const { container } = mount();
    await waitFor(() => expect(fns.getParties).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("says who is on it, how, and until when the code works", async () => {
    mount(party());
    expect(await screen.findByText("4 on the list")).toBeVisible();
    expect(screen.getByText("Alice")).toBeVisible();
    expect(screen.getByText(/added by hand/)).toBeVisible();
    expect(screen.getByText(/^And 2 phones without a name yet/)).toBeVisible();
    expect(screen.getByText(/works until June 2, 2999 at 12:00 AM, New York time/)).toBeVisible();
  });

  it("adds somebody who was there and never scanned", async () => {
    mount(party());
    const add = await screen.findByRole("button", { name: "Add" });
    expect(add).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText("Add somebody who was there"), "Carol");
    await userEvent.click(add);
    expect(fns.addPartyGuest).toHaveBeenCalledWith({
      data: { set: "party", participantId: "p-carol" },
    });
    expect(toast.success).toHaveBeenCalledWith("Carol is on the list");
    expect(fns.getParties).toHaveBeenCalledTimes(2);
  });

  it("asks before it takes somebody off, and says when they can come straight back", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    mount(party());
    const remove = await screen.findByRole("button", { name: "Take Bob off the list" });
    await userEvent.click(remove);
    expect(ask).toHaveBeenCalledWith(expect.stringMatching(/can scan it again\.$/));
    expect(fns.removePartyGuest).not.toHaveBeenCalled();
    ask.mockReturnValue(true);
    await userEvent.click(remove);
    expect(fns.removePartyGuest).toHaveBeenCalledWith({ data: { id: "g2" } });
  });

  it("opens the code again once it has stopped", async () => {
    fns.keepPartyOpen.mockResolvedValue({ ok: true, closesAt: "2999-06-03T04:00:00Z" });
    mount(party({ closesAt: "2020-06-02T04:00:00Z" }));
    expect(await screen.findByText(/stopped working on June 2, 2020/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Open it for 24 hours" }));
    expect(fns.keepPartyOpen).toHaveBeenCalledWith({ data: { set: "party" } });
    expect(toast.success).toHaveBeenCalledWith("The code works until June 3, 2999 at 12:00 AM");
  });

  it("copies the address the printed code leads to", async () => {
    const user = userEvent.setup();
    mount(party());
    await user.click(await screen.findByRole("button", { name: "Copy its link" }));
    expect(await navigator.clipboard.readText()).toBe(
      `${window.location.origin}/party?pass=TESTC0DE99`,
    );
  });

  it("does not pass off a list it could not read as no party", async () => {
    fns.getParties.mockRejectedValue(new Error("offline"));
    render(<PartyPanel />, { wrapper: createQueryWrapper().wrapper });
    expect(await screen.findByText(/Couldn't check who is on the party's list/)).toBeVisible();
  });

  it("says so over a list it could not read again", async () => {
    mount(party());
    const longer = await screen.findByRole("button", { name: /24 hours longer/ });
    fns.getParties.mockRejectedValue(new Error("offline"));
    await userEvent.click(longer);
    expect(await screen.findByText(/Couldn't check who is on the party's list/)).toBeVisible();
    expect(longer).toBeVisible();
  });
});
