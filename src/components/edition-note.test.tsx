// A note from end to end: written on a card's own screen, looked at by the phone's owner, seen
// under the card when it is held up, and gone when it is erased. What is kept of it is
// edition-notes.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CardViewer, type ViewerCard } from "./card-viewer";
import { DeviceSettings } from "./device-settings";
import { QuietStage } from "./quiet-stage";
import { rarityStyle } from "@/lib/card-rarity";
import { PAD } from "@/lib/edition-notes";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { createQueryWrapper } from "@/test/query";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/lib/card-sfx", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/card-sfx")>()),
  playFlip: vi.fn(),
}));

const { wrapper } = createQueryWrapper();
const player = (id: string, name: string, over: object = {}): ViewerCard => ({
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
  ...over,
});
const dana = player("dana", "Dana");
const TWO = [dana, player("kj", "KJ")];

function view(over: Partial<React.ComponentProps<typeof CardViewer>> = {}) {
  const onStep = vi.fn();
  const onClose = vi.fn();
  const props = { cards: TWO, index: 0, onStep, onClose, ...over };
  return { onStep, onClose, ...render(<CardViewer {...props} />, { wrapper }) };
}
const line = () => screen.getByRole("button", { name: /^(Leave a|View) note$/, hidden: true });
const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
const sheet = async () => within(await within(screen.getByTestId("card-viewer")).findByRole("dialog")); // prettier-ignore
const stored = () => localStorage.getItem(STORAGE_KEYS.editionNotes);

async function write(text: string) {
  await userEvent.click(line());
  await userEvent.type((await sheet()).getByRole("textbox", { name: "The note" }), text);
  await press("Done");
}

beforeEach(() => {
  window.dispatchEvent(new StorageEvent("storage", { key: null }));
  // The sheet is a vaul drawer, which claims the pointer on press; jsdom has no capture.
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  SVGElement.prototype.setPointerCapture = vi.fn();
});
afterEach(() => {
  for (const name of ["hasPointerCapture", "setPointerCapture", "releasePointerCapture"] as const)
    delete (HTMLElement.prototype as Partial<HTMLElement>)[name];
  delete (SVGElement.prototype as Partial<SVGElement>).setPointerCapture;
});

describe("writing one", () => {
  it("is only kept once whoever owns the phone has said so", async () => {
    view();
    await write("Snores");
    expect((await sheet()).getByRole("heading", { name: "Keep this one?" })).toBeVisible();
    expect(stored()).toBeNull();
    await press("Keep it");
    expect(line()).toHaveTextContent("View note");
    expect(line()).toHaveFocus();
    expect(stored()).toContain("Snores");
  });

  it("can still be changed at that point, with the words where they were", async () => {
    view();
    await write("Snores");
    await press("Change it");
    expect(screen.getByRole("textbox")).toHaveValue("Snores");
  });

  it.each([
    ["Cancel", async () => userEvent.click(line())],
    ["Don't keep it", async () => write("Snores")],
  ])("leaves nothing behind after %s", async (way, before) => {
    const { unmount } = view();
    await before();
    await press(way);
    expect(stored()).toBeNull();
    unmount();
    view();
    await userEvent.click(line());
    expect((await sheet()).getByRole("textbox")).toHaveValue("");
  });

  it("says where it is kept before anybody has written it, and what loses it", async () => {
    view();
    await userEvent.click(line());
    const says = (await sheet()).getByText(/kept on this phone only/);
    expect(says).toHaveTextContent(/never goes into a share or a trade/);
    expect(says).toHaveTextContent(/not to one copy/);
    expect(says).toHaveTextContent(/Clearing this browser loses it/);
    expect(says).toHaveTextContent(/signing in with another name/);
    expect(screen.getByRole("button", { name: "Done" })).toBeDisabled();
  });

  it("holds the keys and the card while it is up", async () => {
    const { onStep, onClose } = view();
    await userEvent.click(line());
    await sheet();
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(onStep).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("is not offered for a card nobody here has seen", () => {
    view({ cards: [player("sam", "Sam", { locked: true, copies: 0 })] });
    expect(screen.queryByRole("button", { name: /note/i })).toBeNull();
  });
});

describe("drawing one", () => {
  const pad = () => screen.getByRole("img", { name: /^Drawing sheet/ });
  const at = (x: number, y: number, over = {}) => ({ pointerId: 1, clientX: x, clientY: y, ...over }); // prettier-ignore
  const draw = (...points: [number, number][]) => {
    const [first, ...rest] = points;
    fireEvent.pointerDown(pad(), at(...first!));
    for (const point of rest) fireEvent.pointerMove(pad(), at(...point));
    fireEvent.pointerUp(pad(), at(...points.at(-1)!));
  };
  beforeEach(async () => {
    vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, PAD.width / 2, PAD.height / 2),
    );
    view();
    await userEvent.click(line());
    await sheet();
    await press("Draw");
  });
  afterEach(() => vi.restoreAllMocks());

  it("keeps the lines where the finger went, and takes back the last with Undo", async () => {
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    draw([10, 10], [20, 10], [20.5, 10], [30, 40]);
    draw([100, 50]);
    expect(pad().querySelectorAll("path")).toHaveLength(2);
    await press("Undo");
    await press("Done");
    await press("Keep it");
    expect(line()).toHaveTextContent("View note");
    // Half a unit on is the same place, and no reason to keep a point.
    expect(JSON.parse(stored()!).notes.device["p:dana"]).toEqual({ ink: [[20, 20, 40, 20, 60, 80]] }); // prettier-ignore
  });

  it("takes a second finger for a palm", () => {
    fireEvent.pointerDown(pad(), at(10, 10));
    fireEvent.pointerDown(pad(), at(90, 90, { pointerId: 2 }));
    fireEvent.pointerMove(pad(), at(95, 40, { pointerId: 2 }));
    expect(pad().querySelectorAll("path")).toHaveLength(1);
    expect(pad().querySelector("path")).toHaveAttribute("d", "M20 20h.1");
  });

  it("does not drag the sheet off the screen with it", () => {
    expect(pad()).toHaveAttribute("data-vaul-no-drag");
  });
});

