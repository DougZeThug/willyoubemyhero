import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { setMatchMedia } from "@/test/setup";
import { find } from "@/test/dom";
import { MilestoneReveal } from "./milestone-reveal";
import { secretLadder } from "@/lib/reveal-ladder";
import type { SecretCardView } from "@/lib/secret-cards";
import { FACE_LANDS_AT, FLIP_MS } from "@/lib/stand-view";
import { FILM_LANDS_MS, FILM_LIGHTS_MS } from "@/lib/film-landing";
import { FILM_GRACE_MS } from "@/hooks/use-reveal-film";
import { engine, loadIntroFilm, resetIntroductions } from "@/test/introductions";

// jsdom has no canvas, and canvas-confetti throws on a null 2d context.
vi.mock("@/lib/card-confetti", () => ({
  burst: vi.fn(async () => {}),
  celebrate: vi.fn(async () => {}),
  celebrateSecret: vi.fn(async () => {}),
}));
vi.mock("@/lib/intro-films", () => import("@/test/introductions"));
vi.mock("@/lib/card-sfx", () => ({
  cardAudio: () => null,
  useCardSfx: () => ({ muted: false }),
  cue: vi.fn(),
  playFlip: vi.fn(),
  playLadderStep: vi.fn(),
  playReveal: vi.fn(),
  playSecretRiser: vi.fn(),
}));

