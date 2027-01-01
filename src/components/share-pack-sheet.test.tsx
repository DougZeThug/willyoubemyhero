// What leaves the phone, and what it takes to make it leave. The picture is drawn for real only
// in a browser; here it is a file, and the question is which prints were on it when it was made.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { standBy } from "@/lib/mascot/paparazzi";
import { FLASH_AT } from "@/lib/mascot/stages";
import type { InviteOutcome, ShareOutcome } from "@/lib/share-card";
import { SharePackSheet } from "./share-pack-sheet";

const card = vi.hoisted(() => ({
  supported: true,
  waitForPaint: vi.fn(() => Promise.resolve()),
  renderCardPng: vi.fn<(node: HTMLElement, name: string) => Promise<File>>(),
  shareFile: vi.fn<(file: File) => Promise<ShareOutcome>>(),
  saveFile: vi.fn<(file: File) => void>(),
  sendInvite: vi.fn<(url: string) => Promise<InviteOutcome>>(),
}));
vi.mock("@/lib/share-card", async (real) => ({
  ...(await real<typeof import("@/lib/share-card")>()),
  ...card,
  canShareFile: () => card.supported,
}));

const ISSUE = { day: "2027-01-01", title: "Happy New Year" };
const NAMES = ["Alice Ace", "Bob Blitz", "Pickles"];
const cards = NAMES.map((name) => ({
  id: name,
  name,
  rarityLabel: "Base",
  rarityColor: "#fff",
  secret: name === "Pickles",
}));
/** Which prints were on each picture that was drawn, in order. */
const drawn: string[][] = [];

