// The Showcase: which card it opens on, how to get to the others, and what it says when there is
// nothing to put on it. That Back puts it away is use-quiet-stage.test.tsx.
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ViewerCard } from "./card-viewer";
import { ShowcaseDisplay } from "./showcase-display";
import type { StageCard } from "./showcase-stage";
import { useDisplayEdit } from "@/hooks/use-display-change";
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
/** More than anybody looks through without a field to type in. */
const MANY: StageCard[] = [
  ...HELD,
  { id: "s:t", name: "Mr Test", url: null, collection: "pets", known: ["Dana", "Sunday Side"] },
  { id: "s:ada", name: "Ada", url: null, collection: "pets", known: [] },
  ...["Kit", "Moss", "Pip"].map((name) => ({ id: `s:${name}`, name, url: null, collection: null })),
];
/** Everything read, and all of it on the stage unless a test says otherwise. */
const editor = (over: Partial<StageEditor> = {}): StageEditor => ({
  owner: "m:me@e1",
  held: HELD,
  start: HELD.map((card) => card.id),
  unread: () => false,
  late: null,
  line: "",
  ...over,
});
const NONE = editor({ held: [], start: [] });

type Props = Omit<React.ComponentProps<typeof ShowcaseDisplay>, "edit"> & {
  /** Whether the phone keeps what it is given. */
  onSave: (ids: readonly string[], line?: string) => boolean;
};
/** With a display of the real kind under it: what is saved is what stands there. */
function Screen({ onSave = () => true, stage = editor(), ...props }: Partial<Props>) {
  const quiet = useQuietStage();
  const [now, setNow] = useState<Partial<StageEditor>>({});
  const edit = useDisplayEdit({
    held: stage.held,
    editor: { ...stage, ...now },
    save: (start, line = "") => {
      setNow({ start, line });
      return onSave(start, line);
    },
  });
  const up = now.start?.map(
    (id) => THREE.find((card) => `p:${card.id}` === id) ?? player(id, `print ${id}`),
  );
  return (
    <>
      <button type="button" onClick={quiet.present}>
        Open it
      </button>
      <ShowcaseDisplay
        quiet={quiet}
        cards={up ?? THREE}
        stage={{ ...stage, ...now }}
        missing={null}
        edit={edit}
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

  it("keeps the field behind a button for as long as there is no title", async () => {
    const { sheet, onSave, save } = await open({ stage: editor({ line: "" }) });
    const field = () => sheet.queryByRole("textbox", { name: "What are they together?" });
    expect(field()).toBeNull();
    await userEvent.click(sheet.getByRole("button", { name: "Add a title" }));
    expect(field()).toHaveFocus();
    await userEvent.type(field()!, "The l");
    await userEvent.clear(field()!);
    // Emptied, it is still being edited.
    expect(field()).toBeInTheDocument();
    await userEvent.type(field()!, "The lawyers");
    await save();
    expect(onSave).toHaveBeenCalledWith(["p:a", "p:b", "p:c"], "The lawyers");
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

  describe("with all three spots taken", () => {
    const full = (over: Partial<Props> = {}) =>
      open({ stage: editor({ held: MANY, line: "The lawyers" }), ...over });
    const find = (sheet: ReturnType<typeof within>) =>
      sheet.getByRole("searchbox", { name: "Find one of your cards" });
    const question = () => screen.findByRole("heading", { name: "Which card comes off?" });
    const words = (spots: () => HTMLElement[]) => spots().map((li) => li.textContent);
    const put = (name: string) => screen.getByRole("button", { name: `Put ${name} on the stage` });

    it("leaves every other card alive, and says each by name and by set", async () => {
      const { sheet } = await full();
      const rest = sheet.getAllByRole("button", { name: /^Put / });
      expect(rest).toHaveLength(5);
      for (const card of rest) expect(card).toBeEnabled();
      expect(put("Mr Test, Pets")).toHaveTextContent("Mr TestPets");
    });

    it("finds a card by who is on it, then asks whose spot it gets, and only Save changes the stage", async () => {
      const { sheet, spots, save, onSave } = await full();
      await userEvent.type(find(sheet), "sunday side");
      expect(sheet.getAllByRole("button", { name: /^Put / })).toHaveLength(1);
      await userEvent.click(put("Mr Test, Pets"));
      expect(await question()).toBeInTheDocument();
      expect(sheet.getByText("Mr Test from Pets takes its place.")).toBeInTheDocument();
      expect(sheet.getByText("The lawyers")).toBeInTheDocument();
      await userEvent.click(sheet.getByRole("button", { name: "Take Alice off" }));
      // The very spot, with the others and the featured one where they were.
      expect(words(spots)).toEqual(["MTMr TestPets", "FeaturedBBobRosterLeft", "CCalRosterLeft"]);
      expect(sheet.getByRole("status")).toHaveTextContent("Mr Test in, Alice out.");
      expect(sheet.getByRole("status")).toHaveFocus();
      expect(onSave).not.toHaveBeenCalled();
      await save();
      expect(onSave).toHaveBeenCalledWith(["s:t", "p:b", "p:c"], "The lawyers");
    });

    it("is back at the same card in the same answers when the question is called off", async () => {
      const { sheet, spots } = await full();
      const before = words(spots);
      await userEvent.type(find(sheet), "test");
      await userEvent.click(put("Mr Test, Pets"));
      await question();
      await userEvent.click(sheet.getByRole("button", { name: "Cancel" }));
      expect(words(spots)).toEqual(before);
      expect(find(sheet)).toHaveValue("test");
      expect(put("Mr Test, Pets")).toHaveFocus();
    });

    it("changes nothing on Cancel, and starts from what stands there the next time", async () => {
      const { sheet, onSave } = await full();
      await userEvent.click(sheet.getByRole("button", { name: "Take Alice off the stage" }));
      await userEvent.click(sheet.getByRole("button", { name: "Cancel" }));
      expect(onSave).not.toHaveBeenCalled();
      expect(stage().getByText("Card 2 of 3, Bob")).toBeInTheDocument();
    });

    it("says so when nothing goes by that, and when what does is up there already", async () => {
      const { sheet } = await full();
      await userEvent.type(find(sheet), "zzz");
      expect(sheet.getByRole("status")).toHaveTextContent("None of your cards goes by that.");
      await userEvent.clear(find(sheet));
      await userEvent.type(find(sheet), "cal");
      expect(sheet.getByRole("status")).toHaveTextContent("Already on the stage.");
    });

    /** Bob's spot goes to the card called Mr Test, and it is saved. */
    const swap = async (onSave?: Props["onSave"]) => {
      const { sheet } = await full(onSave ? { onSave } : {});
      await userEvent.click(put("Mr Test, Pets"));
      await question();
      await userEvent.click(sheet.getByRole("button", { name: "Take Bob off" }));
      await userEvent.click(sheet.getByRole("button", { name: /^Save display/ }));
      return sheet;
    };
    const said = () => within(stage().getByTestId("under")).getByRole("status", { hidden: true });
    const press = (name: string) =>
      userEvent.click(screen.getByRole("button", { name, hidden: true }));

    it("says by name what it saved, on the stage itself, and Undo puts all of it back", async () => {
      const onSave = vi.fn((..._: unknown[]) => true);
      await swap(onSave);
      expect(said()).toHaveTextContent("Mr Test in, Bob out");
      await press("Undo");
      expect(onSave).toHaveBeenLastCalledWith(["p:a", "p:b", "p:c"], "The lawyers");
      expect(said()).toHaveTextContent("Back as it was");
      expect(said()).toHaveFocus();
      expect(screen.queryByRole("button", { name: "Undo", hidden: true })).toBeNull();
    });

    it("goes back to the first display with Undo when it took two tries to save the second", async () => {
      const onSave = vi.fn((..._: unknown[]) => true).mockReturnValueOnce(false);
      const sheet = await swap(onSave);
      await userEvent.click(sheet.getByRole("button", { name: /^Try again/ }));
      expect(said()).toHaveTextContent("Mr Test in, Bob out");
      await press("Undo");
      expect(onSave).toHaveBeenLastCalledWith(["p:a", "p:b", "p:c"], "The lawyers");
    });

    it("says it when the phone would not save the Undo, and tries again when asked", async () => {
      const onSave = vi.fn((..._: unknown[]) => true);
      await swap(onSave);
      onSave.mockReturnValueOnce(false);
      await press("Undo");
      expect(said()).toHaveTextContent(/^Back as it was\. This phone didn't save it/);
      expect(screen.queryByRole("button", { name: "Undo", hidden: true })).toBeNull();
      await press("Try again");
      expect(onSave).toHaveBeenLastCalledWith(["p:a", "p:b", "p:c"], "The lawyers");
      expect(said()).toHaveTextContent(/^Back as it was$/);
    });

    it("stops offering it once they turn to the next card for somebody", async () => {
      await swap();
      fireEvent.keyDown(document, { key: "ArrowRight" });
      expect(screen.queryByRole("button", { name: "Undo", hidden: true })).toBeNull();
    });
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

  it("does not offer to swap a card out either while nobody can see which one it is", async () => {
    const one = { id: "s:t", name: "Mr Test", url: null, collection: "pets" };
    const stage = (why: "loading" | "failed") => ({ ...late(why), held: [...HELD.slice(1), one] });
    const { sheet, rerender } = await open({ stage: stage("loading") });
    await userEvent.click(sheet.getByRole("button", { name: /^Put Mr Test/ }));
    const up = () => within(screen.getByRole("list", { name: "In your Showcase now" }));
    expect(up().getByText("Loading…")).toBeInTheDocument();
    expect(up().getAllByRole("button")).toHaveLength(2);
    // Not coming at all is something else: then it can be let go of unseen.
    rerender(<Screen stage={stage("failed")} />);
    expect(up().getAllByRole("button")).toHaveLength(3);
  });

  it("goes away for the next person, and starts over once their display is known", async () => {
    const { sheet, rerender, onSave } = await open({});
    await userEvent.click(sheet.getByRole("button", { name: /^Take Bob off/ }));
    expect(sheet.getByRole("button", { name: /^Put Bob/ })).toBeInTheDocument();
    // Nobody knows yet what is on theirs, and there was a Save under an empty list here.
    rerender(<Screen stage={editor({ owner: "m:dana@e1", held: [], start: null })} onSave={onSave} />); // prettier-ignore
    const down = () => expect(stage().getByRole("dialog", { hidden: true })).toHaveAttribute("data-state", "closed"); // prettier-ignore
    down();
    expect(screen.queryByRole("button", { name: /^Save display/, hidden: true })).toBeNull();
    // It is not up again by itself either, once theirs is there.
    rerender(<Screen stage={editor({ owner: "m:dana@e1" })} onSave={onSave} />);
    down();
    await userEvent.click(stage().getByRole("button", { name: "Edit", hidden: true }));
    await userEvent.click(await screen.findByRole("button", { name: /^Save display/ }));
    expect(onSave).toHaveBeenCalledExactlyOnceWith(["p:a", "p:b", "p:c"], "");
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
