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
    for (const word of [/sell/i, /trade/i, /favorite/i, /copies/i, /sign in/i])
      expect(screen.queryByText(word)).toBeNull();
    // What is printed on the card is said with the card, and nowhere beside it.
    expect(screen.getByText(/champion/i)).toHaveTextContent(/^Alice Ace — Combine champion card/);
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

describe("the art and nothing else", () => {
  it("is asked for by its own button, for as many cards as there are, and a tap ends it", async () => {
    const { rerender, props } = stand({ line: "My emergency contacts" });
    await userEvent.click(screen.getByRole("button", { name: "Art only" }));
    expect(dialog()).toHaveAttribute("data-bare", "art");
    rerender(<QuietStage {...props} index={1} line="My emergency contacts" />);
    expect(dialog()).toHaveAttribute("data-bare", "art");
    tapCard();
    await waitFor(() => expect(dialog()).not.toHaveAttribute("data-bare"));
    expect(screen.getByText("My emergency contacts")).toBeVisible();
  });
});

describe("with more to read than the glass can hold", () => {
  const size = (el: HTMLElement) => (el.matches(".nf-quiet") ? 568 : 700);
  const scrollTo = vi.fn();
  const fling = (dy: number) => {
    const card = screen.getByTestId("card-viewer-card");
    const at = (clientY: number, timeStamp: number) => {
      const init = { pointerId: 1, isPrimary: true, clientX: 100, clientY };
      return Object.assign(init, { timeStamp });
    };
    fireEvent.pointerDown(card, at(300, 0));
    fireEvent.pointerMove(card, at(300 + dy / 2, 30));
    fireEvent.pointerMove(card, at(300 + dy, 60));
    fireEvent.pointerUp(card, at(300 + dy, 70));
  };
  beforeEach(() => {
    scrollTo.mockClear();
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return size(this);
    });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(568);
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(764);
    HTMLElement.prototype.scrollTo = scrollTo;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollTo;
  });

  it("scrolls, and a throw on the print goes to the words and back before it puts it away", () => {
    const { props } = stand();
    expect(dialog()).toHaveAttribute("data-long");
    fling(-160);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 764 })); // prettier-ignore
    dialog().scrollTop = 120;
    fling(160);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 0 }));
    expect(props.onClose).not.toHaveBeenCalled();
    dialog().scrollTop = 0;
    fling(160);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});

