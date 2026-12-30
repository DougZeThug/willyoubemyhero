// The introduction replayed from a player's page, by somebody who holds the card.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect, type ComponentProps } from "react";
import { IntroductionChip, IntroductionReplay } from "./introduction-replay";
import type { HoloCard } from "./holo-card";
import { useIntroductionReplay } from "@/hooks/use-introduction-replay";
import { rarityStyle } from "@/lib/card-rarity";
import { cannotDecode, engine, loadIntroEngine, loadIntroFilm, resetIntroductions } from "@/test/introductions"; // prettier-ignore
import { setMatchMedia } from "@/test/setup";

vi.mock("@/lib/intro-films", () => import("@/test/introductions"));

const sound = vi.hoisted(() => ({ context: { state: "running" } as unknown }));
vi.mock("@/lib/card-sfx", () => ({ cardAudio: () => sound.context }));

/** When a WebGL context was given back and when the card's light would take one. */
const events: string[] = [];
const shown = vi.hoisted(() => ({ card: null as ComponentProps<typeof HoloCard> | null }));
vi.mock("./holo-card", () => ({
  HoloCard: (props: ComponentProps<typeof HoloCard>) => {
    shown.card = props;
    // In an effect, as CardLight does it.
    useEffect(() => {
      if (props.interactive) events.push("card lit");
    }, [props.interactive]);
    return <div data-testid="live-card" />;
  },
}));

const FILM = "/alice.webp.intro.webp?token=one";
const urls = (intro?: string) => ({
  front: { thumb: null, medium: null, large: "/alice.webp", ...(intro ? { intro } : {}) },
  back: null,
});
const GOLD = rarityStyle("champion");

function Page({ locked = false, intro = FILM as string | undefined, id = "ep-alice" }) {
  const replay = useIntroductionReplay(id, false);
  return (
    <>
      <main data-testid="page" inert={replay.covered}>
        <div>
          <button type="button">Flip</button>
          <IntroductionChip replay={replay} locked={locked} card={urls(intro)} />
        </div>
      </main>
      <IntroductionReplay
        replay={replay}
        name="Alice Ace"
        card={urls(intro)}
        rarity={GOLD}
        edition="platinum"
        backContent={<p>the back</p>}
      />
    </>
  );
}

const chip = () => screen.queryByRole("button", { name: "Introduction", hidden: true });
const button = (name: string) => screen.getByRole("button", { name });
const dialog = () => screen.queryByRole("dialog", { name: "Introducing Alice Ace" });
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 50) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(50, left)));
  }
}
async function open(props: ComponentProps<typeof Page> = {}) {
  const view = render(<Page {...props} />);
  fireEvent.click(button("Introduction"));
  await pass(50);
  return view;
}

beforeEach(() => {
  vi.useFakeTimers();
  resetIntroductions();
  events.length = 0;
  shown.card = null;
  sound.context = { state: "running" };
  engine.film.dispose.mockImplementation(() => void events.push("film gone"));
  engine.film.skip.mockImplementation(() => engine.last().onEnd());
});
afterEach(() => {
  engine.film.dispose.mockReset();
  engine.film.skip.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AC 14: the Introduction chip", () => {
  it("is there on an unlocked card with a film, on a device that can play it", () => {
    render(<Page />);
    expect(chip()).toBeInTheDocument();
    // Nothing is fetched for a chip nobody has pressed.
    expect(loadIntroEngine).not.toHaveBeenCalled();
    expect(loadIntroFilm).not.toHaveBeenCalled();
  });

  it("is not there on a card this device has not packed", () => {
    render(<Page locked />);
    expect(chip()).toBeNull();
  });

  it("is not there without a film", () => {
    render(<Page intro="" />);
    expect(chip()).toBeNull();
  });

  it("is not there for somebody who asked for less motion", () => {
    setMatchMedia((query) => query.includes("prefers-reduced-motion"));
    render(<Page />);
    expect(chip()).toBeNull();
  });

  it("is not there without WebGL2", () => {
    vi.unstubAllGlobals();
    render(<Page />);
    expect(chip()).toBeNull();
  });
});

