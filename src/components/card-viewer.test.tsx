import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CardViewer, type ViewerCard } from "./card-viewer";
import { rarityStyle } from "@/lib/card-rarity";
import { secretFoil } from "@/lib/secret-cards";

// A secret opened from the vault has no URL, so the viewer must never navigate; only `Link` is
// real.
const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  // `to` is not an anchor attribute, so it is turned into the href the link
  // role actually needs.
  Link: ({ children, to, ...rest }: React.ComponentProps<"a"> & { to?: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
  useRouter: () => ({ history: { back: vi.fn() } }),
  useCanGoBack: () => true,
}));

// jsdom has no Web Audio, and the flip sound rides on every tap.
vi.mock("@/lib/card-sfx", () => ({ playFlip: vi.fn() }));
import { playFlip } from "@/lib/card-sfx";

// What the phone would answer. The preference and the hook above it stay real.
vi.mock("@/lib/gyro", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gyro")>()),
  requestGyroAccess: vi.fn(() => Promise.resolve("granted")),
  hasLiveGyro: vi.fn(() => Promise.resolve(true)),
}));
import { isTiltWanted, requestGyroAccess, setTiltWanted } from "@/lib/gyro";
import { find } from "@/test/dom";
import { createQueryWrapper } from "@/test/query";

// A provider for the set list the tiles read (shared, unasserted); Query components cannot render
// bare.
const { wrapper } = createQueryWrapper();

function roster(over: Partial<Extract<ViewerCard, { kind: "roster" }>> = {}) {
  return {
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
    ...over,
  } satisfies ViewerCard;
}

function secret(over: Partial<Extract<ViewerCard, { kind: "secret" }>> = {}) {
  return {
    kind: "secret",
    id: "secret-gary",
    name: "Gary The Grill",
    rarity: secretFoil("rosette", "none", "mythic"),
    tier: "mythic",
    collection: "pets",
    flavour: "Lit at 11am. Still going at 11pm.",
    firstPulledOn: "2026-07-28",
    ownerCount: 3,
    frontUrl: null,
    backUrl: null,
    back: <div>back of Gary</div>,
    copies: 1,
    ...over,
  } satisfies ViewerCard;
}

const THREE: ViewerCard[] = [
  roster({ id: "ep-alice", name: "Alice Ace" }),
  roster({ id: "ep-bob", name: "Bob Blitz" }),
  roster({ id: "ep-cara", name: "Cara Crush" }),
];

function renderViewer(over: Partial<React.ComponentProps<typeof CardViewer>> = {}) {
  const props = {
    cards: THREE,
    index: 0,
    onStep: vi.fn(),
    onClose: vi.fn(),
    ...over,
  } satisfies React.ComponentProps<typeof CardViewer>;
  return { props, ...render(<CardViewer {...props} />, { wrapper }) };
}

/** A throw in `useCardZoom`'s units: past 48px, beating the other axis by the bias, inside the
 * time. */
function throwCard(dx: number, dy: number) {
  const frame = screen.getByTestId("card-viewer-card").parentElement!.parentElement!;
  fireEvent.pointerDown(frame, { pointerId: 1, clientX: 200, clientY: 200 });
  fireEvent.pointerMove(frame, { pointerId: 1, clientX: 200 + dx, clientY: 200 + dy });
  fireEvent.pointerUp(frame, { pointerId: 1, clientX: 200 + dx, clientY: 200 + dy });
}

