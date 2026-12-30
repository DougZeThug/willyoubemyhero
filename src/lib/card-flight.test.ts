// The card's flight out of its sleeve and back. The browser does the moving, so what is pinned is
// what it is told: one card with the name, the right sleeve on the way home, and a plain change of
// screen wherever a flight is not wanted.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  comeHome,
  flightBetween,
  FLIGHT_NAME,
  flyCard,
  flyToRecap,
  nowShowing,
  takeOff,
} from "./card-flight";
import { setMatchMedia } from "@/test/setup";

const CARD = "/players/0b9f6a52-6f0e-4a3c-9d0a-1f2e3d4c5b6a";
const OTHER = "/players/7c1d2e3f-0a1b-4c2d-8e3f-9a8b7c6d5e4f";

type Box = { top: number; bottom: number };
/** Sleeves on a shelf, each at a place on the glass that a test can move. */
function shelf(places: Record<string, Box>) {
  document.body.innerHTML = `<div data-shelf>${Object.keys(places)
    .map((id) => `<div data-flight="${id}"></div>`)
    .join("")}</div>`;
  for (const [id, box] of Object.entries(places)) {
    sleeve(id).getBoundingClientRect = () => box as DOMRect;
  }
}
const sleeve = (id: string) => document.querySelector<HTMLElement>(`[data-flight="${id}"]`)!;
const named = () =>
  [...document.querySelectorAll<HTMLElement>("[data-flight]")]
    .filter((el) => el.style.viewTransitionName === FLIGHT_NAME)
    .map((el) => el.dataset.flight);

const seen: Box = { top: 100, bottom: 300 };
const below: Box = { top: 5000, bottom: 5200 };
const start = vi.fn();

/** The router's name for the entry somebody is on. */
const onEntry = (key: string | null) =>
  history.replaceState(key === null ? null : { __TSR_key: key }, "");

beforeEach(() => {
  vi.useFakeTimers();
  onEntry("the-vault");
  // jsdom has neither.
  vi.stubGlobal("CSS", { escape: (s: string) => s, supports: () => true });
  window.scrollBy = vi.fn();
  window.scrollTo = vi.fn();
  start.mockImplementation(({ update }: { update: () => void }) => {
    update();
    return { ready: Promise.resolve(), finished: Promise.resolve() };
  });
  Object.assign(document, { startViewTransition: start });
});
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  onEntry(null);
  delete (document as Partial<Document>).startViewTransition;
  document.body.innerHTML = "";
});

describe("which changes of screen have a card in them", () => {
  it.each([
    ["a shelf to a card", "/players", CARD, ["nf-flight"]],
    // The second name is what makes the way home the shorter one (brand.css).
    ["a card to its shelf", CARD, "/players", ["nf-flight", "nf-home"]],
  ])("flies from %s", (_, from, to, types) => {
    expect(flightBetween(from, to)).toEqual(types);
  });

  it.each([
    ["the first screen of a visit", undefined, CARD],
    ["one card to the next", CARD, OTHER],
    ["the pack to the shelf", "/players/pack", "/players"],
    ["the shelf to the market", "/players", "/players/shop"],
  ])("cuts from %s", (_, from, to) => {
    expect(flightBetween(from, to)).toBe(false);
  });

  it("cuts for somebody who asked for less motion, or whose browser cannot", () => {
    setMatchMedia((q) => q.includes("reduce"));
    expect(flightBetween("/players", CARD)).toBe(false);
    setMatchMedia(() => false);
    delete (document as Partial<Document>).startViewTransition;
    expect(flightBetween("/players", CARD)).toBe(false);
  });
});

describe("leaving and coming home", () => {
  it("names only the sleeve the card is leaving", () => {
    shelf({ a: seen, b: seen });
    takeOff("a");
    takeOff("b");
    expect(named()).toEqual(["b"]);
  });

  it("does not fly a card from below the fold", () => {
    shelf({ a: below });
    takeOff("a");
    expect(named()).toEqual([]);
  });

  it("goes back to its own sleeve, drawn for the picture, and lets both go afterwards", () => {
    shelf({ a: seen, b: seen });
    takeOff("a");
    // The shelf is another page's by the time the card comes back to it.
    shelf({ a: seen, b: seen });
    comeHome();
    expect(named()).toEqual(["a"]);
    const drawn = document.querySelector<HTMLElement>("[data-shelf]")!;
    expect(drawn.style.contentVisibility).toBe("visible");
    Object.defineProperty(drawn, "offsetHeight", { value: 1227 });
    vi.advanceTimersByTime(700);
    expect(named()).toEqual([]);
    expect(drawn.style.contentVisibility).toBe("");
    // As tall as it is, or the page under whoever is standing in it is short for a moment.
    expect(drawn.style.containIntrinsicSize).toBe("auto 1227px");
  });

  it("goes back to the last card looked at, after a swipe through three of them", () => {
    shelf({ a: seen, b: seen });
    takeOff("a");
    nowShowing("b");
    shelf({ a: seen, b: seen });
    comeHome();
    expect(named()).toEqual(["b"]);
  });

  it("puts the sleeve back under the thumb that opened it", () => {
    shelf({ a: { top: 400, bottom: 600 } });
    takeOff("a");
    shelf({ a: { top: 520, bottom: 720 } });
    comeHome();
    expect(window.scrollBy).toHaveBeenCalledWith({ top: 120, behavior: "instant" });
  });

  it("hands back the sleeve, for the focus, on the way back and not in a vault opened afresh", () => {
    shelf({ a: { top: 400, bottom: 600 } });
    takeOff("a");
    shelf({ a: { top: 520, bottom: 720 } });
    expect(comeHome()).toBe(sleeve("a"));

    // The dock's own link: the same screen, but not the one the card was picked up from.
    vi.mocked(window.scrollBy).mockClear();
    vi.mocked(window.scrollTo).mockClear();
    onEntry("another-vault");
    expect(comeHome()).toBeNull();
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(window.scrollBy).not.toHaveBeenCalled();
  });

  it("brings a card somebody swiped on to into sight, wherever its sleeve is", () => {
    shelf({ a: seen, b: seen });
    takeOff("a");
    nowShowing("b");
    shelf({ a: seen, b: below });
    const show = vi.fn();
    sleeve("b").scrollIntoView = show;
    expect(comeHome()).toBe(sleeve("b"));
    expect(show).toHaveBeenCalledWith({ block: "center", behavior: "instant" });
  });
});

