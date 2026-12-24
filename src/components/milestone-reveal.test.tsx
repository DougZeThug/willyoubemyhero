import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { setMatchMedia } from "@/test/setup";
import { find } from "@/test/dom";
import { MilestoneReveal } from "./milestone-reveal";
import { secretLadder } from "@/lib/reveal-ladder";
import type { SecretCardView } from "@/lib/secret-cards";
import { FACE_LANDS_AT, FLIP_MS } from "@/lib/stand-view";

// jsdom has no canvas, and canvas-confetti throws on a null 2d context.
vi.mock("@/lib/card-confetti", () => ({
  burst: vi.fn(async () => {}),
  celebrate: vi.fn(async () => {}),
  celebrateSecret: vi.fn(async () => {}),
}));
vi.mock("@/lib/card-sfx", () => ({
  cue: vi.fn(),
  playFlip: vi.fn(),
  playLadderStep: vi.fn(),
  playReveal: vi.fn(),
  playSecretRiser: vi.fn(),
}));

import { celebrateSecret } from "@/lib/card-confetti";
import { cue, playLadderStep, playReveal, playSecretRiser } from "@/lib/card-sfx";

const CARD: SecretCardView = {
  id: "00000000-0000-4000-8000-00000000ce01",
  name: "The Ghost",
  flavour: null,
  foil: "prism",
  borderFx: "spin",
  collection: null,
  artUrl: null,
  backUrl: null,
  tier: "rare",
};

/** Real timers: cycling fake ones leaves motion's rAF on a dead clock and hangs later tests. */
const tick = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

// One wait for each beat, with a little to spare: what a beat changes is drawn when its wait ends.
const toCard = () => tick(1100 + 60);
const toTurn = () => tick(secretLadder("rare").ms + 60);
const toLanding = () => tick(FLIP_MS * FACE_LANDS_AT + 60);
async function toFace() {
  await toCard();
  await toTurn();
  await toLanding();
}

function renderReveal(over: Partial<React.ComponentProps<typeof MilestoneReveal>> = {}) {
  const onDone = vi.fn();
  const view = render(
    <MilestoneReveal
      milestone={7}
      streak={7}
      card={CARD}
      tierFloor="rare"
      duplicate={false}
      onDone={onDone}
      {...over}
    />,
  );
  return { ...view, onDone };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  setMatchMedia(() => false);
});

describe("MilestoneReveal", () => {
  it("opens on the flame and the day count, before the card", () => {
    renderReveal();
    expect(screen.getByTestId("milestone-reveal")).toHaveTextContent("7 days in a row");
    expect(playSecretRiser).toHaveBeenCalled();
    expect(celebrateSecret).not.toHaveBeenCalled();
  });

  it("hands over to the card, which climbs to its level and turns with its chime", async () => {
    renderReveal();
    await toCard();
    await tick(20);
    expect(playLadderStep).toHaveBeenCalledTimes(1);
    expect(cue).not.toHaveBeenCalled();
    await toTurn();
    expect(playLadderStep).toHaveBeenCalledTimes(2);
    expect(cue).toHaveBeenCalledWith("secretImpact");
    expect(playReveal).toHaveBeenCalledTimes(1);
    // Its face is still on its way round.
    expect(celebrateSecret).not.toHaveBeenCalled();
    await toLanding();
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
  });

  it("fires the cannon once, however long it sits there", async () => {
    renderReveal();
    await toFace();
    await tick(600);
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
  });

  it("does not dress the card or the room in its level before it turns", async () => {
    // Day 3 promises nothing, so a card that glowed as a mythic while face down told it early.
    const seal = async (card: Partial<SecretCardView>) => {
      const { container, unmount } = renderReveal({ card: { ...CARD, ...card }, tierFloor: null });
      await toCard();
      await tick(20);
      const scene = find(container, ".holo-scene").cloneNode(true) as HTMLElement;
      for (const el of [scene, ...scene.querySelectorAll<HTMLElement>("*")]) {
        for (const name of ["id", "aria-labelledby"]) el.removeAttribute(name);
      }
      const room = container.innerHTML;
      unmount();
      return { card: scene.outerHTML, room };
    };
    const best = await seal({ tier: "mythic", foil: "ember" });
    const plain = await seal({ tier: "common", foil: "rosette" });
    expect(best.card).toBe(plain.card);
    expect(best.room).not.toMatch(/mythic/i);
  });

  it("does not name the card before it turns, to a screen reader either", async () => {
    const { container } = renderReveal();
    await toCard();
    expect(screen.getByRole("button", { name: /^Your new card/ })).toBeInTheDocument();
    expect(container.innerHTML).not.toContain("The Ghost");
    await toTurn();
    expect(screen.getByRole("button", { name: /^The Ghost/ })).toBeInTheDocument();
  });

  it("holds the confetti back for a duplicate, but still shows the card", async () => {
    // A duplicate was still bought with a month of showing up, so it gets the
    // reveal — it just does not get the cannon. Same rule the daily pull follows.
    renderReveal({ duplicate: true });
    await toFace();
    expect(playReveal).toHaveBeenCalledTimes(1);
    expect(celebrateSecret).not.toHaveBeenCalled();
    expect(screen.getByTestId("milestone-reveal")).toBeInTheDocument();
  });

  it("skips the flare and the climb entirely under reduced motion", async () => {
    setMatchMedia((q) => q.includes("reduce"));
    renderReveal();
    // Straight to the card: no riser, and the milestone rather than a count-up.
    expect(playSecretRiser).not.toHaveBeenCalled();
    expect(screen.getByTestId("milestone-reveal")).toHaveTextContent("7 days in a row");
    expect(cue).toHaveBeenCalledWith("secretImpact");
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
    await tick(100);
    expect(playLadderStep).not.toHaveBeenCalled();
  });

  it("hands control back when it is dismissed", async () => {
    const { onDone } = renderReveal();
    await toCard();
    await act(async () => {
      screen.getByTestId("milestone-done").click();
    });
    expect(onDone).toHaveBeenCalled();
  });

  it("prints what the rung promised, above the card it bought", async () => {
    const { getByText } = renderReveal({ milestone: 60, streak: 60, tierFloor: "mythic" });
    expect(getByText("Mythic, guaranteed")).toBeTruthy();
  });

  it("promises nothing on the rung that guarantees nothing", async () => {
    // Day 3 pays the plain roll. "Common or better" would be both a lie and
    // noise, so the line is absent rather than empty.
    const { queryByText } = renderReveal({ milestone: 3, streak: 3, tierFloor: null });
    expect(queryByText(/or better|guaranteed/)).toBeNull();
  });
});

// Mirrors bought-pull-reveal.test.tsx: the two reveals are the same kind of
// thing and used to disagree about whether they owned the screen.
describe("MilestoneReveal accessibility", () => {
  it("announces itself as a modal dialog", () => {
    renderReveal();
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
  });

  it("is focusable and takes focus on arrival", () => {
    renderReveal();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("tabIndex", "-1");
    // Without this, Tab from the reveal reaches the nav behind the overlay.
    expect(dialog).toHaveFocus();
  });

  it("keeps Tab inside the reveal", () => {
    renderReveal();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
  });

  it("hands focus back to whatever opened it", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    const { unmount } = renderReveal();
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });
});