describe("the replay", () => {
  it("plays with the app's sound over a page that has let go", async () => {
    await open();
    expect(dialog()).toBeInTheDocument();
    expect(screen.getByTestId("page")).toHaveAttribute("inert");
    expect(engine.film.play).toHaveBeenCalledTimes(1);
    expect(engine.last().audio).toBe(sound.context);
  });

  it("is silent when the person has muted the app", async () => {
    sound.context = null;
    await open();
    expect(engine.last().audio).toBeNull();
  });

  it("ends on this copy's own card, in the same place, once the film's context is back", async () => {
    await open();
    expect(screen.queryByTestId("live-card")).toBeNull();
    await pass(9_300);
    act(() => engine.last().onEnd());
    await pass(300);

    expect(shown.card).toMatchObject({ edition: "platinum", rarity: GOLD, tilt: "hero" });
    expect(screen.getByTestId("live-card").parentElement).toHaveStyle({
      left: "20px",
      top: "40px",
      width: "300px",
    });
    expect(document.querySelector("canvas")).toBeNull();
    expect(events).toEqual(["film gone", "card lit"]);
    // Nothing takes it away again by itself.
    await pass(30_000);
    expect(button("Done")).toBeInTheDocument();
  });

  it("goes back to the page on Done, with the focus on the chip", async () => {
    await open();
    act(() => engine.last().onEnd());
    await pass(300);
    fireEvent.click(button("Done"));
    expect(dialog()).toBeNull();
    expect(screen.getByTestId("page")).not.toHaveAttribute("inert");
    expect(chip()).toHaveFocus();
  });

  it("goes back on Escape at any moment", async () => {
    await open();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(dialog()).toBeNull();
    expect(engine.film.dispose).toHaveBeenCalledTimes(1);
    expect(chip()).toHaveFocus();
  });

  it("keeps the focus in the film, whose buttons have their place but not their turn yet", async () => {
    await open();
    button("Skip").focus();
    expect(fireEvent.keyDown(button("Skip"), { key: "Tab" })).toBe(false);
    expect(button("Skip")).toHaveFocus();
    act(() => engine.last().onEnd());
    await pass(300);
    button("Play again").focus();
    // The browser's own Tab goes on to "Done" from here.
    expect(fireEvent.keyDown(button("Play again"), { key: "Tab" })).toBe(true);
  });

  it("skips to the card on a tap", async () => {
    await open();
    fireEvent.click(button("Skip"));
    await pass(300);
    expect(shown.card?.interactive).toBe(true);
    expect(dialog()).toHaveFocus();
  });

  it("plays again from the start on a new canvas", async () => {
    await open();
    act(() => engine.last().onEnd());
    await pass(300);
    fireEvent.click(button("Play again"));
    await pass(50);
    expect(engine.createIntroFilm).toHaveBeenCalledTimes(2);
    expect(engine.film.play).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("live-card")).toBeNull();
  });

  it("closes when the page moves on to another player", async () => {
    const { rerender } = await open();
    rerender(<Page id="ep-bob" />);
    expect(dialog()).toBeNull();
    expect(screen.getByTestId("page")).not.toHaveAttribute("inert");
  });
});

describe("the buttons under the card", () => {
  /** What the row of them measures, and that it has changed. */
  let row = 0;
  let changed: () => void = () => undefined;
  const isNow = (height: number) => act(() => ((row = height), changed()));
  const placed = () => screen.getByTestId("live-card").parentElement;

  beforeEach(() => {
    row = 64;
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => row);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(hear: () => void) {
          changed = hear;
        }
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => void vi.restoreAllMocks());

  it("have their room before the film lands, and are not to be seen or pressed until then", async () => {
    row = 204;
    await open();
    expect(engine.film.keepClear).toHaveBeenLastCalledWith(204);
    expect(within(dialog()!).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Skip"]); // prettier-ignore
    fireEvent.click(button("Skip"));
    // While the film still fades off it, the live card has the very same place under it.
    expect(placed()).toHaveStyle({ top: `${30 - 20.4 + 10}px` });
    await pass(300);
    expect(placed()).toHaveStyle({ top: `${30 - 20.4 + 10}px` });
    expect(button("Play again")).toBeInTheDocument();
  });

  it("take film and card with them when a late font or a turned phone makes another row", async () => {
    await open();
    expect(engine.film.keepClear).toHaveBeenLastCalledWith(64);
    isNow(143);
    expect(engine.film.keepClear).toHaveBeenLastCalledWith(143);
    act(() => engine.last().onEnd());
    await pass(300);
    isNow(204);
    expect(placed()).toHaveStyle({ top: `${30 - 20.4 + 10}px` });
  });

  it("have theirs under a card with no film before it too", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(320);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(568);
    row = 214;
    cannotDecode(FILM);
    await open();
    const { top, width } = placed()!.style;
    expect(568 - 214 - parseFloat(top) - parseFloat(width) * 1.4).toBeGreaterThanOrEqual(12);
  });
});

