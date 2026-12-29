// The card a purchase bought: it keeps its level to itself until it turns, and turns itself. And a
// full-screen dialog must announce itself as modal and own focus, or Tab falls through to the nav.
import { createElement, type ReactNode } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMatchMedia } from "@/test/setup";
import { find } from "@/test/dom";
import { BoughtPullReveal } from "./bought-pull-reveal";
import { secretLadder } from "@/lib/reveal-ladder";
import { SECRET_CHIME, type OwnedSecret, type SecretCardView } from "@/lib/secret-cards";
import { secretTierStyle } from "@/lib/secret-rarity";
import { FACE_LANDS_AT, FLIP_MS } from "@/lib/stand-view";
import { FILM_LANDS_MS } from "@/lib/film-landing";
import { FILM_GRACE_MS } from "@/hooks/use-reveal-film";
import { engine, loadIntroFilm, resetIntroductions } from "@/test/introductions";

vi.mock("motion/react", () => ({
  motion: new Proxy(
    {},
    {
      get:
        (_, tag: string) =>
        ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) =>
          createElement(tag, props, children),
    },
  ),
  AnimatePresence: ({ children }: { children?: ReactNode }) => children,
}));

vi.mock("@/lib/card-confetti", () => ({ celebrateSecret: vi.fn() }));
vi.mock("@/lib/intro-films", () => import("@/test/introductions"));
vi.mock("@/lib/card-sfx", () => ({
  cardAudio: () => null,
  useCardSfx: () => ({ muted: false }),
  cue: vi.fn(),
  playFlip: vi.fn(),
  playLadderStep: vi.fn(),
  playReveal: vi.fn(),
}));
import { celebrateSecret } from "@/lib/card-confetti";
import { cue, playLadderStep, playReveal } from "@/lib/card-sfx";

const card = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Test Card",
  foil: "gold",
  tier: "legendary",
  artUrl: "https://example.com/art.jpg",
  backUrl: "https://example.com/back.jpg",
} as unknown as SecretCardView;

