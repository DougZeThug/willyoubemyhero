// The film over a card being revealed, by itself: when it is got ready, what it answers
// however it goes, and that nothing under it moves. The three reveals test their own half.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RevealFilm } from "./reveal-film";
import { FILM_GRACE_MS, useRevealFilm, type FilmAnswer } from "@/hooks/use-reveal-film";
import { setCardSfxMuted } from "@/lib/card-sfx";
import { FILM_LANDS_MS, FILM_LIGHTS_MS } from "@/lib/film-landing";
import { engine, loadIntroFilm, resetIntroductions, savesData } from "@/test/introductions";
import { setMatchMedia } from "@/test/setup";

vi.mock("@/lib/intro-films", () => import("@/test/introductions"));

const sound = vi.hoisted(() => ({ context: { state: "running" } }));
vi.mock("@/lib/card-sfx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/card-sfx")>();
  const muted = () => localStorage.getItem("wwbh:sfx-muted") === "1";
  return { ...actual, cardAudio: () => (muted() ? null : sound.context) };
});
const switches = vi.hoisted(() => ({ films: true }));
vi.mock("@/lib/introductions", () => ({
  get FILMS_AT_FIRST_PULL() {
    return switches.films;
  },
}));

const FILM = "/card.intro.webp?token=one";
const onStart = vi.fn();
const onTurn = vi.fn();
const answered = vi.fn<(how: FilmAnswer) => void>();

function Reveal({ card = "sec-1" as string | null, url = FILM as string | null }) {
  const film = useRevealFilm({ cardId: card, url });
  const box = useRef<HTMLDivElement>(null);
  return (
    <>
      <button onClick={() => void film.play({ onStart, onTurn }).then(answered)}>the card</button>
      <p>{film.expected ? "expected" : "nothing to come"}</p>
      <div ref={box} data-testid="box" />
      <RevealFilm film={film} target={box} />
    </>
  );
}

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const card = () => screen.getByRole("button", { name: "the card", hidden: true });
const dialog = () => screen.queryByRole("dialog", { name: "Your new card" });
const skip = () => screen.getByRole("button", { name: "Skip" });
const never = () => new Promise<never>(() => undefined);

/** Lies there long enough to be ready, and is then turned: the light is on its way up. */
async function lit() {
  const view = render(<Reveal />);
  await pass(1_000);
  card().focus();
  fireEvent.click(card());
  await pass(0);
  return view;
}
/** And the film has come on under it. */
async function playing() {
  const view = await lit();
  await pass(FILM_LIGHTS_MS);
  return view;
}
/** The film is one of those that end in a shower over the finished card. */
const festive = () => loadIntroFilm.mockResolvedValue({ meta: { W: 560, H: 784, whole: true } });