describe("a replay that goes wrong", () => {
  it.each<[string, () => unknown]>([
    ["the engine cannot be fetched", () => loadIntroEngine.mockRejectedValueOnce(new Error("404"))],
    ["there is no reading the film", () => loadIntroFilm.mockResolvedValueOnce(null)],
    ["nothing ever answers", () => loadIntroFilm.mockReturnValueOnce(new Promise(() => undefined))],
  ])("says so when %s, and can be tried again", async (_label, breakIt) => {
    breakIt();
    await open();
    await pass(15_100);
    expect(screen.getByRole("alert")).toHaveTextContent("The introduction didn't load.");
    fireEvent.click(button("Try again"));
    await pass(50);
    expect(engine.film.play).toHaveBeenCalledTimes(1);
  });

  it("puts the card there where it can never play, with nothing to try again", async () => {
    cannotDecode(FILM);
    await open();
    expect(shown.card).toMatchObject({ frontUrl: urls().front, edition: "platinum", interactive: true }); // prettier-ignore
    expect(screen.getByRole("status")).toHaveTextContent("This browser can’t play it."); // prettier-ignore
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(dialog()!).getAllByRole("button").map((b) => b.textContent)).toEqual(["Done"]); // prettier-ignore
    expect(dialog()).toHaveFocus();
    // No deadline comes for it afterwards.
    await pass(16_000);
    expect(screen.queryByText("The introduction didn't load.")).toBeNull();
    expect(engine.createIntroFilm).not.toHaveBeenCalled();
    fireEvent.click(button("Done"));
    expect(dialog()).toBeNull();
    // Not promised again, so what has the focus is what turns the card that is still there.
    expect(chip()).toBeNull();
    expect(button("Flip")).toHaveFocus();
  });

  it("goes on offering every other film, on a card that is not that one", async () => {
    cannotDecode(FILM);
    const { rerender } = await open();
    fireEvent.click(button("Done"));
    expect(chip()).toBeNull();
    rerender(<Page id="ep-bob" intro="/bob.webp.intro.webp" />);
    fireEvent.click(button("Introduction"));
    await pass(50);
    expect(engine.film.play).toHaveBeenCalledTimes(1);
    act(() => engine.last().onEnd());
    await pass(300);
    fireEvent.click(button("Done"));
    expect(chip()).toHaveFocus();
  });

  it.each<[string, () => unknown]>([
    ["cannot be fetched", () => loadIntroEngine.mockRejectedValue(new Error("404"))],
    ["never comes", () => loadIntroEngine.mockReturnValue(new Promise(() => undefined))],
  ])("does not need the engine to say that, so one that %s changes nothing", async (_, breakIt) => {
    cannotDecode(FILM);
    breakIt();
    await open();
    await pass(16_000);
    expect(shown.card?.interactive).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent("This browser can’t play it.");
    expect(within(dialog()!).queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("can be left while it is still loading", async () => {
    loadIntroFilm.mockReturnValueOnce(new Promise(() => undefined));
    await open();
    fireEvent.click(button("Cancel"));
    expect(dialog()).toBeNull();
  });

  it("goes to the card when the context is lost, or the film never says it is over", async () => {
    await open();
    act(() => engine.last().onLost());
    await pass(300);
    expect(shown.card?.interactive).toBe(true);

    fireEvent.click(button("Play again"));
    await pass(50);
    shown.card = null;
    await pass(11_300);
    expect((shown.card as { interactive?: boolean } | null)?.interactive).toBe(true);
  });
});

describe("a secret, over the viewer in the vault", () => {
  function Viewer() {
    const replay = useIntroductionReplay("sec-1", true);
    return (
      <>
        <IntroductionChip replay={replay} locked={false} card={urls(FILM)} />
        <IntroductionReplay
          replay={replay}
          name="Pickles"
          card={{ front: "/pickles.webp", back: null }}
          rarity={GOLD}
          backContent={null}
        />
      </>
    );
  }

  it("ends on art that is one address, with no finish of its own", async () => {
    render(<Viewer />);
    fireEvent.click(button("Introduction"));
    await pass(50);
    act(() => engine.last().onEnd());
    await pass(300);
    expect(shown.card).toMatchObject({ frontUrl: "/pickles.webp", edition: "standard" });
    expect(screen.getByRole("dialog", { name: "Introducing Pickles" })).toBeInTheDocument();
  });
});