describe("over a page", () => {
  const quiet = (id: string | null, line?: string, details = false) =>
    ({
      open:
        id === null
          ? null
          : { ids: ["p:ep-alice", "s:pickles", "s:mabel"], id, showcase: false, line },
      details,
      show: vi.fn(),
      present: vi.fn(),
      lineUp: vi.fn(),
      step: vi.fn(),
      close: vi.fn(),
      openDetails: vi.fn(),
      closeDetails: vi.fn(),
    }) satisfies ReturnType<typeof useQuietStage>;

  const about = () => <p>about it</p>;

  it("stands up the card that was tapped and steps by the page's own ids", () => {
    const stage = quiet("p:ep-alice");
    render(<QuietDisplay quiet={stage} cards={[alice, pickles]} details={about} />, { wrapper });
    expect(dialog()).toHaveAccessibleName("Alice Ace");
    fireEvent.click(screen.getByRole("button", { name: "Next: Pickles" }));
    expect(stage.step).toHaveBeenCalledWith("s:pickles");
  });

  it("has the title of the display they were picked up from, and none on any other line of cards", () => {
    const named = quiet("s:pickles", "My emergency contacts");
    const { rerender } = render(<QuietDisplay quiet={named} cards={[alice, pickles]} details={about} />, { wrapper }); // prettier-ignore
    expect(dialog()).toHaveAccessibleName("Pickles");
    expect(screen.getByText("My emergency contacts")).toBeInTheDocument();
    rerender(<QuietDisplay quiet={quiet("s:pickles")} cards={[alice, pickles]} details={about} />);
    expect(screen.queryByText("My emergency contacts")).toBeNull();
  });

  const mabel: ViewerCard = { ...pickles, id: "mabel", name: "Mabel" };

  it("opens its details over itself, with the same cards at the same place", () => {
    const details = vi.fn(() => <p>about it</p>);
    const stage = quiet("s:pickles");
    const show = (up: ReturnType<typeof quiet>) => (
      <QuietDisplay quiet={up} cards={[alice, pickles, mabel]} details={details} />
    );
    const { rerender } = render(show(stage), { wrapper });
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(stage.openDetails).toHaveBeenCalledTimes(1);
    const open = quiet("s:pickles", undefined, true);
    rerender(show(open));
    expect(screen.getByText("about it")).toBeInTheDocument();
    expect(screen.queryByTestId("quiet-stage")).toBeNull();
    expect(details).toHaveBeenLastCalledWith(
      expect.objectContaining({ cards: [alice, pickles, mabel], index: 1, fromStage: true }),
    );
  });

  it.each([
    ["the next one", "s:pickles", [alice, mabel], "s:mabel"],
    ["the one before it at the end of the line", "s:mabel", [alice, pickles], "s:pickles"],
  ])("hands the place to %s when its card goes", (_, up, left, heir) => {
    const stage = quiet(up);
    const all = [alice, pickles, mabel];
    const { rerender } = render(<QuietDisplay quiet={stage} cards={all} details={about} />, {
      wrapper,
    });
    rerender(<QuietDisplay quiet={stage} cards={left} details={about} />);
    expect(stage.step).toHaveBeenCalledWith(heir);
    expect(stage.close).not.toHaveBeenCalled();
    rerender(<QuietDisplay quiet={quiet(heir)} cards={left} details={about} />);
    expect(screen.getByText("The card that was up has left your Vault.")).toBeInTheDocument();
    // Said once, about this one: the next card did not replace anything.
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(screen.queryByText(/has left your Vault/)).toBeNull();
  });

  it("puts away the details of a card that has gone, and says why on the stage", () => {
    const stage = quiet("s:pickles", undefined, true);
    const { rerender } = render(<QuietDisplay quiet={stage} cards={[alice, pickles, mabel]} details={about} />, { wrapper }); // prettier-ignore
    rerender(<QuietDisplay quiet={stage} cards={[alice, mabel]} details={about} />);
    expect(stage.closeDetails).toHaveBeenCalledTimes(1);
    rerender(<QuietDisplay quiet={quiet("s:mabel")} cards={[alice, mabel]} details={about} />);
    expect(dialog()).toHaveAccessibleName("Mabel");
    expect(screen.getByText("The card that was up has left your Vault.")).toBeInTheDocument();
  });

  it("goes with the last of its cards, so the page behind is not left out of reach", () => {
    const stage = quiet("s:pickles");
    const { rerender } = render(<QuietDisplay quiet={stage} cards={[pickles]} details={about} />, {
      wrapper,
    });
    expect(stage.close).not.toHaveBeenCalled();
    rerender(<QuietDisplay quiet={stage} cards={[]} details={about} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(stage.close).toHaveBeenCalledTimes(1);
  });

  it("waits for cards still being read, on the way back from another page", () => {
    const stage = quiet("s:pickles");
    const show = (cards: ViewerCard[], read: "waiting" | "known") => (
      <QuietDisplay quiet={stage} cards={cards} read={read} details={about} />
    );
    const { rerender } = render(show([], "waiting"), { wrapper });
    expect(screen.getByRole("status")).toHaveTextContent("Getting your cards out…");
    // "1 of 1" would be wrong a moment later.
    rerender(show([pickles], "waiting"));
    expect(screen.getByRole("status")).toHaveTextContent("Getting your cards out…");
    rerender(show([alice, pickles, mabel], "known"));
    expect(dialog()).toHaveAccessibleName("Pickles");
    expect(stage.close).not.toHaveBeenCalled();
    expect(stage.step).not.toHaveBeenCalled();
  });

  it("goes away with Escape while they are still being read", () => {
    const stage = quiet("s:pickles");
    render(<QuietDisplay quiet={stage} cards={[]} read="waiting" details={about} />, { wrapper });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(stage.close).toHaveBeenCalledTimes(1);
  });

  it("does not take a read that failed for a card that has gone", () => {
    const stage = quiet("s:pickles");
    const onRetry = vi.fn();
    const show = (cards: ViewerCard[], read: "failed" | "known") => (
      <QuietDisplay quiet={stage} cards={cards} read={read} onRetry={onRetry} details={about} />
    );
    const { rerender } = render(show([alice], "failed"), { wrapper });
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't get your cards out");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(stage.step).not.toHaveBeenCalled();
    expect(stage.close).not.toHaveBeenCalled();
    rerender(show([alice, pickles], "known"));
    expect(dialog()).toHaveAccessibleName("Pickles");
    expect(screen.queryByText(/has left your Vault/)).toBeNull();
  });

  it("goes by the place in the pack where a line of cards has one", () => {
    // The same print twice, at two levels: its own name would find the first of them.
    const twice: ViewerCard[] = [
      { ...pickles, place: "pack:1", now: "gone" },
      { ...pickles, place: "pack:2", tier: "rare" },
    ];
    const stage = quiet("pack:2");
    render(<QuietDisplay quiet={stage} cards={twice} details={about} />, { wrapper });
    expect(screen.getByText("Card 2 of 2, Pickles")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    expect(stage.step).toHaveBeenCalledWith("pack:1");
  });

  it("is not there while nothing is up", () => {
    const stage = quiet(null);
    render(<QuietDisplay quiet={stage} cards={[alice]} details={about} />, { wrapper });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(stage.close).not.toHaveBeenCalled();
  });
});