beforeEach(() => {
  vi.useFakeTimers();
  switches.films = true;
  resetIntroductions();
  // Sound starts off; these are the films of somebody who has turned it on.
  setCardSfxMuted(false);
  engine.film.skip.mockImplementation(() => engine.last().onEnd());
});
afterEach(() => {
  engine.film.skip.mockReset();
  act(() => setCardSfxMuted(true));
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("getting ready", () => {
  it("lets the card arrive first, and then holds the first frame out of sight", async () => {
    render(<Reveal />);
    await pass(399);
    expect(loadIntroFilm).not.toHaveBeenCalled();
    await pass(1);
    expect(engine.createIntroFilm).toHaveBeenCalledTimes(1);
    await pass(60_000);
    expect(engine.film.play).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(document.body.style.overflow).toBe("");
    expect(screen.getByText("expected")).toBeInTheDocument();
  });

  it("goes by the card and not by the address, which is signed again for the same file", async () => {
    const { rerender } = render(<Reveal />);
    await pass(500);
    rerender(<Reveal url="/card.intro.webp?token=two" />);
    await pass(500);
    expect(engine.createIntroFilm).toHaveBeenCalledTimes(1);
    rerender(<Reveal card="sec-2" />);
    await pass(500);
    expect(engine.film.dispose).toHaveBeenCalledTimes(1);
    expect(engine.createIntroFilm).toHaveBeenCalledTimes(2);
  });

  it("is silent for somebody who muted the app while it waited", async () => {
    render(<Reveal />);
    await pass(500);
    expect(engine.last().audio).toBe(sound.context);
    act(() => setCardSfxMuted(true));
    await pass(0);
    expect(engine.last().audio).toBeNull();
    fireEvent.click(card());
    await pass(FILM_LIGHTS_MS);
    expect(engine.film.play).toHaveBeenCalledTimes(1);
  });

  it.each<[string, () => void]>([
    ["on a card with none", () => undefined],
    ["with the switch off", () => (switches.films = false)],
    ["with reduced motion", () => setMatchMedia((q) => q.includes("reduce"))],
    ["without WebGL2", () => vi.unstubAllGlobals()],
    ["with Data Saver on", () => savesData.mockReturnValue(true)],
  ])("is not there %s, and says so at once", async (label, arrange) => {
    arrange();
    render(<Reveal url={label === "on a card with none" ? null : FILM} />);
    await pass(1_000);
    expect(screen.getByText("nothing to come")).toBeInTheDocument();
    fireEvent.click(card());
    await pass(0);
    expect(answered).toHaveBeenCalledExactlyOnceWith(null);
    expect(loadIntroFilm).not.toHaveBeenCalled();
    expect(onStart).not.toHaveBeenCalled();
  });
});

describe("the light it comes up out of", () => {
  it("is over the page before the film starts under it", async () => {
    await lit();
    expect(dialog()).toBeInTheDocument();
    await pass(FILM_LIGHTS_MS - 1);
    expect(engine.film.play).not.toHaveBeenCalled();
    expect(onStart).not.toHaveBeenCalled();
    await pass(1);
    expect(engine.film.play).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("shows the card face up when the film breaks under it", async () => {
    await lit();
    act(() => engine.last().onLost());
    await pass(FILM_LIGHTS_MS);
    expect(engine.film.play).not.toHaveBeenCalled();
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onTurn).toHaveBeenCalledTimes(1);
    await pass(FILM_LANDS_MS);
    expect(answered).toHaveBeenCalledExactlyOnceWith("cut");
    expect(dialog()).toBeNull();
  });
});

describe("how it goes", () => {
  it("comes down as soon as its card stands there, and says it was a party", async () => {
    festive();
    await playing();
    act(() => engine.last().onStands?.());
    expect(onTurn).toHaveBeenCalledTimes(1);
    // Its own end comes while it is landing, and lands it no second time.
    act(() => engine.last().onEnd());
    await pass(FILM_LANDS_MS);
    expect(onTurn).toHaveBeenCalledTimes(1);
    expect(answered).toHaveBeenCalledExactlyOnceWith("feted");
  });

  it("was no party for somebody who skipped it", async () => {
    festive();
    await playing();
    fireEvent.click(skip());
    await pass(FILM_LANDS_MS);
    expect(answered).toHaveBeenCalledExactlyOnceWith("cut");
  });

  it("was no party for somebody who put the app away before the paper fell", async () => {
    festive();
    await playing();
    // The engine goes straight to its end then, without its card having come to stand there.
    act(() => engine.last().onEnd());
    await pass(FILM_LANDS_MS);
    expect(answered).toHaveBeenCalledExactlyOnceWith("ended");
  });

  it("runs to its end, turns the card under its last frame and is gone", async () => {
    await playing();
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onTurn).not.toHaveBeenCalled();
    act(() => engine.last().onEnd());
    expect(onTurn).toHaveBeenCalledTimes(1);
    await pass(FILM_LANDS_MS - 1);
    expect(dialog()).toBeInTheDocument();
    expect(answered).not.toHaveBeenCalled();
    // Lost on its way out: the first answer stands.
    act(() => engine.last().onLost());
    await pass(1);
    expect(answered).toHaveBeenCalledExactlyOnceWith("ended");
    expect(dialog()).toBeNull();
    expect(engine.film.dispose).toHaveBeenCalledTimes(1);
    expect(screen.getByText("nothing to come")).toBeInTheDocument();
  });

  it.each<[string, () => unknown]>([
    ["a tap skips it", () => fireEvent.click(skip())],
    ["Escape skips it", () => fireEvent.keyDown(document.body, { key: "Escape" })],
    ["its context is lost", () => act(() => engine.last().onLost())],
    ["it never says it is over", () => pass(11_000)],
  ])("is cut short when %s", async (_, happens) => {
    await playing();
    await happens();
    expect(onTurn).toHaveBeenCalledTimes(1);
    await pass(FILM_LANDS_MS);
    expect(answered).toHaveBeenCalledExactlyOnceWith("cut");
    expect(dialog()).toBeNull();
  });

  it("is no film when it cannot be got ready, before the tap or after it", async () => {
    loadIntroFilm.mockResolvedValue(null);
    render(<Reveal />);
    await pass(500);
    // So the way out is not kept from anybody for a film that will never be.
    expect(screen.getByText("nothing to come")).toBeInTheDocument();
    fireEvent.click(card());
    await pass(0);
    expect(answered).toHaveBeenCalledExactlyOnceWith(null);
  });

  it("is no film when it is not ready in time, and nothing covers the wait", async () => {
    loadIntroFilm.mockImplementation(never);
    render(<Reveal />);
    fireEvent.click(card());
    await pass(FILM_GRACE_MS - 1);
    expect(dialog()).toBeNull();
    expect(answered).not.toHaveBeenCalled();
    await pass(1);
    expect(answered).toHaveBeenCalledExactlyOnceWith(null);
    expect(onStart).not.toHaveBeenCalled();
  });

  it("starts late rather than not at all when it is ready within that time", async () => {
    let arrive: (file: unknown) => void = () => undefined;
    loadIntroFilm.mockImplementation(() => new Promise((resolve) => (arrive = resolve)));
    render(<Reveal />);
    fireEvent.click(card());
    await pass(FILM_GRACE_MS - 100);
    arrive({ meta: { W: 5, H: 7 } });
    await pass(FILM_LIGHTS_MS);
    expect(engine.film.play).toHaveBeenCalledTimes(1);
    await pass(5_000);
    expect(dialog()).toBeInTheDocument();
  });

  it.each<[string, FilmAnswer, () => void]>([
    ["cut when it was on", "cut", () => undefined],
    ["none when it had yet to start", null, () => void loadIntroFilm.mockImplementation(never)],
  ])("answers %s and the page was left", async (_, how, arrange) => {
    arrange();
    const { unmount } = await playing();
    unmount();
    await pass(0);
    expect(answered).toHaveBeenCalledExactlyOnceWith(how);
    expect(onTurn).not.toHaveBeenCalled();
  });

  it("survives being mounted twice, as React does in development", async () => {
    render(<Reveal />, { wrapper: StrictMode });
    await pass(1_000);
    fireEvent.click(card());
    await pass(0);
    expect(dialog()).toBeInTheDocument();
  });
});

describe("while it is on", () => {
  it("has the focus, holds the page and gives both back", async () => {
    await playing();
    expect(dialog()).toHaveFocus();
    expect(dialog()).toHaveAttribute("aria-modal", "true");
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.click(skip());
    await pass(FILM_LANDS_MS);
    expect(card()).toHaveFocus();
    expect(document.body.style.overflow).toBe("");
  });

  it("lets no key but Tab through to the page, until it has landed", async () => {
    const heard: string[] = [];
    const listen = (e: KeyboardEvent) => heard.push(e.key);
    window.addEventListener("keydown", listen);
    const press = () => {
      for (const key of ["ArrowRight", "Escape", "Enter", "Tab"]) {
        fireEvent.keyDown(document.activeElement ?? document.body, { key });
      }
    };
    await playing();
    press();
    await pass(FILM_LANDS_MS - 1);
    press();
    expect(heard).toEqual(["Tab", "Tab"]);
    await pass(1);
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(heard).toContain("ArrowRight");
    window.removeEventListener("keydown", listen);
  });
});

describe("the way down", () => {
  const animate = vi.fn<(frames: Keyframe[], how: KeyframeAnimationOptions) => Animation>();
  const box = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height }) as DOMRect;
  /** What was animated since the film landed, as the last frame of each. */
  const ends = () => animate.mock.calls.map(([frames]) => frames.at(-1));

  beforeEach(() => {
    Element.prototype.animate = animate as unknown as Element["animate"];
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      if (this.getAttribute("role") === "dialog") return box(0, 0, 390, 844);
      // The film's card is 300 wide, at (20, 30) and 440 tall.
      return this.getAttribute("data-testid") === "box" ? box(120, 200, 150, 210) : box(0, 0, 0, 0);
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, "animate");
    vi.restoreAllMocks();
  });

  it("carries the film's card onto the box and lets the engine clear what is round it", async () => {
    await playing();
    animate.mockClear();
    act(() => engine.last().onEnd());
    expect(ends()).toEqual([{ transform: "translate(110px, 180px) scale(0.5)", opacity: 0 }]);
    // The part of the frame that is on the page's card in the end, and that card's corner in it.
    expect(engine.film.leave).toHaveBeenCalledExactlyOnceWith(
      FILM_LANDS_MS,
      { x: 20, y: 40, w: 300, h: 420 },
      24,
    );
    expect(animate.mock.calls[0]?.[1]).toMatchObject({ duration: FILM_LANDS_MS });
  });

  it("only fades when there is no last frame to carry", async () => {
    await playing();
    animate.mockClear();
    act(() => engine.last().onLost());
    expect(ends()).toEqual([{ opacity: 0 }, { opacity: 0 }]);
    expect(engine.film.leave).not.toHaveBeenCalled();
  });

  it("only lets the light clear when the film broke under it: there is no dark to come out of", async () => {
    await lit();
    act(() => engine.last().onLost());
    animate.mockClear();
    await pass(FILM_LIGHTS_MS);
    // Both halves of the light, and neither the black behind the film nor the film.
    expect(ends()).toEqual([{ opacity: 0 }, { opacity: 0 }]);
    const light = dialog()!.querySelector("[aria-hidden].pointer-events-none")!;
    expect(animate.mock.contexts).toEqual([...light.children]);
  });
});
