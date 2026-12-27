// The Showcase: which card it opens on, how to get to the others, and what it says when there is
// nothing to put on it. That Back puts it away is use-quiet-stage.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ViewerCard } from "./card-viewer";
import { ShowcaseDisplay } from "./showcase-display";
import type { StageCard } from "./showcase-stage";
import { rarityStyle } from "@/lib/card-rarity";
import { createQueryWrapper } from "@/test/query";
import { useQuietStage } from "@/test/quiet-stage";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/lib/card-sfx", () => ({ playFlip: vi.fn() }));

const { wrapper } = createQueryWrapper();
const player = (id: string, name: string): ViewerCard => ({
  kind: "roster",
  id,
  name,
  rarity: rarityStyle("base"),
  edition: "standard",
  frontUrl: null,
  backUrl: null,
  back: <div>back of {name}</div>,
  locked: false,
  copies: 1,
});
const THREE = [player("a", "Alice"), player("b", "Bob"), player("c", "Cal")];
const HELD: StageCard[] = THREE.map((card) => ({ id: `p:${card.id}`, name: card.name, url: null }));

type Props = React.ComponentProps<typeof ShowcaseDisplay>;
function Screen(props: Partial<Props>) {
  const quiet = useQuietStage();
  return (
    <>
      <button type="button" onClick={quiet.present}>
        Open it
      </button>
      <ShowcaseDisplay
        quiet={quiet}
        cards={THREE}
        held={HELD}
        staged={HELD.map((card) => card.id)}
        onSave={vi.fn()}
        read="known"
        {...props}
      />
    </>
  );
}
async function present(props: Partial<Props> = {}) {
  const view = render(<Screen {...props} />, { wrapper });
  await userEvent.click(screen.getByRole("button", { name: "Open it" }));
  return view;
}
const stage = () => within(screen.getByTestId("quiet-stage"));
/** The one standing there, by what a screen reader is told and by which small one is marked. */
const standing = () => stage().getByRole("button", { current: true }).getAttribute("aria-label");

beforeEach(() => {
  // The sheet is a vaul drawer, which claims the pointer on press; jsdom has no capture.
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
});
afterEach(() => {
  delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
});

describe("the Showcase", () => {
  it("opens on the featured print, with all three small ones in their owner's order", async () => {
    await present();
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Showcase");
    expect(standing()).toBe("Show Bob");
    expect(stage().getByText("Card 2 of 3, Bob")).toBeInTheDocument();
    expect(
      within(stage().getByRole("group", { name: "On display" }))
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Show Alice", "Show Bob", "Show Cal"]);
  });

  it("turns through all three by the small prints, the arrows beside it and the keyboard", async () => {
    await present();
    await userEvent.click(stage().getByRole("button", { name: "Show Cal" }));
    expect(standing()).toBe("Show Cal");
    await userEvent.click(stage().getByRole("button", { name: "Next: Alice" }));
    expect(standing()).toBe("Show Alice");
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(standing()).toBe("Show Bob");
    fireEvent.keyDown(document, { key: "ArrowLeft" });
    expect(standing()).toBe("Show Alice");
  });

  it("has a way out in its top bar, and Escape", async () => {
    await present();
    await userEvent.click(stage().getByRole("button", { name: "Back" }));
    expect(screen.queryByTestId("quiet-stage")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open it" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("quiet-stage")).toBeNull();
  });

  it("has no small prints under a display of one", async () => {
    await present({ cards: THREE.slice(0, 1) });
    expect(stage().queryByRole("group", { name: "On display" })).toBeNull();
    expect(stage().getByRole("button", { name: "Flip" })).toBeInTheDocument();
  });

  it("goes back to the featured one when the card up there has left the display", async () => {
    const { rerender } = await present();
    await userEvent.click(stage().getByRole("button", { name: "Show Cal" }));
    rerender(<Screen cards={THREE.slice(0, 2)} />);
    expect(standing()).toBe("Show Alice");
  });

  it("chooses the cards on a sheet over itself, and is out of reach under it", async () => {
    await present();
    await userEvent.click(stage().getByRole("button", { name: "Edit" }));
    // Inside the stage: a sheet hung from the page would be under it.
    const sheet = await stage().findByRole("dialog");
    expect(within(sheet).getByRole("button", { name: "Take Alice off the stage" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Flip", hidden: true }).closest("[inert]")).not.toBeNull(); // prettier-ignore
    expect(sheet).toContainElement(document.activeElement as HTMLElement);
    // The arrows belong to the sheet while it is up.
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(stage().getByText("Card 2 of 3, Bob")).toBeInTheDocument();
    // And once it is gone, the focus is on the button that brought it.
    await userEvent.click(within(sheet).getByRole("button", { name: /^Save display/ }));
    expect(screen.getByRole("button", { name: "Edit", hidden: true })).toHaveFocus();
  });
});

describe("a Showcase with nothing on it", () => {
  it.each([
    [
      "nobody owns anything yet",
      { held: [], read: "known" },
      "Nothing to show yet",
      ["Back to your vault"],
    ],
    [
      "its owner took everything down",
      { held: HELD, read: "known" },
      "An empty stage",
      ["Choose cards", "Back to your vault"],
    ],
    [
      "the cards would not come",
      { held: [], read: "failed" },
      "Couldn't get your cards out",
      ["Back to your vault"],
    ],
  ] satisfies [string, Partial<Props>, string, string[]][])(
    // prettier-ignore
    "says so, with the way back, when %s",
    async (_, props, title, ways) => {
      await present({ cards: [], staged: [], ...props });
      expect(stage().getByRole("heading", { name: title })).toBeInTheDocument();
      for (const name of ways) expect(stage().getByRole("button", { name })).toBeInTheDocument();
      // One way to choose at most, beside whatever the top bar has.
      expect(stage().queryAllByRole("button", { name: "Choose cards" })).toHaveLength(ways.length - 1); // prettier-ignore
      await userEvent.click(stage().getByRole("button", { name: "Back to your vault" }));
      expect(screen.queryByTestId("quiet-stage")).toBeNull();
    },
  );

  it("says nothing about them while they are on their way", async () => {
    await present({ cards: [], staged: [], held: [], read: "waiting" });
    expect(stage().getByRole("status")).toHaveTextContent("Getting your cards out…");
    expect(stage().queryByRole("heading")).toBeNull();
    // And is not a trap.
    expect(stage().getByRole("button", { name: "Back" })).toBeEnabled();
  });
});