describe("a card opened in place", () => {
  it("opens and shuts whether or not anything can fly", () => {
    const update = vi.fn();
    delete (document as Partial<Document>).startViewTransition;
    flyCard("a", "open", update);
    expect(update).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  it("still opens and shuts where the browser has flights but not kinds of them", () => {
    // Safari 18.0 takes a function and nothing else, and throws before the update has run.
    vi.stubGlobal("CSS", { escape: (s: string) => s, supports: () => false });
    start.mockImplementation((update: unknown) => {
      if (typeof update !== "function") throw new TypeError("not a function");
    });
    shelf({ a: seen });
    const update = vi.fn();
    flyCard("a", "open", update);
    flyCard("a", "close", update);
    expect(update).toHaveBeenCalledTimes(2);
    expect(named()).toEqual([]);
  });

  it("hands the name from the sleeve to the viewer, and back again", () => {
    shelf({ a: seen, b: seen });
    let during: (string | undefined)[] = [];
    flyCard("a", "open", () => (during = named()));
    // Before the change the sleeve wears it. After, only the viewer may.
    expect(during).toEqual(["a"]);
    expect(named()).toEqual([]);
    flyCard("b", "close", () => {});
    expect(named()).toEqual(["b"]);
    expect(start.mock.calls.map(([{ types }]) => types)).toEqual([
      ["nf-flight"],
      ["nf-flight", "nf-home", "nf-over-page"],
    ]);
  });
});

describe("off the stand and into the recap", () => {
  const stand = '<div data-stand-card=""></div>';
  const fan = (count: number) => () => {
    document.body.innerHTML = Array.from(
      { length: count },
      (_, i) => `<button class="nf-roll-card"><div id="p${i}"></div></button>`,
    ).join("");
  };
  /** The names in the fan as the browser takes its picture of it, which is before they go. */
  const pictured = () =>
    [...document.querySelectorAll<HTMLElement>(".nf-roll-card > div")].map(
      (el) => el.style.viewTransitionName,
    );
  /** Holds the flight in the air until it is told otherwise. */
  function inTheAir() {
    let land: () => void = () => undefined;
    start.mockImplementation(({ update }: { update: () => void }) => {
      update();
      return { ready: Promise.resolve(), finished: new Promise<void>((r) => (land = r)) };
    });
    return () => land();
  }
  const onTheStand = () => {
    document.body.innerHTML = stand;
    const card = document.querySelector<HTMLElement>("[data-stand-card]")!;
    card.getBoundingClientRect = () => seen as DOMRect;
    return card;
  };

  it("flies the last card to its place behind the middle one, and lets the names go", async () => {
    const land = inTheAir();
    const card = onTheStand();
    flyToRecap(fan(3));
    expect(card.style.viewTransitionName).toBe(FLIGHT_NAME);
    expect(start.mock.lastCall?.[0]).toMatchObject({ types: ["nf-recap"] });
    expect(pictured()).toEqual(["", "nf-over", FLIGHT_NAME]);
    land();
    await vi.advanceTimersByTimeAsync(0);
    expect(pictured()).toEqual(["", "", ""]);
  });

  it("takes the card that lies there, not the one still sliding off over it", () => {
    inTheAir();
    onTheStand();
    document.body.insertAdjacentHTML("afterbegin", `<div inert="">${stand}</div>`);
    const [going, card] = document.querySelectorAll<HTMLElement>("[data-stand-card]");
    going!.getBoundingClientRect = () => seen as DOMRect;
    flyToRecap(fan(3));
    expect(going!.style.viewTransitionName).toBeFalsy();
    expect(card!.style.viewTransitionName).toBe(FLIGHT_NAME);
  });

  it("has nothing in front of the last card where they lie side by side", () => {
    inTheAir();
    onTheStand();
    flyToRecap(fan(5));
    expect(pictured()).toEqual(["", "", "", "", FLIGHT_NAME]);
  });

  it("only changes the screen without a card on the stand, or for less motion", () => {
    const update = vi.fn();
    flyToRecap(update);
    onTheStand();
    setMatchMedia((q) => q.includes("reduce"));
    flyToRecap(update);
    setMatchMedia(() => false);
    expect(update).toHaveBeenCalledTimes(2);
    expect(start).not.toHaveBeenCalled();
  });
});