beforeEach(() => {
  vi.clearAllMocks();
  // The dropdown is Radix, which claims the pointer on press; jsdom has none of
  // the pointer-capture API at all. Same stubs vault-sort-sheet.test.tsx installs.
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

describe("CardViewer, opening and closing", () => {
  it("announces itself as a modal dialog named after the card", () => {
    renderViewer();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAccessibleName("Alice Ace");
  });

  it("takes focus on arrival and keeps Tab inside", () => {
    renderViewer();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveFocus();
    // The trap listens on document in the capture phase, so the event goes there.
    fireEvent.keyDown(document, { key: "Tab" });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it("hands focus back to whatever opened it", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    const { unmount } = renderViewer();
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it("closes on Escape, on the way back, and on a pull down", async () => {
    const { props, unmount } = renderViewer();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Vault" }));
    expect(props.onClose).toHaveBeenCalledTimes(2);

    throwCard(0, 90);
    expect(props.onClose).toHaveBeenCalledTimes(3);
    unmount();
  });

  it("names the screen that closing goes back to", () => {
    renderViewer({ backLabel: "Pack" });
    expect(screen.getByRole("button", { name: "Pack" })).toBeInTheDocument();
  });

  it("locks the page behind it and gives the scroll back on the way out", () => {
    const { unmount } = renderViewer();
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("");
  });

  it("goes to the details page on a flick up or a tap, and only when there is one", async () => {
    const onDetails = vi.fn();
    const { unmount } = renderViewer({ onDetails });
    throwCard(0, -90);
    expect(onDetails).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: /details/i }));
    expect(onDetails).toHaveBeenCalledTimes(2);
    unmount();

    // A secret has no second step, so the same gesture does nothing at all.
    renderViewer({ cards: [secret()], index: 0 });
    expect(screen.queryByRole("button", { name: /details/i })).not.toBeInTheDocument();
  });
});

describe("CardViewer, stepping through the list", () => {
  it("wraps forwards off the end", () => {
    const { props } = renderViewer({ index: 2 });
    throwCard(-90, 0);
    expect(props.onStep).toHaveBeenCalledWith(0);
  });

  it("wraps backwards off the start", () => {
    const { props } = renderViewer({ index: 0 });
    throwCard(90, 0);
    expect(props.onStep).toHaveBeenCalledWith(2);
  });

  it("steps with the arrow keys too", () => {
    const { props } = renderViewer({ index: 1 });
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(props.onStep).toHaveBeenCalledWith(2);
    fireEvent.keyDown(document, { key: "ArrowLeft" });
    expect(props.onStep).toHaveBeenCalledWith(0);
  });

  it("has an arrow each way that names the card it goes to", async () => {
    // For a mouse and for a switch: neither of them can throw a card.
    const { props, unmount } = renderViewer({ index: 0 });
    await userEvent.click(screen.getByRole("button", { name: "Next: Bob Blitz" }));
    expect(props.onStep).toHaveBeenLastCalledWith(1);
    await userEvent.click(screen.getByRole("button", { name: "Previous: Cara Crush" }));
    expect(props.onStep).toHaveBeenLastCalledWith(2);
    unmount();

    renderViewer({ cards: [roster()], index: 0 });
    expect(screen.queryByRole("button", { name: /^(next|previous):/i })).toBeNull();
  });

  it("says where you are in the list, and nothing when there is only one card", () => {
    const { unmount } = renderViewer({ index: 1 });
    expect(screen.getByText("2 / 3")).toBeInTheDocument();
    unmount();

    renderViewer({ cards: [roster()], index: 0 });
    expect(screen.queryByText(/\d+ \/ \d+/)).not.toBeInTheDocument();
  });

  it("does not step a list of one", () => {
    const { props } = renderViewer({ cards: [roster()], index: 0 });
    throwCard(-90, 0);
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(props.onStep).not.toHaveBeenCalled();
  });
});

describe("CardViewer, turning the card over", () => {
  it("flips on the Flip control and says which face is showing", async () => {
    renderViewer();
    const flip = screen.getByRole("button", { name: "Flip" });
    expect(flip).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(flip);
    expect(screen.getByRole("button", { name: "Front" })).toHaveAttribute("aria-pressed", "true");
    expect(playFlip).toHaveBeenCalled();
  });

  it("lands the next card face up, however the last one was left", async () => {
    const { rerender } = renderViewer({ index: 0 });
    await userEvent.click(screen.getByRole("button", { name: "Flip" }));
    expect(screen.getByRole("button", { name: "Front" })).toBeInTheDocument();

    rerender(<CardViewer cards={THREE} index={1} onStep={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Flip" })).toBeInTheDocument();
  });

  it("lands the same card at its other level face up too, and out of the close-up", async () => {
    const levels = [secret(), secret({ tier: "common" })];
    const { rerender } = renderViewer({ cards: levels, index: 0 });
    await userEvent.click(screen.getByRole("button", { name: "Flip" }));
    await userEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeInTheDocument();

    rerender(<CardViewer cards={levels} index={1} onStep={vi.fn()} onClose={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Zoom out" })).toBeNull();
    expect(screen.getByRole("button", { name: "Flip" })).toBeInTheDocument();
  });

  it("does not flip on the tap a throw interrupted", async () => {
    vi.useFakeTimers();
    const onDetails = vi.fn();
    const { props } = renderViewer({ onDetails });
    // A throw inside the double-tap window must cancel the pending flip.
    try {
      throwCard(0, 0);
      throwCard(0, -90);
      expect(onDetails).toHaveBeenCalledTimes(1);
      await act(() => vi.advanceTimersByTimeAsync(400));
      expect(screen.getByRole("button", { name: "Flip" })).toBeInTheDocument();
      expect(props.onStep).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  describe("on a tap that is still waiting for its second half", () => {
    /** The viewer as its caller holds it: a step really is another card. */
    function Stepping({ cards = THREE }: { cards?: ViewerCard[] }) {
      const [index, setIndex] = useState(0);
      return <CardViewer cards={cards} index={index} onStep={setIndex} onClose={vi.fn()} />;
    }
    const tap = () => throwCard(0, 0);
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const faceUp = () => screen.queryByRole("button", { name: "Flip" }) !== null;
    const levels = [secret(), secret({ tier: "common" })];
    const places = [secret({ place: "pack:1" }), secret({ place: "pack:2" })];
    const key = (name: string) => () => fireEvent.keyDown(document, { key: name });
    const arrow = (name: RegExp) => () => fireEvent.click(screen.getByRole("button", { name }));

    beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
    afterEach(() => {
      // jsdom keeps one timer for all its frames. One it is still waiting for when the clock
      // goes back never comes, and no later test in the file would draw another.
      cleanup();
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    });

    it.each([
      ["the right arrow key", key("ArrowRight"), THREE],
      ["the left arrow key", key("ArrowLeft"), THREE],
      ["Next", arrow(/^Next: /), THREE],
      ["Previous", arrow(/^Previous: /), THREE],
      ["a swipe", () => throwCard(-90, 0), THREE],
      ["a step to its other level", key("ArrowRight"), levels],
      ["a step to its twin in the pack", key("ArrowRight"), places],
    ])("turns no other card over after %s", async (_, step, cards) => {
      render(<Stepping cards={cards} />, { wrapper });
      tap();
      await wait(140);
      step();
      await wait(1_000);
      expect(faceUp()).toBe(true);
      expect(playFlip).not.toHaveBeenCalled();
      // A tap on the one that is up now is that one's, and turns it once.
      tap();
      await wait(1_000);
      expect(faceUp()).toBe(false);
      expect(playFlip).toHaveBeenCalledTimes(1);
    });

    it("counts no half of a double tap on the last card for the next one", async () => {
      render(<Stepping />, { wrapper });
      tap();
      key("ArrowRight")();
      await wait(100);
      tap();
      await wait(1_000);
      expect(screen.queryByRole("button", { name: "Zoom out" })).toBeNull();
      expect(faceUp()).toBe(false);
      // Two on the same card are still a closer look, and turn nothing.
      tap();
      await wait(100);
      tap();
      await wait(1_000);
      expect(screen.getByRole("button", { name: "Zoom out" })).toBeInTheDocument();
      expect(playFlip).toHaveBeenCalledTimes(1);
    });

    it("lets it turn its own card when that one is only read again", async () => {
      const { props, rerender } = renderViewer();
      tap();
      rerender(<CardViewer {...props} cards={THREE.map((card) => ({ ...card, copies: 2 }))} />);
      await wait(1_000);
      expect(faceUp()).toBe(false);
    });
  });

  it("cannot flip a card nobody has packed", () => {
    renderViewer({ cards: [roster({ locked: true, copies: 0 })], index: 0 });
    expect(screen.getByRole("button", { name: "Flip" })).toBeDisabled();
  });
});

const printDetails = () => screen.getByText("Print details").closest("details")!;

describe("CardViewer, a secret", () => {
  it("never navigates — a secret card has no address", () => {
    const { props } = renderViewer({ cards: [secret(), secret({ id: "s2", name: "The Gazebo" })] });
    throwCard(-90, 0);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(props.onStep).toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(window.location.search).toBe("");
  });

  it("leads with the name, and then says the set and the level and nothing else", () => {
    renderViewer({ cards: [secret({ copies: 2, collection: "pets" })], index: 0 });
    const facts = screen.getByRole("heading", { name: "Gary The Grill" }).nextElementSibling!;
    expect([...facts.querySelectorAll(".nf-facts > *")].map((el) => el.textContent)).toEqual([
      expect.stringMatching(/pets/i),
      "Mythic",
    ]);
    // The count and the chance are with the print's details, where there is room to explain them.
    expect(facts).not.toHaveTextContent(/×|%/);
  });

  it("keeps the count, the chance, the day and the people in Print details, shut until asked", async () => {
    renderViewer({ cards: [secret({ copies: 2 })], index: 0 });
    const details = printDetails();
    expect(details).not.toHaveAttribute("open");
    await userEvent.click(screen.getByText("Print details"));
    expect(details).toHaveAttribute("open");
    expect(details).toHaveTextContent("2 copies");
    // Whose chance it is, and that it is neither a promised level's nor this card's.
    expect(details).toHaveTextContent(
      "Base chance of this level on a standard secret roll: 0.5%. A reward with a guaranteed level has better odds. This is not the chance of drawing this card.",
    );
    // Two copies, and the day is the older one's. Neither of them need be this person's pull.
    expect(details).toHaveTextContent("Oldest copy pulled28 Jul");
    expect(details).toHaveTextContent("Held by 3 collectors");
    // The load-bearing negative: no denominator anywhere, ever.
    expect(document.body.textContent).not.toMatch(/of \d+ secrets/i);
    expect(document.body.textContent).not.toMatch(/\d+ \/ \d+ secrets/i);
  });

  it("has one line of the card by its name: its own, or else a short quote off it", () => {
    const quoted = (quote: string) => ({ flavour: null, cardText: `Loose Change\n“${quote}”` });
    const cards = [
      secret(quoted("Not my dog.")),
      secret({ ...quoted("Not my dog."), id: "s2", flavour: "Lit at 11am." }),
      secret({ ...quoted("On and on it goes. ".repeat(8)), id: "s3" }),
      secret({ id: "s4", flavour: null }),
    ];
    const { rerender, props } = renderViewer({ cards, index: 0 });
    const line = () => document.querySelector(".nf-story")?.textContent;
    expect(line()).toBe("“Not my dog.”");
    rerender(<CardViewer {...props} index={1} />);
    expect(line()).toBe("“Lit at 11am.”");
    // A speech is for the drawer below.
    rerender(<CardViewer {...props} index={2} />);
    expect(line()).toBeUndefined();
    rerender(<CardViewer {...props} index={3} />);
    expect(line()).toBeUndefined();
  });

  it("says who is on a card under its name, and what it says when somebody asks", async () => {
    const cards = [
      secret({ people: ["Dana", "KJ", "Sam"], cardText: "We throw shade.\nIntermediate" }),
      secret({ id: "s2", name: "The Gazebo" }),
      secret({ id: "s3", name: "The Hammock", cardText: " \n " }),
    ];
    const { rerender, props } = renderViewer({ cards, index: 0 });
    const facts = screen.getByRole("heading", { name: "Gary The Grill" }).nextElementSibling!;
    expect(facts.firstElementChild).toHaveTextContent("Dana, KJ & Sam");
    const words = screen.getByText("What the card says").closest("details")!;
    expect(words).not.toHaveAttribute("open");
    await userEvent.click(screen.getByText("What the card says"));
    expect(words).toHaveAttribute("open");
    expect(words).toHaveTextContent("We throw shade. Intermediate");

    // A card nobody has written anything down for has no empty line and no empty drawer.
    for (const index of [1, 2]) {
      rerender(<CardViewer {...props} index={index} />);
      expect(screen.queryByText("What the card says")).toBeNull();
      expect(screen.queryByText(/Dana/)).toBeNull();
    }
  });

  it("counts one holder without calling anybody the only one", () => {
    renderViewer({ cards: [secret({ ownerCount: 1 })], index: 0 });
    expect(printDetails()).toHaveTextContent("1 current holder");
    expect(printDetails()).not.toHaveTextContent(/only/i);
  });

  it("claims nothing about who else has it while nobody has counted", () => {
    renderViewer({ cards: [secret({ ownerCount: null })], index: 0 });
    expect(printDetails()).toHaveTextContent("Pulled28 Jul");
    expect(printDetails()).not.toHaveTextContent(/holder|held|league/i);
  });
});

describe("CardViewer, a locked card", () => {
  it("shows what the page has to say about it rather than the tier it would be", () => {
    renderViewer({
      cards: [roster({ locked: true, copies: 0, rarity: rarityStyle("dnf") })],
      index: 0,
      missing: <p>What to do about it</p>,
    });
    expect(screen.getByText("What to do about it")).toBeInTheDocument();
    // The tier is the one thing a face-down slot must not give away.
    expect(document.body.textContent).not.toMatch(/DNF/i);
    expect(screen.queryByText("Print details")).not.toBeInTheDocument();
  });

  it("says none of that over a card you do hold", () => {
    renderViewer({ missing: <p>What to do about it</p> });
    expect(screen.queryByText("What to do about it")).toBeNull();
  });
});

describe("CardViewer, a card with an introduction", () => {
  const introduction = () => ({ ref: { current: null }, play: vi.fn() });
  const lit = () => screen.getByTestId("card-viewer-card").querySelector(".holo-scene");

  it("has a control for it, and none on a card that is not given one", async () => {
    const given = introduction();
    const { rerender, props } = renderViewer({ cards: [secret()], introduction: given });
    await userEvent.click(screen.getByRole("button", { name: "Introduction" }));
    expect(given.play).toHaveBeenCalledTimes(1);
    expect(given.ref.current).toBe(screen.getByRole("button", { name: "Introduction" }));

    rerender(<CardViewer {...props} introduction={undefined} />);
    expect(screen.queryByRole("button", { name: "Introduction" })).toBeNull();
    // And what is left is what every other card has.
    expect(screen.getByRole("button", { name: "Flip" })).toBeInTheDocument();
  });

  it("stands still under whatever lies over it", () => {
    const { rerender, props } = renderViewer({ cards: [secret(), secret({ id: "two" })] });
    const content = screen.getByTestId("card-viewer-card").closest(".nf-viewer")!;
    expect(content).not.toHaveAttribute("inert");
    const loose = lit()?.outerHTML;

    rerender(<CardViewer {...props} over={<p>the film</p>} />);
    expect(content).toHaveAttribute("inert");
    expect(content).not.toContainElement(screen.getByText("the film"));
    // Not interactive: its light gives the film its WebGL context.
    expect(lit()?.outerHTML).not.toBe(loose);
    for (const key of ["ArrowRight", "ArrowLeft", "Escape"]) fireEvent.keyDown(document, { key });
    expect(props.onStep).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();

    rerender(<CardViewer {...props} />);
    expect(content).not.toHaveAttribute("inert");
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(props.onStep).toHaveBeenCalledExactlyOnceWith(1);
  });
});

describe("CardViewer, the More menu", () => {
  async function openMenu() {
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    return within(await screen.findByRole("menu"));
  }

  it("offers Share and Compare on a roster card you hold", async () => {
    renderViewer({ onShare: vi.fn(), onCompare: vi.fn() });
    const menu = await openMenu();
    expect(menu.getByRole("menuitem", { name: /share/i })).toBeInTheDocument();
    expect(menu.getByRole("menuitem", { name: /compare/i })).toBeInTheDocument();
  });

  it("offers neither on a secret — no export, and nothing to line it up against", async () => {
    renderViewer({ cards: [secret()], index: 0, onShare: undefined, onCompare: undefined });
    const menu = await openMenu();
    expect(menu.queryByRole("menuitem", { name: /share/i })).not.toBeInTheDocument();
    expect(menu.queryByRole("menuitem", { name: /compare/i })).not.toBeInTheDocument();
  });

  it("is not there at all for a card nobody has packed", () => {
    // Every entry is gated on the card being one you hold, so there is nothing behind the
    // trigger, and a button that opens on nothing is worse than none.
    renderViewer({
      cards: [roster({ locked: true, copies: 0 })],
      index: 0,
      onShare: vi.fn(),
      onCompare: vi.fn(),
    });
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
  });

  it("will not start a second export over the first", async () => {
    renderViewer({ onShare: vi.fn(), sharing: true });
    const menu = await openMenu();
    expect(menu.getByRole("menuitem", { name: /rendering/i })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("leaves Escape to the menu while the menu is open", async () => {
    const { props } = renderViewer();
    await openMenu();
    fireEvent.keyDown(document, { key: "Escape" });
    // Escape over an open menu shuts the menu, not the card.
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("turns Tilt on from a tap, leans the card with the phone, and says it is on", async () => {
    vi.mocked(requestGyroAccess).mockResolvedValue("granted");
    const { container } = renderViewer();
    expect(requestGyroAccess).not.toHaveBeenCalled();
    const tilt = { name: "Tilt" };
    const off = (await openMenu()).getByRole("menuitemcheckbox", tilt);
    expect(off).toHaveAttribute("aria-checked", "false");
    await userEvent.click(off);
    expect(requestGyroAccess).toHaveBeenCalledTimes(1);
    expect(isTiltWanted()).toBe(true);

    const on = (await openMenu()).getByRole("menuitemcheckbox", tilt);
    expect(on).toHaveAttribute("aria-checked", "true");
    const layer = find(container, ".holo-scene > div");
    const read = (gamma: number) =>
      window.dispatchEvent(Object.assign(new Event("deviceorientation"), { beta: 0, gamma }));
    read(0);
    read(15);
    await waitFor(() => expect(layer.style.transform).toContain("rotateY(22deg)"));
    act(() => setTiltWanted(false));
  });
});

describe("CardViewer, what you can do with the card", () => {
  const locked = () => [roster({ locked: true, copies: 0 })];

  it("trades a card only when there is a spare of it", async () => {
    const onOffer = vi.fn();
    const { unmount } = renderViewer({ onOffer });
    expect(screen.queryByRole("button", { name: /trade a spare/i })).toBeNull();
    unmount();

    renderViewer({ cards: [roster({ copies: 2 })], index: 0, onOffer });
    await userEvent.click(screen.getByRole("button", { name: "Trade a spare Alice Ace" }));
    expect(onOffer).toHaveBeenCalledOnce();
  });

  it.each([
    ["gone", "No longer in your Vault", false],
    ["checking", "Checking…", false],
    ["unread", "Can’t check right now", false],
    ["offer", "In a pending offer", true],
    ["market", "Up for sale", true],
    ["held", null, true],
  ] as const)("offers what can be done with a copy that is %s, and no more", (now, says, more) => {
    // Out of a pack, with another copy of the same print in the vault.
    const card = secret({ tier: "common", copies: 2, now, pulledOn: "2026-12-28" });
    renderViewer({ cards: [card], display: display(), onOffer: vi.fn() });
    if (says) expect(screen.getByText(says)).toBeInTheDocument();
    for (const name of [/favorites/, /Showcase/, /^Trade/, /note/i])
      expect(screen.queryAllByRole("button", { name })).toHaveLength(more ? 1 : 0);
    // What it was, and the day it was pulled, stand whatever has become of it.
    expect(screen.getAllByText("Common")).not.toHaveLength(0);
    expect(screen.getByText("28 Dec")).toBeInTheDocument();
    expect(screen.queryByText("Oldest copy pulled")).toBeNull();
    expect(screen.queryAllByText("2 copies")).toHaveLength(now === "gone" ? 0 : 1);
  });

  it("gives up the sheet of a copy that goes while it is up, and can be left again", async () => {
    const { rerender, props } = renderViewer({ cards: [secret({ now: "held" })], display: display("a", "b", "c") }); // prettier-ignore
    await userEvent.click(screen.getByRole("button", { name: "Add to Showcase" }));
    await screen.findByRole("dialog", { name: "Which card comes off?" });
    rerender(<CardViewer {...props} cards={[secret({ now: "gone" })]} />);
    expect(screen.getByText("No longer in your Vault").closest("[inert]")).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  /** The Showcase with these on it. */
  const display = (...ids: string[]) => ({
    owner: "m:me@e1",
    ready: true,
    line: "",
    spots: ids.map((id) => ({ id, card: { id, name: id, url: null, collection: null } })),
    cardOf: () => undefined,
    set: vi.fn(),
  });

  it("puts a card in the Showcase, says when it stands there, and takes it out on purpose", async () => {
    const empty = display();
    const { rerender, props } = renderViewer({ cards: [secret()], display: empty });
    await userEvent.click(screen.getByRole("button", { name: "Add to Showcase" }));
    expect(empty.set).toHaveBeenCalledWith(["s:secret-gary"], "cardPick");

    // Next time.
    const up = display("s:secret-gary");
    rerender(<CardViewer {...props} cards={[secret({ id: "s2" })]} display={up} />);
    rerender(<CardViewer {...props} display={up} />);
    // A state in words, and not a second gold button that undoes it when it is pressed.
    expect(screen.queryByRole("button", { name: /add to showcase/i })).toBeNull();
    expect(screen.getByText("In your Showcase").closest("button")).toBeNull();
    const out = screen.getByRole("button", { name: "Remove Gary The Grill from your Showcase" });
    expect(out).not.toHaveClass("nf-btn");
    await userEvent.click(out);
    expect(up.set).toHaveBeenCalledWith([], "cardPut");
  });

  it("stands still, keys and all, while it asks which card comes off a full one", async () => {
    const { props } = renderViewer({ cards: [secret(), secret({ id: "s2" })], display: display("a", "b", "c") }); // prettier-ignore
    await userEvent.click(screen.getByRole("button", { name: "Add to Showcase" }));
    const sheet = await screen.findByRole("dialog", { name: "Which card comes off?" });
    // Inside the viewer, which has the focus and is over everything outside it.
    expect(screen.getByTestId("card-viewer")).toContainElement(sheet);
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(props.onStep).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("leaves the focus alone when the next card is in the Showcase and this one was not", () => {
    const cards = [secret(), secret({ id: "s2", name: "The Gazebo" })];
    const { rerender, props } = renderViewer({ cards, display: display("s:s2") });
    rerender(<CardViewer {...props} index={1} />);
    expect(
      screen.getByRole("button", { name: "Remove The Gazebo from your Showcase" }),
    ).not.toHaveFocus();
  });

  it("neither pins nor displays a card nobody has packed", () => {
    renderViewer({ cards: locked(), index: 0, display: display() });
    expect(screen.queryByRole("button", { name: /pin|showcase/i })).toBeNull();
  });

  it("pins the card, and says so", async () => {
    renderViewer();
    await userEvent.click(screen.getByRole("button", { name: "Add Alice Ace to your favorites" }));
    expect(
      screen.getByRole("button", { name: "Remove Alice Ace from your favorites" }),
    ).toHaveAttribute("aria-pressed", "true");
  });
});

describe("CardViewer, a print from its top", () => {
  const worded = (over: Partial<Extract<ViewerCard, { kind: "secret" }>>) =>
    secret({ cardText: "Known for\nLeaving last.", copies: 1, ...over });
  const room = () => document.querySelector<HTMLElement>(".nf-viewer")!;
  const folds = () => [...room().querySelectorAll("details")];
  /** Read down to where the words are, with every line of it open. */
  const readOn = () => {
    room().scrollTop = 130;
    for (const fold of folds()) fold.open = true;
  };
  const left = () => [room().scrollTop, folds().some((fold) => fold.open)];

  it("starts over for another card, and for the same one in another place or finish", () => {
    const [one, twin, rare, other] = [
      worded({ place: "pack:1" }),
      worded({ place: "pack:2" }),
      worded({ place: "pack:2", tier: "rare" }),
      worded({ place: "pack:3", id: "loose-change", name: "Loose Change" }),
    ];
    const cards = [one, twin, rare, other];
    const { props, rerender } = renderViewer({ cards });
    for (const index of [1, 2, 3, 0]) {
      readOn();
      rerender(<CardViewer {...props} index={index} />);
      expect(left()).toEqual([0, false]);
    }
  });

  it("stays there while a scroll from the last one runs out, and then lets go", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { props, rerender } = renderViewer({ cards: [worded({}), worded({ id: "b" })] });
      readOn();
      rerender(<CardViewer {...props} index={1} />);
      const scroll = (to: number) => {
        room().scrollTop = to;
        fireEvent.scroll(room());
        return room().scrollTop;
      };
      expect(scroll(21)).toBe(0);
      vi.advanceTimersByTime(1_000);
      expect(scroll(21)).toBe(21);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a reader alone when the same card is read again", () => {
    const { props, rerender } = renderViewer({ cards: [worded({}), worded({ id: "b" })] });
    readOn();
    rerender(<CardViewer {...props} cards={[worded({ copies: 2 }), worded({ id: "b" })]} />);
    expect(left()).toEqual([130, true]);
    // Nor is it another card for having moved up in the list.
    rerender(<CardViewer {...props} cards={[worded({ id: "b" }), worded({})]} index={1} />);
    expect(left()).toEqual([130, true]);
  });

  it("does not lose the focus with a line the next card does not have", () => {
    const { props, rerender } = renderViewer({ cards: [worded({}), worded({ id: "b", cardText: undefined })] }); // prettier-ignore
    const summary = screen.getByText("What the card says").closest("summary")!;
    summary.tabIndex = 0;
    summary.focus();
    rerender(<CardViewer {...props} index={1} />);
    expect(screen.getByRole("dialog")).toHaveFocus();
  });
});
