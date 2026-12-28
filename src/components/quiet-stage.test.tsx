// The card held up for somebody else: what is on the glass, what a tap clears, and that nothing
// it clears is out of reach. Where it sits in the history is use-quiet-stage.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ViewerCard } from "./card-viewer";
import { QuietDisplay, QuietStage } from "./quiet-stage";
import type { useQuietStage } from "@/hooks/use-quiet-stage";
import { rarityStyle } from "@/lib/card-rarity";
import { secretFoil } from "@/lib/secret-cards";
import { createQueryWrapper } from "@/test/query";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/lib/card-sfx", () => ({ playFlip: vi.fn() }));

const { wrapper } = createQueryWrapper();

const alice: ViewerCard = {
  kind: "roster",
  id: "ep-alice",
  name: "Alice Ace",
  rarity: rarityStyle("champion"),
  edition: "standard",
  frontUrl: null,
  backUrl: null,
  back: <div>back of Alice</div>,
  locked: false,
  copies: 1,
  pulledOn: "2026-12-26",
};
const pickles: ViewerCard = {
  kind: "secret",
  id: "pickles",
  name: "Pickles",
  rarity: secretFoil("rosette", "none", "mythic"),
  tier: "mythic",
  collection: "pets",
  flavour: null,
  firstPulledOn: "2026-07-28",
  ownerCount: 3,
  frontUrl: null,
  backUrl: null,
  back: <div>back of Pickles</div>,
  copies: 1,
};

function stand(over: Partial<React.ComponentProps<typeof QuietStage>> = {}) {
  const props = { cards: [alice, pickles], index: 0, onStep: vi.fn(), onClose: vi.fn(), ...over };
  return { props, ...render(<QuietStage {...props} />, { wrapper }) };
}
const dialog = () => screen.getByRole("dialog");
const tapCard = () => {
  const card = screen.getByTestId("card-viewer-card");
  fireEvent.pointerDown(card, { pointerId: 1, clientX: 100, clientY: 100 });
  fireEvent.pointerUp(card, { pointerId: 1, clientX: 100, clientY: 100 });
  fireEvent.click(card);
};

beforeEach(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
});
afterEach(() => {
  delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
});

describe("the quiet stage", () => {
  it("is the card, where it is from and when it was pulled, and nothing about the account", () => {
    stand();
    expect(dialog()).toHaveAccessibleName("Alice Ace");
    expect(screen.getByText("Roster · Pulled 26 Dec")).toBeInTheDocument();
    for (const word of [/sell/i, /trade/i, /favorite/i, /copies/i, /champion/i, /sign in/i])
      expect(screen.queryByText(word)).toBeNull();
  });

  it("names the set a secret is from, and never its level", () => {
    stand({ index: 1 });
    expect(screen.getByText("Pets")).toBeInTheDocument();
    expect(screen.queryByText(/mythic/i)).toBeNull();
  });

  it("says nothing about a day it does not know", () => {
    stand({ cards: [{ ...alice, pulledOn: null }] });
    expect(screen.getByText("Roster")).toBeInTheDocument();
    expect(screen.queryByText(/pulled/i)).toBeNull();
  });

  it("clears its buttons on a tap and brings them back on the next, all of them reachable", async () => {
    stand({ onDetails: vi.fn() });
    expect(dialog()).not.toHaveAttribute("data-bare");
    tapCard();
    // A beat later: until then it could still be the first half of a double tap.
    await waitFor(() => expect(dialog()).toHaveAttribute("data-bare"));
    // Out of sight is a matter for the stylesheet. A screen reader still has every one.
    for (const name of ["Back", "Details", "Flip", "Next: Pickles", "Previous: Pickles"])
      expect(screen.getByRole("button", { name })).toBeEnabled();
    tapCard();
    await waitFor(() => expect(dialog()).not.toHaveAttribute("data-bare"));
  });

  it("says what a press on the card does, and leaves the turning to its own button", async () => {
    stand();
    const print = () => within(screen.getByTestId("card-viewer-card")).getByRole("button");
    expect(print()).toHaveAccessibleName(/^Alice Ace.*\. Hide controls$/);
    expect(print()).not.toHaveAttribute("aria-pressed");
    print().focus();
    await userEvent.keyboard("{Enter}");
    expect(dialog()).toHaveAttribute("data-bare");
    expect(print()).toHaveAccessibleName(/\. Show controls$/);
    // Still face up: the press never reached the flip.
    expect(screen.getByRole("button", { name: "Flip" })).toHaveAttribute("aria-pressed", "false");
    // What a screen reader sends is a click with no pointer behind it, and does the same.
    fireEvent.click(print());
    expect(dialog()).not.toHaveAttribute("data-bare");
  });

  it("steps and closes from a keyboard", () => {
    const { props } = stand();
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(props.onStep).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    expect(props.onStep).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("has no way to the next card when there is only the one", () => {
    const { props } = stand({ cards: [alice] });
    expect(screen.queryByRole("button", { name: /next|previous/i })).toBeNull();
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(props.onStep).not.toHaveBeenCalled();
  });

  it("lands the next card face up, however the last one was left", async () => {
    const { rerender, props } = stand();
    await userEvent.click(screen.getByRole("button", { name: "Flip" }));
    expect(screen.getByRole("button", { name: "Front" })).toHaveAttribute("aria-pressed", "true");
    rerender(<QuietStage {...props} index={1} />);
    expect(screen.getByRole("button", { name: "Flip" })).toHaveAttribute("aria-pressed", "false");
  });
});

describe("over a page", () => {
  const quiet = (id: string | null) =>
    ({
      open: id === null ? null : { ids: ["p:ep-alice", "s:pickles"], id, showcase: false },
      show: vi.fn(),
      present: vi.fn(),
      lineUp: vi.fn(),
      step: vi.fn(),
      close: vi.fn(),
      leave: vi.fn(),
    }) satisfies ReturnType<typeof useQuietStage>;

  it("stands up the card that was tapped and steps by the page's own ids", () => {
    const stage = quiet("p:ep-alice");
    render(<QuietDisplay quiet={stage} cards={[alice, pickles]} />, { wrapper });
    expect(dialog()).toHaveAccessibleName("Alice Ace");
    fireEvent.click(screen.getByRole("button", { name: "Next: Pickles" }));
    expect(stage.step).toHaveBeenCalledWith("s:pickles");
  });

  it("goes when its card does, so the page behind is not left out of reach", () => {
    const stage = quiet("s:pickles");
    const { rerender } = render(<QuietDisplay quiet={stage} cards={[alice, pickles]} />, { wrapper }); // prettier-ignore
    expect(stage.close).not.toHaveBeenCalled();
    rerender(<QuietDisplay quiet={stage} cards={[alice]} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(stage.close).toHaveBeenCalledTimes(1);
  });

  it("is not there while nothing is up", () => {
    const stage = quiet(null);
    render(<QuietDisplay quiet={stage} cards={[alice]} />, { wrapper });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(stage.close).not.toHaveBeenCalled();
  });
});