describe("once there is one", () => {
  const hold = () =>
    render(<QuietStage cards={TWO} index={0} onStep={vi.fn()} onClose={vi.fn()} />, { wrapper });
  const keepOne = async () => {
    const { unmount } = view();
    await write("Snores");
    await press("Keep it");
    unmount();
  };

  const at = (index: number) => (
    <QuietStage cards={TWO} index={index} onStep={vi.fn()} onClose={vi.fn()} />
  );
  const slip = () => screen.queryByRole("figure", { name: "Edition note" });
  const glass = () => screen.getByTestId("quiet-stage").outerHTML;

  it("stays out of sight and out of the page until its owner brings it out for that card", async () => {
    await keepOne();
    hold();
    expect(slip()).toBeNull();
    expect(glass()).not.toContain("Snores");
    await press("Show note");
    expect(slip()).toHaveTextContent("Snores");
    expect(slip()?.closest("[aria-live=polite]")).not.toBeNull();
    await press("Hide note");
    expect(glass()).not.toContain("Snores");
  });

  it("is away again on the next card, and still away on the way back and the next time", async () => {
    await keepOne();
    const { rerender, unmount } = hold();
    await press("Show note");
    rerender(at(1));
    expect(slip()).toBeNull();
    expect(screen.queryByRole("button", { name: /note/i })).toBeNull();
    rerender(at(0));
    expect(slip()).toBeNull();
    await press("Show note");
    unmount();
    hold();
    expect(glass()).not.toContain("Snores");
  });

  it("does as its owner last said when a tap clears the buttons and brings them back", async () => {
    await keepOne();
    hold();
    const card = () => screen.getByRole("button", { name: /(Hide|Show) controls$/ });
    fireEvent.click(card());
    expect(slip()).toBeNull();
    fireEvent.click(card());
    await press("Show note");
    fireEvent.click(card());
    expect(slip()).toHaveTextContent("Snores");
  });

  it("is erased only after being asked, and then it is off the phone", async () => {
    await keepOne();
    view();
    await userEvent.click(line());
    await press("Erase it");
    await press("Leave it");
    expect(stored()).toContain("Snores");
    await press("Erase it");
    await press("Yes, erase it");
    expect(stored()).toBeNull();
    expect(line()).toHaveTextContent("Leave a note");
  });

  it("can be found and erased from the settings, for a card that is no longer there", async () => {
    const settings = render(<DeviceSettings />, { wrapper });
    expect(screen.queryByText("Edition notes")).toBeNull();
    settings.unmount();
    await keepOne();
    render(<DeviceSettings />, { wrapper });
    expect(screen.getByText("1 on this phone.")).toBeInTheDocument();
    await press("Erase all edition notes on this phone");
    expect(stored()).toBeNull();
    expect(screen.queryByText("Edition notes")).toBeNull();
  });
});
