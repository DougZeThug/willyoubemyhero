// What stands under the price of a card: only a balance that is known lets anybody buy, and a
// purchase nobody answered is never called a failure.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BuyAct } from "./buy-act";

type Props = Parameters<typeof BuyAct>[0];

function show(props: Partial<Props> = {}) {
  const act: Props = {
    price: 225,
    purse: { balance: 3310 },
    offline: false,
    busy: false,
    overdue: false,
    unheard: null,
    onBuy: vi.fn(),
    onLook: vi.fn(),
    onVault: vi.fn(),
    onEarn: vi.fn(),
    onClose: vi.fn(),
    ...props,
  };
  render(<BuyAct {...act} />);
  return act;
}

const buttons = () => screen.getAllByRole("button").map((b) => b.textContent);

describe("a price", () => {
  it("can be paid from a balance that covers it", async () => {
    const { onBuy } = show();
    await userEvent.click(screen.getByRole("button", { name: "Buy for 225 dust" }));
    expect(onBuy).toHaveBeenCalledOnce();
  });

  it.each([
    [3310, "You need 6,689 more dust for this one."],
    [0, "You need 9,999 more dust for this one."],
  ])("says how much is missing from %i", (balance, words) => {
    show({ price: 9999, purse: { balance } });
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(buttons()).toEqual(["Earn dust"]);
  });

  it("waits for a balance that is still being counted", () => {
    show({ purse: { balance: undefined } });
    expect(screen.getByRole("button", { name: "Checking balance…" })).toBeDisabled();
  });

  it("asks again when the balance could not be counted, or can be left", async () => {
    // Also with an older number at hand: that one may be long spent.
    const onAgain = vi.fn();
    const { onClose } = show({ purse: { balance: 3310, failed: true, onAgain } });
    expect(screen.queryByRole("button", { name: /^buy for/i })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onAgain).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps the reason on the page while offline", () => {
    show({ offline: true });
    expect(screen.getByRole("button", { name: "Buy for 225 dust" })).toBeDisabled();
    expect(screen.getByText(/you’re offline/i)).toBeInTheDocument();
  });
});

describe("a purchase on its way", () => {
  it("cannot be sent twice, and says after a while where to look", () => {
    show({ busy: true });
    expect(screen.getByRole("button", { name: "Buying…" })).toBeDisabled();
    expect(buttons()).toEqual(["Buying…"]);
  });

  it("can be put down once it hangs, without being called a failure", () => {
    show({ busy: true, overdue: true });
    expect(screen.getByText(/may have gone through already/i)).toBeInTheDocument();
    expect(buttons()).toEqual(["Buying…", "Look in your Vault", "Close"]);
    expect(screen.getByRole("button", { name: "Buying…" })).toBeDisabled();
  });

  it("holds the next card without speaking of it as bought", () => {
    show({ busy: true, overdue: true, elsewhere: true });
    expect(screen.getByRole("button", { name: /other purchase/i })).toBeDisabled();
    expect(screen.queryByText(/gone through/i)).toBeNull();
  });
});

describe("a purchase nobody answered", () => {
  it("offers to look again when the shelf could not be read either", async () => {
    const { onLook } = show({ unheard: "unknown" });
    expect(screen.queryByRole("button", { name: /^buy for/i })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Look again" }));
    expect(onLook).toHaveBeenCalledOnce();
  });
});