beforeEach(() => {
  vi.clearAllMocks();
  drawn.length = 0;
  card.supported = true;
  card.shareFile.mockResolvedValue("shared");
  card.renderCardPng.mockImplementation((node, name) => {
    drawn.push(NAMES.filter((who) => node.textContent.includes(who)));
    return Promise.resolve(new File(["x"], name, { type: "image/png" }));
  });
  URL.createObjectURL = vi.fn(() => `blob:${drawn.length}`);
  URL.revokeObjectURL = vi.fn();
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

function open() {
  const onClose = vi.fn();
  render(<SharePackSheet open onClose={onClose} cards={cards} issue={ISSUE} progress={null} />);
  return onClose;
}
const press = (name: string) => screen.getByRole("button", { name });
const ready = () => waitFor(() => expect(press("Save image")).toBeEnabled());
const leaveOut = (name: string) => userEvent.click(screen.getByRole("switch", { name: `Show ${name}` })); // prettier-ignore

describe("the picture", () => {
  it("is on screen before anything can be done with it", async () => {
    open();
    expect(press("Share")).toBeDisabled();
    expect(press("Save image")).toBeDisabled();
    expect(await screen.findByRole("img", { name: /Alice Ace; Bob Blitz; Pickles/ })).toHaveAttribute("src", "blob:1"); // prettier-ignore
    expect(press("Share")).toBeEnabled();
    expect(card.renderCardPng).toHaveBeenCalledExactlyOnceWith(expect.anything(), "nobody-famous-pack.png"); // prettier-ignore
  });

  it("is drawn again without a print that is left out, and that is the one that goes", async () => {
    open();
    await ready();
    await leaveOut("Pickles");
    await waitFor(() => expect(drawn).toHaveLength(2));
    expect(drawn[1]).toEqual(["Alice Ace", "Bob Blitz"]);
    await ready();
    expect(screen.getByRole("img")).toHaveAccessibleName(expect.not.stringContaining("Pickles"));
    await userEvent.click(press("Share"));
    expect(card.shareFile).toHaveBeenCalledExactlyOnceWith(await card.renderCardPng.mock.results[1]!.value); // prettier-ignore
  });

  it("has the cards in one order: on the picture, on the switches and in the description", async () => {
    // A special, a player, a special. The picture used to put the player first.
    const names = ["Pickles", "Alice Ace", "Bob Blitz"];
    const mixed = names.map((name) => ({ ...cards.find((c) => c.name === name)!, secret: name !== "Alice Ace" })); // prettier-ignore
    render(<SharePackSheet open onClose={vi.fn()} cards={mixed} issue={ISSUE} progress={null} />);
    await ready();
    const described = () => screen.getByRole("img").getAttribute("alt")!.split(": ")[1]!.split("; "); // prettier-ignore
    const switches = () => screen.getAllByRole("switch").map((s) => s.getAttribute("aria-label")!.replace("Show ", "")); // prettier-ignore
    const source = document.querySelector<HTMLElement>('[inert][aria-hidden="true"]')!;
    const pictured = () => [...names].sort((a, b) => source.textContent.indexOf(a) - source.textContent.indexOf(b)).filter((n) => source.textContent.includes(n)); // prettier-ignore
    for (const order of [described(), switches(), pictured()]) expect(order).toEqual(names);
    await leaveOut("Alice Ace");
    await ready();
    for (const order of [described(), pictured()]) expect(order).toEqual(["Pickles", "Bob Blitz"]);
    expect(switches()).toEqual(names);
  });

  it("cannot go anywhere with nothing on it", async () => {
    open();
    await ready();
    for (const name of NAMES) await leaveOut(name);
    expect(screen.getByText("Keep at least one print in.")).toBeInTheDocument();
    expect(press("Share")).toBeDisabled();
    expect(press("Save image")).toBeDisabled();
  });

  it("is drawn again when the artwork or the roster count arrives after it", async () => {
    const props = { open: true, onClose: vi.fn(), cards, issue: ISSUE };
    const { rerender } = render(<SharePackSheet {...props} progress={null} />);
    await ready();
    const progress = { collected: 4, total: 18 };
    rerender(<SharePackSheet {...props} progress={progress} />);
    expect(press("Save image")).toBeDisabled();
    await ready();
    const withArt = cards.map((c) => ({ ...c, artUrl: "https://art.test/late" }));
    rerender(<SharePackSheet {...props} cards={withArt} progress={progress} />);
    expect(press("Save image")).toBeDisabled();
    await ready();
    expect(drawn).toHaveLength(3);
    // The same things in a new array are the same picture.
    rerender(<SharePackSheet {...props} cards={[...withArt]} progress={{ ...progress }} />);
    expect(press("Save image")).toBeEnabled();
    expect(drawn).toHaveLength(3);
  });

  it("can be tried again when it would not draw", async () => {
    card.renderCardPng.mockRejectedValueOnce(new Error("no canvas"));
    open();
    expect(await screen.findByText("Couldn't draw the picture.")).toBeInTheDocument();
    expect(press("Share")).toBeDisabled();
    await userEvent.click(press("Try again"));
    await ready();
  });

  it("is drawn from something no screen reader is read twice", () => {
    open();
    const source = document.querySelector('[inert][aria-hidden="true"]');
    expect(source).toHaveTextContent("Pickles");
  });
});

describe("the photographer", () => {
  it("comes once as the sheet opens, and not for every picture drawn on it", async () => {
    const appear = vi.fn(() => false);
    const off = standBy(appear);
    open();
    await ready();
    await leaveOut("Pickles");
    await waitFor(() => expect(drawn).toHaveLength(2));
    expect(appear).toHaveBeenCalledOnce();
    off();
  });

  it("has his flash before the phone's own sheet covers him, and is then waited for no more", async () => {
    const off = standBy(() => true);
    open();
    const opened = performance.now();
    let sent = 0;
    card.shareFile.mockImplementation(() => {
      sent = performance.now() - opened;
      return Promise.resolve("shared");
    });
    await ready();
    await userEvent.click(press("Share"));
    await screen.findByText("Shared.");
    expect(sent).toBeGreaterThan(FLASH_AT * 1000);
    const again = performance.now();
    await userEvent.click(press("Share"));
    expect(card.shareFile).toHaveBeenCalledTimes(2);
    expect(performance.now() - again).toBeLessThan(300);
    off();
  });
});

describe("what is changed while the photographer has his flash", () => {
  let off = () => {};
  beforeEach(() => (off = standBy(() => true)));
  afterEach(() => off());

  it("sends nothing when a print is left out or the sheet is shut", async () => {
    const sheet = (up: boolean) => (
      <SharePackSheet open={up} onClose={vi.fn()} cards={cards} issue={ISSUE} progress={null} />
    );
    const { rerender } = render(sheet(true));
    const flashed = () => act(() => new Promise((r) => setTimeout(r, FLASH_AT * 1000 + 250)));
    await ready();
    await userEvent.click(press("Share"));
    await leaveOut("Pickles");
    await flashed();
    expect(card.shareFile).not.toHaveBeenCalled();

    rerender(sheet(false));
    rerender(sheet(true));
    await ready();
    await userEvent.click(press("Share"));
    rerender(sheet(false));
    await flashed();
    expect(card.shareFile).not.toHaveBeenCalled();
  });
});

describe("two prints with the same name", () => {
  const same = (id: string, set?: string) => ({ ...cards[2]!, id, name: "Pickles", set });
  const switches = () => screen.getAllByRole("switch").map((el) => el.getAttribute("aria-label"));
  const show = (...both: ReturnType<typeof same>[]) =>
    render(
      <SharePackSheet
        open
        onClose={vi.fn()}
        cards={[cards[0]!, ...both]}
        issue={ISSUE}
        progress={null}
      />,
    );

  it("are told apart by the set each is from", () => {
    show(same("one", "Pets"), same("two", "Cornhole"));
    expect(switches()).toEqual(["Show Alice Ace", "Show Pickles, Pets", "Show Pickles, Cornhole"]);
  });

  it("and by their place where the set is the same as well", () => {
    show(same("one", "Pets"), same("two", "Pets"));
    expect(switches()).toEqual([
      "Show Alice Ace",
      "Show Pickles, Pets (1 of 2)",
      "Show Pickles, Pets (2 of 2)",
    ]);
  });
});

describe("the button that sends it", () => {
  it("says it was shared once it was", async () => {
    open();
    await ready();
    await userEvent.click(press("Share"));
    expect(await screen.findByText("Shared.")).toBeInTheDocument();
    expect(card.saveFile).not.toHaveBeenCalled();
  });

  it("asks the phone once, however often it is tapped", async () => {
    let answer!: (outcome: "cancelled") => void;
    card.shareFile.mockReturnValueOnce(new Promise((r) => (answer = r)));
    open();
    await ready();
    await userEvent.dblClick(press("Share"));
    expect(card.shareFile).toHaveBeenCalledTimes(1);
    await act(async () => answer("cancelled"));
    await userEvent.click(press("Share"));
    expect(card.shareFile).toHaveBeenCalledTimes(2);
  });

  it("does nothing at all when somebody changes their mind", async () => {
    card.shareFile.mockResolvedValue("cancelled");
    const onClose = open();
    await ready();
    await userEvent.click(press("Share"));
    expect(card.saveFile).not.toHaveBeenCalled();
    expect(screen.queryByText(/shared|saved|didn't/i)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(press("Share")).toBeEnabled();
  });

  it("points at saving when the sheet would not take it", async () => {
    card.shareFile.mockResolvedValue("failed");
    open();
    await ready();
    await userEvent.click(press("Share"));
    expect(await screen.findByText(/save it instead/i)).toBeInTheDocument();
    expect(card.saveFile).not.toHaveBeenCalled();
  });

  it("is not there in a browser with no share sheet, and saving is called saving", async () => {
    card.supported = false;
    open();
    await ready();
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    await userEvent.click(press("Save image"));
    expect(card.saveFile).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Saved on this device.")).toBeInTheDocument();
    expect(screen.queryByText(/shared/i)).toBeNull();
  });
});

describe("inviting a friend", () => {
  const link = `${window.location.origin}/players`;

  it.each<[InviteOutcome, string]>([
    ["invited", "Invitation sent. No picture went with it."],
    ["copied", "Link copied. Paste it to a friend."],
    ["byHand", `Copy this link:${link}`],
    ["cancelled", ""],
  ])("sends the link alone, and says what came of it: %s", async (outcome, said) => {
    card.sendInvite.mockResolvedValue(outcome);
    open();
    await ready();
    await userEvent.click(press("Invite a friend"));
    expect(card.sendInvite).toHaveBeenCalledExactlyOnceWith(link);
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(said));
    expect(card.shareFile).not.toHaveBeenCalled();
    expect(card.saveFile).not.toHaveBeenCalled();
  });

  // A phone's own sheet can stay up for as long as somebody looks for a friend in it.
  it.each([
    ["the sheet was shut", () => userEvent.keyboard("{Escape}"), ""],
    ["the picture was saved", () => userEvent.click(press("Save image")), "Saved on this device."],
  ])("keeps a late answer to itself once %s", async (_, next, said) => {
    let answer!: (outcome: InviteOutcome) => void;
    card.sendInvite.mockReturnValueOnce(new Promise((r) => (answer = r)));
    open();
    await ready();
    await userEvent.click(press("Invite a friend"));
    await next();
    await act(async () => answer("copied"));
    expect(screen.getByRole("status").textContent).toBe(said);
    // And it holds nothing up: the next press is asked for again.
    await userEvent.click(press("Invite a friend"));
    expect(card.sendInvite).toHaveBeenCalledTimes(2);
  });
});
