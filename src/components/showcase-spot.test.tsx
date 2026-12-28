// In and out of the Showcase from a card's own screen. A full one asks which card comes off, and
// whatever was done can be taken back right there: messages stay away while a card has the screen.
import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShowcaseSpot } from "./showcase-spot";
import { createQueryWrapper } from "@/test/query";

const { wrapper } = createQueryWrapper();
const NAMES: Record<string, string> = { a: "Alice", b: "Bob", c: "Carol", d: "Mr Test" };
const card = (id: string) => ({ id, name: NAMES[id]!, url: null, collection: null });

/** A Showcase of the real kind: it only stands up cards somebody still holds. */
function Page({
  start,
  line = "",
  saves = () => true,
  held = "abcd",
  owner = "m:me@e1",
  twin,
}: {
  start: string;
  line?: string;
  held?: string;
  owner?: string;
  /** Whether the phone keeps what it is given. */
  saves?: () => boolean;
  /** What else there is to know of the card on the screen. */
  twin?: { name: string; collection: string };
}) {
  const [ids, setIds] = useState<readonly string[]>([...start]);
  const [asking, setAsking] = useState(false);
  const shown = ids.filter((id) => held.includes(id));
  return (
    <>
      <button onClick={() => setIds(["b", "d"])}>another tab</button>
      <button onClick={() => setIds(["a", "d", "c"])}>another tab, this card</button>
      <p data-testid="up">{shown.join("")}</p>
      <ShowcaseSpot
        id="d"
        name="Mr Test"
        asking={asking}
        onAsking={setAsking}
        display={{
          owner,
          ready: true,
          line,
          cardOf: (id) => ({ ...card(id), ...(id === "d" ? twin : {}) }),
          spots: shown.map((id) => ({ id, card: id === "c" && line === "late" ? null : card(id) })),
          set: (next) => {
            setIds(next);
            return saves();
          },
        }}
      />
    </>
  );
}
const stand = (start: string, over: Omit<Parameters<typeof Page>[0], "start"> = {}) =>
  render(<Page start={start} {...over} />, { wrapper });
const button = (name: string | RegExp) => screen.getByRole("button", { name, hidden: true });
const press = (name: string | RegExp) => userEvent.click(button(name));
const now = () => screen.getByTestId("up").textContent;
const question = async () => within(await screen.findByRole("dialog", { name: "Which card comes off?" })); // prettier-ignore

beforeEach(() => {
  // The sheet is a vaul drawer, which claims the pointer on press; jsdom has no capture.
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
});
afterEach(() => {
  for (const name of ["hasPointerCapture", "setPointerCapture", "releasePointerCapture"] as const)
    delete (HTMLElement.prototype as Partial<HTMLElement>)[name];
});

describe("with a spot free", () => {
  it("goes up at the end and comes back off with Undo, the focus staying with the press", async () => {
    stand("ab");
    await press("Add to Showcase");
    expect(now()).toBe("abd");
    expect(screen.getByRole("status")).toHaveTextContent("In your Showcase");
    expect(button("Undo")).toHaveFocus();
    await press("Undo");
    expect(now()).toBe("ab");
    expect(button("Add to Showcase")).toHaveFocus();
  });

  it("is put back where it stood, and not at the end, after a Remove nobody meant", async () => {
    stand("adb");
    await press("Remove Mr Test from your Showcase");
    expect(now()).toBe("ab");
    expect(screen.getByRole("status")).toHaveTextContent("Out of your Showcase");
    await press("Undo");
    expect(now()).toBe("adb");
    expect(button("Remove Mr Test from your Showcase")).toHaveFocus();
  });
});

describe("on a phone that would not save it", () => {
  it("says so, tries again when asked, and Undo still goes back to what stood there", async () => {
    let room = false;
    stand("ab", { saves: () => room });
    await press("Add to Showcase");
    expect(now()).toBe("abd");
    expect(screen.getByRole("status")).toHaveTextContent(
      "In your Showcase. This phone didn't save it, and a reload loses it.",
    );
    await press("Try again");
    expect(screen.getByRole("status")).toHaveTextContent("didn't save it");
    room = true;
    await press("Try again");
    expect(screen.getByRole("status")).toHaveTextContent(/^In your Showcase$/);
    await press("Undo");
    expect(now()).toBe("ab");
  });
});