const reveal = (over: Partial<OwnedSecret> = {}, duplicate = false) => (
  <BoughtPullReveal card={{ ...card, ...over }} duplicate={duplicate} onDone={vi.fn()} />
);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the turn of a bought card", () => {
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  /** From the turn to its face being there. */
  const LANDS = FLIP_MS * FACE_LANDS_AT;
  const caption = () => find(screen.getByRole("dialog"), ".text-badge");

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    setMatchMedia(() => false);
  });

  it("climbs to the card's level and then turns it", async () => {
    render(reveal({ tier: "epic" }));
    const { ms } = secretLadder("epic");
    await pass(ms - 1);
    expect(vi.mocked(playLadderStep).mock.calls).toEqual([[1], [2], [3]]);
    expect(caption()).toHaveTextContent(/^\s*$/);
    expect(cue).not.toHaveBeenCalled();

    await pass(1);
    expect(caption()).toHaveTextContent(secretTierStyle("epic").label);
    expect(cue).toHaveBeenCalledExactlyOnceWith("secretImpact");
    expect(playReveal).toHaveBeenCalledTimes(1);
  });

  it("holds the confetti until there is a face to throw it for, and throws it once", async () => {
    render(reveal());
    await pass(secretLadder("legendary").ms);
    await pass(LANDS - 1);
    expect(celebrateSecret).not.toHaveBeenCalled();
    await pass(1);
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
    await pass(5000);
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
    expect(playReveal).toHaveBeenCalledTimes(1);
  });

  it("a tap on the way in turns it at once, and only a later one puts it away", async () => {
    const onDone = vi.fn();
    render(<BoughtPullReveal card={card} duplicate={false} onDone={onDone} />);
    const done = screen.getByTestId("bought-pull-done");
    await pass(300);
    fireEvent.click(done);
    await pass(0);
    fireEvent.click(done);
    await pass(LANDS);
    fireEvent.click(done);
    expect(screen.getByRole("heading", { name: "Test Card" })).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
    await pass(400);
    fireEvent.click(done);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("climbs for a duplicate too, and throws nothing", async () => {
    render(reveal({}, true));
    await pass(secretLadder("legendary").ms);
    expect(playReveal).toHaveBeenCalledTimes(1);
    await pass(5000);
    expect(playLadderStep).toHaveBeenCalledTimes(4);
    expect(celebrateSecret).not.toHaveBeenCalled();
  });

  it("turns it at once with reduced motion", async () => {
    setMatchMedia((q) => q.includes("reduce"));
    render(reveal());
    expect(caption()).toHaveTextContent("Legendary");
    expect(cue).toHaveBeenCalledWith("secretImpact");
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
    await pass(5000);
    expect(playLadderStep).not.toHaveBeenCalled();
  });

  it("is nobody in particular until then, to a screen reader too", async () => {
    const { container } = render(reveal());
    await pass(secretLadder("legendary").ms - 1);
    expect(screen.getByRole("button", { name: /^Your new card/ })).toBeInTheDocument();
    expect(container.innerHTML).not.toContain("Test Card");
    await pass(1);
    expect(screen.getByRole("button", { name: /^Test Card/ })).toBeInTheDocument();
  });

  // The generated back, which prints the level, is what an event with no shared back shows.
  it.each([["https://example.com/back.jpg"], [null]])(
    "says and shows nothing of the level until then, with a back of %s",
    async (backUrl) => {
      const page = async (level: Partial<SecretCardView>, ms: number) => {
        const { container, unmount } = render(reveal({ ...level, backUrl }));
        // Or the first page is read before the light's code is in, and the second after.
        await act(() => vi.dynamicImportSettled());
        await pass(ms);
        const html = container.innerHTML.replace(/aria-labelledby="[^"]*"| id="[^"]*"/g, "");
        unmount();
        return html;
      };
      const best = { tier: "mythic", foil: "ember" as const };
      const plain = { tier: "common", foil: "gold" as const };
      // While the one step every card has is lit, and as the picture is still to come.
      expect(await page(best, 100)).toBe(await page(plain, 100));
      expect(await page(best, 100)).not.toMatch(/mythic/i);
      expect(await page(best, secretLadder("mythic").ms + LANDS)).toMatch(/mythic/i);
    },
  );
});

