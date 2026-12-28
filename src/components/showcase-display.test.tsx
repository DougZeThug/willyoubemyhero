// The Showcase: which card it opens on, how to get to the others, and what it says when there is
// nothing to put on it. That Back puts it away is use-quiet-stage.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ViewerCard } from "./card-viewer";
import { ShowcaseDisplay } from "./showcase-display";
import type { StageCard } from "./showcase-stage";
import type { StageEditor } from "@/hooks/use-stage";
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
/** Everything read, and all of it on the stage unless a test says otherwise. */
const editor = (over: Partial<StageEditor> = {}): StageEditor => ({
  held: HELD,
  start: HELD.map((card) => card.id),
  unread: () => false,
  late: null,
  line: "",
  ...over,
});
const NONE = editor({ held: [], start: [] });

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
        stage={editor()}
        missing={null}
        onSave={vi.fn(() => true)}
        onRetry={vi.fn()}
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

  it("says over them what they are together, when their owner has, and not over one alone", async () => {
    const line = "My emergency contacts";
    const { rerender } = await present({ stage: editor({ line }) });
    expect(stage().getByText(line)).toBeInTheDocument();
    rerender(<Screen stage={editor({ line })} cards={THREE.slice(0, 1)} />);
    expect(stage().queryByText(line)).toBeNull();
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
      { stage: NONE, read: "known" },
      "Nothing to show yet",
      ["Back to your vault"],
    ],
    [
      "its owner took everything down",
      { stage: editor({ start: [] }), read: "known" },
      "An empty stage",
      ["Choose cards", "Back to your vault"],
    ],
    [
      "the cards would not come",
      { stage: NONE, read: "failed" },
      "Couldn't get your cards out",
      ["Try again", "Back to your vault"],
    ],
  ] satisfies [string, Partial<Props>, string, string[]][])(
    // prettier-ignore
    "says so, with the way back, when %s",
    async (_, props, title, ways) => {
      await present({ cards: [], ...props });
      expect(stage().getByRole("heading", { name: title })).toBeInTheDocument();
      for (const name of ways) expect(stage().getByRole("button", { name })).toBeInTheDocument();
      // One way to choose at most, beside whatever the top bar has.
      expect(stage().queryAllByRole("button", { name: "Choose cards" })).toHaveLength(ways.includes("Choose cards") ? 1 : 0); // prettier-ignore
      await userEvent.click(stage().getByRole("button", { name: "Back to your vault" }));
      expect(screen.queryByTestId("quiet-stage")).toBeNull();
    },
  );

  it("says nothing about them while they are on their way", async () => {
    await present({ cards: [], stage: NONE, read: "waiting" });
    expect(stage().getByRole("status")).toHaveTextContent("Getting your cards out…");
    expect(stage().queryByRole("heading")).toBeNull();
    // And is not a trap.
    expect(stage().getByRole("button", { name: "Back" })).toBeEnabled();
  });
});