const mascot = vi.hoisted(() => ({
  canDraw: () => true,
  atHand: vi.fn(() => false),
  enter: vi.fn(() => ({ play: vi.fn(), leave: vi.fn() })),
}));
vi.mock("@/lib/mascot/actor", () => mascot);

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
const toSeen = () => tick(400 + 60);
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
  mascot.atHand.mockReturnValue(false);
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

  it("has the mascot up while the days are counted, and gone before the card", async () => {
    mascot.atHand.mockReturnValue(true);
    const { container } = renderReveal();
    const him = () => container.querySelector(".nf-pack-foot .nf-cameo");
    expect(him()).not.toBeNull();
    expect(mascot.enter).toHaveBeenCalledExactlyOnceWith(him(), "figure", "streak", expect.anything()); // prettier-ignore
    await toCard();
    // His crown is still coming down, so the card waits for him.
    expect(container.querySelector(".holo-scene")).toBeNull();
    await tick(420);
    expect(container.querySelector(".holo-scene")).not.toBeNull();
    expect(him()).toBeNull();
  });

  it("does not hold the count for him on a phone on its side, where he has no room", async () => {
    setMatchMedia((query) => query.includes("landscape"));
    mascot.atHand.mockReturnValue(true);
    const { container } = renderReveal();
    expect(mascot.enter).not.toHaveBeenCalled();
    await toCard();
    expect(container.querySelector(".holo-scene")).not.toBeNull();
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

  it("hands control back once the card has been seen, and not a moment before", async () => {
    const { onDone } = renderReveal();
    const done = screen.getByTestId("milestone-done");
    await toFace();
    expect(done).toHaveTextContent("Show my card");
    expect(done).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(done);
    expect(onDone).not.toHaveBeenCalled();
    await toSeen();
    expect(done).toHaveTextContent("Nice");
    fireEvent.click(done);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Partial<React.ComponentProps<typeof MilestoneReveal>>]>([
    ["a new card", {}],
    ["one they had already", { duplicate: true }],
  ])("a tap on the way in shows %s instead of putting it away", async (_, over) => {
    const { onDone } = renderReveal(over);
    const done = screen.getByTestId("milestone-done");
    await tick(300);
    expect(screen.queryByRole("button", { name: /^(Your new card|The Ghost)/ })).toBeNull();
    fireEvent.click(done);
    // The second half of a double tap.
    await tick(90);
    fireEvent.click(done);
    await toLanding();
    fireEvent.click(done);
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^The Ghost/ })).toBeInTheDocument();
    expect(screen.getByTestId("milestone-reveal")).toHaveTextContent("7 days in a row");
    // Neither the flame nor the climb goes on behind it.
    await tick(1500);
    expect(playLadderStep).not.toHaveBeenCalled();
    expect(playReveal).toHaveBeenCalledTimes(1);
    fireEvent.click(done);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("shows the card at once from halfway up the climb too", async () => {
    const { onDone } = renderReveal();
    await toCard();
    await tick(20);
    fireEvent.click(screen.getByTestId("milestone-done"));
    await toLanding();
    expect(screen.getByRole("button", { name: /^The Ghost/ })).toBeInTheDocument();
    expect(playLadderStep).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("still wants the card looked at under reduced motion", async () => {
    setMatchMedia((q) => q.includes("reduce"));
    const { onDone } = renderReveal();
    fireEvent.click(screen.getByTestId("milestone-done"));
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^The Ghost/ })).toBeInTheDocument();
    await toSeen();
    fireEvent.click(screen.getByTestId("milestone-done"));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  describe("with its picture", () => {
    const ART = { ...CARD, artUrl: "/ghost.webp" };
    let arrive: () => void;
    let fail: () => void;
    beforeEach(() => {
      const decoded = new Promise<void>((resolve, reject) => {
        arrive = resolve;
        fail = () => reject(new Error("no such picture"));
      });
      Object.defineProperty(HTMLImageElement.prototype, "decode", {
        configurable: true,
        value: () => decoded,
      });
    });
    afterEach(() => void Reflect.deleteProperty(HTMLImageElement.prototype, "decode"));

    it.each([
      ["here", () => arrive()],
      ["not coming", () => fail()],
    ])("is not put away before that is %s", async (_, settle) => {
      const { onDone } = renderReveal({ card: ART });
      const done = screen.getByTestId("milestone-done");
      fireEvent.click(done);
      await toLanding();
      await toSeen();
      expect(done).toHaveAttribute("aria-disabled", "true");
      expect(done).toHaveTextContent("Show my card");
      fireEvent.click(done);
      expect(onDone).not.toHaveBeenCalled();
      await act(async () => settle());
      await toSeen();
      fireEvent.click(done);
      expect(onDone).toHaveBeenCalledTimes(1);
    });

    it("traps nobody behind one that never comes", async () => {
      const { onDone } = renderReveal({ card: ART });
      const done = screen.getByTestId("milestone-done");
      fireEvent.click(done);
      await tick(90);
      await toLanding();
      await tick(5000 + 60);
      fireEvent.click(done);
      expect(onDone).toHaveBeenCalledTimes(1);
    }, 12_000);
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

describe("a first copy with an introduction", () => {
  const FILM = "/ghost.webp.intro.webp?token=one";
  const film = () => screen.queryByRole("dialog", { name: "Your new card" });
  const done = () => screen.getByTestId("milestone-done");
  const face = () => screen.queryByRole("button", { name: /^The Ghost/, hidden: true });

  beforeEach(() => {
    resetIntroductions();
    engine.film.skip.mockImplementation(() => engine.last().onEnd());
  });
  afterEach(() => {
    engine.film.skip.mockReset();
    vi.unstubAllGlobals();
  });

  it("plays after the climb and leaves the card face up", async () => {
    renderReveal({ film: FILM });
    expect(done()).toHaveTextContent("Show my card");
    await toCard();
    expect(film()).toBeNull();
    await toTurn();
    expect(film()).toBeInTheDocument();
    await tick(FILM_LIGHTS_MS);
    expect(engine.film.play).toHaveBeenCalledTimes(1);
    expect(face()).toBeNull();
    expect(playReveal).not.toHaveBeenCalled();

    act(() => engine.last().onEnd());
    expect(face()).toBeInTheDocument();
    expect(find(document.body, ".holo-scene").style.getPropertyValue("--holo-flip-ms")).toBe("0ms");
    expect(celebrateSecret).not.toHaveBeenCalled();
    expect(done()).toHaveClass("invisible");
    await tick(FILM_LANDS_MS + 60);
    expect(film()).toBeNull();
    expect(done()).not.toHaveClass("invisible");
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
    // The film had music of its own, and the card was not slammed down.
    expect(playReveal).not.toHaveBeenCalled();
    expect(cue).not.toHaveBeenCalledWith("secretImpact");
  });

  it("goes straight to its film on a tap, once, and never past it", async () => {
    const { onDone } = renderReveal({ film: FILM });
    await tick(300);
    fireEvent.click(done());
    // The light is on its way up by now, and the second half of a double tap is on the skip of it.
    await tick(90);
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    fireEvent.click(done());
    expect(done()).toHaveClass("invisible");
    expect(engine.film.skip).not.toHaveBeenCalled();
    expect(film()).toBeInTheDocument();
    expect(face()).toBeNull();
    // Past the moment the climb would have ended by itself.
    await toCard();
    await toTurn();
    expect(engine.film.play).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    await tick(FILM_LANDS_MS + 60);
    expect(face()).toBeInTheDocument();
    expect(playReveal).toHaveBeenCalledTimes(1);
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("shows the card on a tap while its film is late, and does not play it after that", async () => {
    loadIntroFilm.mockReturnValue(new Promise(() => undefined));
    renderReveal({ film: FILM });
    fireEvent.click(done());
    await tick(50);
    expect(done()).toHaveClass("invisible");
    await tick(FILM_GRACE_MS);
    expect(face()).toBeInTheDocument();
    expect(film()).toBeNull();
    expect(playReveal).toHaveBeenCalledTimes(1);
  });

  it("uses an address that comes in during the flare", async () => {
    const { rerender } = renderReveal();
    expect(done()).not.toHaveClass("invisible");
    await tick(300);
    rerender(
      <MilestoneReveal milestone={7} streak={7} card={CARD} tierFloor="rare" duplicate={false} film={FILM} onDone={vi.fn()} />, // prettier-ignore
    );
    await toCard();
    await toTurn();
    expect(loadIntroFilm).toHaveBeenCalledWith(FILM);
    expect(film()).toBeInTheDocument();
  });

  it("leaves one skip on the card, with its chime, not turned and not dismissed", async () => {
    const { onDone } = renderReveal({ film: FILM });
    await toCard();
    await toTurn();
    await tick(FILM_LIGHTS_MS);
    const skip = screen.getByRole("button", { name: "Skip" });
    fireEvent.click(skip);
    fireEvent.click(skip);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowRight" });
    await tick(FILM_LANDS_MS + 60);
    expect(face()).toHaveAttribute("aria-pressed", "false");
    expect(playReveal).toHaveBeenCalledTimes(1);
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(face()!);
    expect(find(document.body, ".holo-scene").style.getPropertyValue("--holo-flip-ms")).toBe(
      `${FLIP_MS}ms`,
    );
  });

  it("turns the card as ever when its film is not ready in time", async () => {
    loadIntroFilm.mockReturnValue(new Promise(() => undefined));
    renderReveal({ film: FILM });
    await toCard();
    await toTurn();
    expect(face()).toBeNull();
    expect(film()).toBeNull();
    await tick(FILM_GRACE_MS);
    expect(face()).toBeInTheDocument();
    expect(cue).toHaveBeenCalledWith("secretImpact");
    expect(playReveal).toHaveBeenCalledTimes(1);
    expect(done()).not.toHaveClass("invisible");
  });

  it("has none for a duplicate, whose button is there throughout", async () => {
    renderReveal({ film: FILM, duplicate: true });
    expect(done()).not.toHaveClass("invisible");
    await toFace();
    expect(playReveal).toHaveBeenCalledTimes(1);
    expect(engine.createIntroFilm).not.toHaveBeenCalled();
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