describe("a bought card with an introduction", () => {
  const FILM = "/bought.webp.intro.webp?token=one";
  const climb = secretLadder("legendary").ms;
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const film = () => screen.queryByRole("dialog", { name: "Your new card" });
  const done = () => screen.getByTestId("bought-pull-done");
  const flip = () => find(document.body, ".holo-scene").style.getPropertyValue("--holo-flip-ms");
  const caption = () => find(screen.getByTestId("bought-pull-reveal"), ".text-badge");

  beforeEach(() => {
    vi.useFakeTimers();
    resetIntroductions();
    engine.film.skip.mockImplementation(() => engine.last().onEnd());
  });
  afterEach(() => {
    engine.film.skip.mockReset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    setMatchMedia(() => false);
  });

  it("plays it after the climb, and celebrates once it is on the card", async () => {
    render(reveal({ intro: FILM }));
    expect(done()).toHaveTextContent("Show my card");
    await pass(climb - 1);
    expect(film()).toBeNull();
    await pass(1);
    expect(film()).toBeInTheDocument();
    expect(caption()).toHaveTextContent(/^\s*$/);
    await pass(9_000);
    act(() => engine.last().onEnd());
    expect(caption()).toHaveTextContent("Legendary");
    expect(flip()).toBe("0ms");
    await pass(FILM_LANDS_MS - 1);
    expect(celebrateSecret).not.toHaveBeenCalled();
    expect(done()).toHaveClass("invisible");
    await pass(1);
    expect(film()).toBeNull();
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
    expect(done()).not.toHaveClass("invisible");
    await pass(5_000);
    expect(playReveal).not.toHaveBeenCalled();
    expect(cue).not.toHaveBeenCalledWith("secretImpact");
  });

  it("throws no confetti on a film that ends in a shower of its own", async () => {
    loadIntroFilm.mockResolvedValue({ meta: { W: 560, H: 784, whole: true } });
    render(reveal({ intro: FILM }));
    await pass(climb);
    await pass(9_000);
    act(() => engine.last().onStands?.());
    expect(caption()).toHaveTextContent("Legendary");
    await pass(FILM_LANDS_MS + 5_000);
    expect(done()).not.toHaveClass("invisible");
    expect(celebrateSecret).not.toHaveBeenCalled();
  });

  it.each<[string, () => void]>([
    ["is skipped", () => fireEvent.click(screen.getByRole("button", { name: "Skip" }))],
    ["breaks halfway", () => engine.last().onLost()],
  ])("ends on the card with its chime when it %s", async (_, end) => {
    render(reveal({ intro: FILM }));
    await pass(climb);
    await pass(2_000);
    act(end);
    await pass(FILM_LANDS_MS);
    expect(film()).toBeNull();
    expect(playReveal).toHaveBeenCalledExactlyOnceWith(SECRET_CHIME);
    expect(celebrateSecret).toHaveBeenCalledTimes(1);
    const face = screen.getByRole("button", { name: /^Test Card/ });
    expect(face).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(face);
    expect(flip()).toBe(`${FLIP_MS}ms`);
  });

  it.each<[string, () => void, number]>([
    ["is not ready in time", () => loadIntroFilm.mockReturnValue(new Promise(() => undefined)), FILM_GRACE_MS], // prettier-ignore
    ["does not load", () => loadIntroFilm.mockResolvedValue(null), 0],
  ])("turns as ever when it %s", async (_, breakIt, late) => {
    breakIt();
    render(reveal({ intro: FILM }));
    await pass(climb + late - 1);
    expect(caption()).toHaveTextContent(/^\s*$/);
    await pass(1);
    expect(caption()).toHaveTextContent("Legendary");
    expect(film()).toBeNull();
    expect(cue).toHaveBeenCalledWith("secretImpact");
    expect(playReveal).toHaveBeenCalledTimes(1);
    expect(done()).not.toHaveClass("invisible");
  });

  it.each<[string, boolean, () => void]>([
    ["a duplicate", true, () => undefined],
    ["reduced motion", false, () => setMatchMedia((q) => q.includes("reduce"))],
    ["a phone without WebGL2", false, () => vi.unstubAllGlobals()],
  ])("has none for %s, whose button is there from the start", async (_, duplicate, arrange) => {
    arrange();
    render(reveal({ intro: FILM }, duplicate));
    expect(done()).not.toHaveClass("invisible");
    await pass(climb);
    expect(playReveal).toHaveBeenCalledTimes(1);
    expect(engine.createIntroFilm).not.toHaveBeenCalled();
  });
});

describe("BoughtPullReveal accessibility", () => {
  it("says how the card was come by, for one nobody bought", () => {
    render(<BoughtPullReveal card={card} duplicate={false} mark="Found" label="Your find" onDone={vi.fn()} />); // prettier-ignore
    expect(screen.getByRole("dialog", { name: "Your find" })).toHaveTextContent("Found");
    expect(screen.queryByText("Bought pull")).toBeNull();
  });

  it("announces itself as a modal dialog", () => {
    render(<BoughtPullReveal card={card} duplicate={false} onDone={vi.fn()} />);
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
  });

  it("is focusable and takes focus on arrival", () => {
    render(<BoughtPullReveal card={card} duplicate={false} onDone={vi.fn()} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("tabIndex", "-1");
    expect(dialog).toHaveFocus();
  });

  it("keeps Tab inside the reveal rather than in the nav behind it", () => {
    render(<BoughtPullReveal card={card} duplicate={false} onDone={vi.fn()} />);
    const done = screen.getByTestId("bought-pull-done");
    done.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
  });

  it("hands focus back to whatever opened it", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    const { unmount } = render(<BoughtPullReveal card={card} duplicate={false} onDone={vi.fn()} />);
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });
});