describe("an Undo the phone would not save", () => {
  it("says so as well, and can be tried again", async () => {
    let room = true;
    stand("ab", { saves: () => room });
    await press("Add to Showcase");
    room = false;
    await press("Undo");
    expect(now()).toBe("ab");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Out of your Showcase. This phone didn't save it, and a reload loses it.",
    );
    room = true;
    await press("Try again");
    // Undone and kept, there is only the way in again.
    expect(now()).toBe("ab");
    expect(screen.queryByRole("status")).toBeNull();
    expect(button("Add to Showcase")).toHaveFocus();
  });

  it("offers no second Undo, which would put back what they have just taken back", async () => {
    let room = true;
    stand("ab", { saves: () => room });
    await press("Add to Showcase");
    room = false;
    await press("Undo");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(button("Try again")).toHaveFocus();
  });
});

describe("with somebody else signed in from another tab", () => {
  it("does not offer them the Undo of the person before", async () => {
    const { rerender } = stand("ab");
    await press("Add to Showcase");
    expect(button("Undo")).toBeInTheDocument();
    // Theirs happens to have the very same cards on it.
    rerender(<Page start="ab" owner="m:dana@e1" />);
    expect(now()).toBe("abd");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(button("Remove Mr Test from your Showcase")).toBeInTheDocument();
  });
});

describe("with three up already", () => {
  it("takes nothing off when another tab has put the card up meanwhile", async () => {
    stand("abc");
    await press("Add to Showcase");
    await question();
    fireEvent.click(screen.getByText("another tab, this card"));
    await press("Take Alice off");
    expect(now()).toBe("adc");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("asks first, with the three and their title, and changes nothing until it is told", async () => {
    stand("abc", { line: "The lawyers" });
    await press("Add to Showcase");
    const sheet = await question();
    expect(now()).toBe("abc");
    expect(sheet.getByText("The lawyers")).toBeInTheDocument();
    expect(sheet.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "AAlice",
      "FeaturedBBob",
      "CCarol",
    ]);
    await press("Cancel");
    expect(now()).toBe("abc");
    expect(screen.queryByRole("status")).toBeNull();
    expect(button("Add to Showcase")).toHaveFocus();
  });

  it("takes the very spot of the one that is picked, says so, and Undo gives it back", async () => {
    stand("abc");
    await press("Add to Showcase");
    await question();
    await press("Take Bob off");
    expect(now()).toBe("adc");
    expect(screen.getByText("In your Showcase. Bob came off")).toBeInTheDocument();
    expect(button("Undo")).toHaveFocus();
    await press("Undo");
    expect(now()).toBe("abc");
  });

  it("calls the new card by its set as well when somebody of that name is up there", async () => {
    stand("abc", { twin: { name: "Alice", collection: "pets" } });
    await press("Add to Showcase");
    const sheet = await question();
    expect(sheet.getByText("Alice, Pets takes its place.")).toBeInTheDocument();
  });

  it("still offers one that could not be read, by its place", async () => {
    stand("abc", { line: "late" });
    await press("Add to Showcase");
    await question();
    await press("Take card 3 off. It could not be read just now.");
    expect(now()).toBe("abd");
  });
});

describe("when the display changes behind it", () => {
  it("offers no Undo that would take that back too", async () => {
    stand("ab");
    await press("Add to Showcase");
    await press("another tab");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(button("Remove Mr Test from your Showcase")).toBeInTheDocument();
  });

  it("does not take the focus later, when a card comes back on its own", async () => {
    const { rerender } = stand("ab", { held: "ab" });
    // Pressed for a card that has just been sold: nothing goes up.
    await press("Add to Showcase");
    expect(button("Add to Showcase")).toBeInTheDocument();
    screen.getByText("another tab").focus();
    rerender(<Page start="ab" />);
    expect(now()).toBe("abd");
    expect(screen.getByText("another tab")).toHaveFocus();
  });

  it("changes nothing while nobody knows what is up there", () => {
    const set = vi.fn();
    const props = { id: "d", name: "Mr Test", asking: false, onAsking: vi.fn() };
    const display = {
      owner: "m:me@e1",
      ready: false,
      line: "",
      spots: [],
      cardOf: () => undefined,
      set,
    };
    render(<ShowcaseSpot {...props} display={display} />, { wrapper });
    expect(button("Add to Showcase")).toBeDisabled();
    fireEvent.click(button("Add to Showcase"));
    expect(set).not.toHaveBeenCalled();
  });
});