describe("the sheet the display is chosen on", () => {
  const open = async (props: Partial<Props> = {}) => {
    const onSave = vi.fn((..._: unknown[]) => true);
    const view = await present({ onSave, ...props });
    await userEvent.click(stage().getByRole("button", { name: "Edit" }));
    const sheet = within(await stage().findByRole("dialog"));
    const spots = () => within(sheet.getByRole("list", { name: "On the stage" })).getAllByRole("listitem"); // prettier-ignore
    const save = () => userEvent.click(sheet.getByRole("button", { name: /^Save display/ }));
    /** Which spot says it is the one the Showcase opens on. */
    const featured = () => spots().map((li) => /Featured/.test(li.textContent));
    return { ...view, onSave, sheet, spots, save, featured };
  };

  it("marks the featured one, and moves the mark with every change", async () => {
    const { sheet, featured } = await open();
    expect(featured()).toEqual([false, true, false]);
    await userEvent.click(sheet.getByRole("button", { name: "Move Cal left" }));
    expect(featured()).toEqual([false, true, false]);
    await userEvent.click(sheet.getByRole("button", { name: "Take Alice off the stage" }));
    expect(featured()).toEqual([true, false, false]);
    for (const name of ["Cal", "Bob"])
      await userEvent.click(sheet.getByRole("button", { name: `Take ${name} off the stage` }));
    expect(featured()).toEqual([false, false, false]);
  });

  it("takes a line for the three, once there is more than one, and says where it stays", async () => {
    const { sheet, onSave, save } = await open({ stage: editor({ line: "The lawyers" }) });
    const field = () => sheet.queryByRole("textbox", { name: "What are they together?" });
    expect(field()).toHaveValue("The lawyers");
    expect(field()).toHaveAccessibleDescription(/never part of a share/);
    await userEvent.clear(field()!);
    await userEvent.type(field()!, "My emergency contacts");
    await userEvent.click(sheet.getByRole("button", { name: "Take Alice off the stage" }));
    await save();
    expect(onSave).toHaveBeenCalledWith(["p:b", "p:c"], "My emergency contacts");
  });

  it("stays up with the draft in it when the phone would not save", async () => {
    const { sheet, spots, onSave, save } = await open();
    onSave.mockReturnValueOnce(false);
    await userEvent.click(sheet.getByRole("button", { name: "Take Alice off the stage" }));
    await save();
    expect(sheet.getByRole("alert")).toHaveTextContent(/didn't save it.*reloading.*loses it/);
    expect(spots().map((li) => /Empty spot/.test(li.textContent))).toEqual([false, false, true]);
    await userEvent.click(sheet.getByRole("button", { name: /^Try again/ }));
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave).toHaveBeenLastCalledWith(["p:b", "p:c"], "");
  });

  it("does not open on a field, which would bring up the keyboard", async () => {
    await present({ cards: [], stage: editor({ start: [] }) });
    await userEvent.click(stage().getByRole("button", { name: "Choose cards" }));
    expect(within(await stage().findByRole("dialog")).queryByRole("textbox")).toBeNull();
  });

  it("tells two editions of one person apart", async () => {
    const twins: StageCard[] = [
      { id: "p:a", name: "Alice", url: null },
      { id: "s:a", name: "Alice", url: null, collection: "pets" },
      { id: "p:b", name: "Bob", url: null },
    ];
    const { sheet } = await open({ stage: editor({ held: twins, start: ["p:a", "p:b"] }) });
    expect(sheet.getByRole("button", { name: "Take Alice, Roster off the stage" })).toBeEnabled();
    expect(sheet.getByRole("button", { name: "Put Alice, Pets on the stage" })).toBeEnabled();
    expect(sheet.getByRole("button", { name: "Take Bob off the stage" })).toBeEnabled();
  });

  /** Alice's card is pinned first, and her shelf has not answered. */
  const late = (why: "loading" | "failed") =>
    editor({ held: HELD.slice(1), unread: (id) => id === "p:a", late: why });

  it("saves a display nobody touched just as it was, with a card on it still unread", async () => {
    const { onSave, save } = await open({ stage: late("failed"), cards: THREE.slice(1) });
    await save();
    expect(onSave).toHaveBeenCalledWith(["p:a", "p:b", "p:c"], "");
  });

  it("will not take a card down that nobody can see yet, and will one that would not come", async () => {
    const { spots, rerender, sheet, onSave, save } = await open({ stage: late("loading") });
    expect(spots()[0]).toHaveTextContent("Loading…");
    expect(within(spots()[0]!).queryByRole("button")).toBeNull();
    const onRetry = vi.fn();
    rerender(<Screen stage={late("failed")} onSave={onSave} onRetry={onRetry} />);
    await userEvent.click(sheet.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
    await userEvent.click(within(spots()[0]!).getByRole("button", { name: /could not be read/ }));
    await save();
    expect(onSave).toHaveBeenCalledWith(["p:b", "p:c"], "");
  });

  it("lets go of a late card that turns out to have been traded away", async () => {
    const { rerender, onSave, save } = await open({ stage: late("loading") });
    rerender(<Screen stage={editor({ held: HELD.slice(1) })} onSave={onSave} />);
    await save();
    expect(onSave).toHaveBeenCalledWith(["p:b", "p:c"], "");
  });

  it("says the cards would not come, and not that the stage is empty, when none of the pinned ones did", async () => {
    const onRetry = vi.fn();
    await present({ cards: [], stage: late("failed"), missing: "failed", onRetry });
    expect(stage().getByRole("heading", { name: "Couldn't get your cards out" })).toBeVisible();
    expect(stage().queryByRole("button", { name: "Choose cards" })).toBeNull();
    await userEvent.click(stage().getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
