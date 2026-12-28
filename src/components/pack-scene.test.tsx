// Which pack is on the screen. There are two of them and there must only ever look to be one: it is
// always there while it is sealed, it always opens, and it is dealt and handed over once.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PackScene } from "./pack-scene";
import { FOIL_AT } from "@/lib/foil-ceremony";
import type { ImageUrlSet } from "@/lib/media";
import { CEREMONY_MS } from "@/lib/pack-ceremony";
import { setMatchMedia } from "@/test/setup";
import { installFakeFoil, motionSwitch, PACK_BOX, stages, stallPictures } from "@/test/fake-foil";
import { settle } from "@/test/fake-webgl";

vi.mock("@/lib/foil-pack", () => import("@/test/fake-foil"));
/** Whether the wrapper's own picture is here. jsdom never loads one. */
const print = vi.hoisted(() => ({ here: true }));
vi.mock("@/hooks/use-print-settled", () => ({ usePrintSettled: () => print.here }));
vi.mock("@/lib/card-sfx", () => ({ cue: vi.fn(), playTearTick: vi.fn() }));

const art = (url: string): ImageUrlSet => ({ thumb: url, medium: url, large: url });
const NAME = "Tear the pack open";

type Props = React.ComponentProps<typeof PackScene>;
function renderScene(over: Partial<Props> = {}) {
  const onTear = vi.fn(() => true);
  const onDone = vi.fn();
  const ui = (more: Partial<Props> = {}) => (
    <PackScene
      seed="day:me"
      wrapUrl="/foil.webp"
      backUrl={art("/back.webp?token=a")}
      packSize={3}
      year="2026"
      slots={3}
      ready
      onTear={onTear}
      onDone={onDone}
      {...over}
      {...more}
    />
  );
  const view = render(ui());
  return { ...view, onTear, onDone, update: (more: Partial<Props>) => view.rerender(ui(more)) };
}

const pack = () => screen.getByRole("button", { name: NAME });
/** Which pack somebody would be touching. */
const onScreen = () => (pack().closest('[data-testid="foil-pack"]') ? "foil" : "plain");
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const openIt = () => fireEvent.keyDown(pack(), { key: "Enter" });
const LONGEST = Math.max(CEREMONY_MS, FOIL_AT.done) + 1000;

/** Every number of packs the page has had, sampled at each change to it. */
function countPacks(root: HTMLElement) {
  const seen = new Set<number>();
  const count = () => seen.add(root.querySelectorAll(`[aria-label="${NAME}"]`).length);
  count();
  const watcher = new MutationObserver(count);
  watcher.observe(root, { subtree: true, childList: true, attributes: true });
  return { seen, stop: () => watcher.disconnect() };
}

let restore: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  restore = installFakeFoil();
  print.here = true;
});
afterEach(() => {
  restore();
  vi.useRealTimers();
});

describe("with a picture and WebGL2", () => {
  it("shows the plain pack at once, then the foil, and never both or neither", async () => {
    const { container } = renderScene();
    const packs = countPacks(container);
    expect(onScreen()).toBe("plain");
    await settle(50);
    expect(onScreen()).toBe("foil");
    expect(container.querySelector('[role="button"]')).toBeNull();
    expect(packs.seen).toEqual(new Set([1]));
    packs.stop();
  });

  it("opens the foil: dealt once, handed over once", async () => {
    const { onTear, onDone } = renderScene();
    await settle(50);
    openIt();
    await pass(LONGEST);
    expect(onTear).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone.mock.calls[0][0].cards).toHaveLength(3);
    expect(screen.queryByRole("button", { name: NAME })).toBeNull();
  });

  it("goes back to the plain pack if the foil is lost while sealed, and that one opens", async () => {
    const { container, onTear, onDone } = renderScene();
    await settle(50);
    const packs = countPacks(container);
    act(() => void stages[0].canvas.dispatchEvent(new Event("webglcontextlost")));
    expect(onScreen()).toBe("plain");
    await settle(50);
    expect(onScreen()).toBe("plain");
    expect(packs.seen).toEqual(new Set([1]));
    packs.stop();
    openIt();
    await pass(LONGEST);
    expect(onTear).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("ends a torn foil with its cards when it is lost, without a second pack", async () => {
    const { onTear, onDone } = renderScene();
    await settle(50);
    openIt();
    await pass(300);
    stages[0].breaks = true;
    await pass(LONGEST);
    expect(onTear).toHaveBeenCalledTimes(1);
    expect(onDone.mock.calls).toEqual([[null]]);
    expect(screen.queryByRole("button", { name: NAME })).toBeNull();
  });

  it("stays the foil while the back of its cards is signed again", async () => {
    const { container, update } = renderScene();
    await settle(50);
    const packs = countPacks(container);
    update({ backUrl: art("/back.webp?token=b") });
    await settle(50);
    expect(onScreen()).toBe("foil");
    expect(stages).toHaveLength(1);
    expect(packs.seen).toEqual(new Set([1]));
    packs.stop();
  });

  it("waits behind the plain pack again when the day turns", async () => {
    const { container, update } = renderScene();
    await settle(50);
    const packs = countPacks(container);
    update({ seed: "day2:me" });
    expect(onScreen()).toBe("plain");
    await settle(50);
    expect(onScreen()).toBe("foil");
    expect(stages.map((s) => s.stopped)).toEqual([true, false]);
    expect(packs.seen).toEqual(new Set([1]));
    packs.stop();
  });
});

// A foil that starts again has nothing on its canvas until its picture is read, however well the
// last one had drawn, and a pack nobody can see is a pack nobody can tear.
describe("a foil that starts again", () => {
  type View = ReturnType<typeof renderScene>;
  const ways: [string, () => (view: View) => void][] = [
    [
      "the wrapper changed and changed back",
      () => (view) => {
        view.update({ wrapUrl: "/other.webp" });
        view.update({});
      },
    ],
    [
      "motion was turned off and on again",
      () => {
        const motion = motionSwitch();
        return () => {
          act(() => motion.reduce());
          act(() => motion.restore());
        };
      },
    ],
    [
      "the day turned and turned back",
      () => (view) => {
        view.update({ seed: "day2:me" });
        view.update({});
      },
    ],
  ];

  it.each(ways)("waits behind the plain pack until it has drawn, when %s", async (_, arrange) => {
    const startAgain = arrange();
    const view = renderScene();
    await settle(50);
    expect(onScreen()).toBe("foil");
    stallPictures();
    startAgain(view);
    await settle(1000);
    expect(onScreen()).toBe("plain");
    expect(screen.getByTestId("foil-pack")).toHaveClass("invisible");
    openIt();
    await pass(LONGEST);
    expect(view.onTear).toHaveBeenCalledTimes(1);
    expect(view.onDone).toHaveBeenCalledTimes(1);
  });

  it.each(ways)("takes over again once it has, when %s", async (_, arrange) => {
    const startAgain = arrange();
    const view = renderScene();
    await settle(50);
    startAgain(view);
    expect(onScreen()).toBe("plain");
    await settle(50);
    expect(onScreen()).toBe("foil");
  });
});

describe("everywhere else", () => {
  const cases: [string, () => Partial<Props>][] = [
    [
      "motion is reduced",
      () => {
        setMatchMedia((q) => q.includes("reduce"));
        return {};
      },
    ],
    [
      "there is no WebGL2",
      () => {
        restore();
        restore = installFakeFoil({ webgl: false });
        return {};
      },
    ],
    [
      "the picture cannot be read",
      () => {
        restore();
        restore = installFakeFoil({ readable: false });
        return {};
      },
    ],
  ];

  it.each(cases)("is the plain pack when %s, and it opens", async (_, arrange) => {
    const { container, onTear, onDone } = renderScene(arrange());
    const first = pack();
    await settle(200);
    expect(onScreen()).toBe("plain");
    // The same element all along: nothing blinked, and a thumb on it was never let go of.
    expect(pack()).toBe(first);
    expect(container.querySelector('[data-testid="foil-pack"]')).toBeNull();
    openIt();
    await pass(LONGEST);
    expect(onTear).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("does not start the plain pack again when the back of its cards arrives", async () => {
    restore();
    restore = installFakeFoil({ webgl: false });
    const { update } = renderScene({ backUrl: null });
    const first = pack();
    update({ backUrl: art("/back.webp") });
    await settle(200);
    expect(pack()).toBe(first);
  });
});

// The wrapper is the game's own, so an event that never uploaded a back opens the same foil.
describe("a pack whose cards have no picture on their back", () => {
  it("is still foil, and its cards wear the game's own back", async () => {
    const { container, onDone } = renderScene({ backUrl: null });
    await settle(50);
    expect(onScreen()).toBe("foil");
    openIt();
    await pass(300);
    expect(container.querySelectorAll('[data-testid="opening-card"]')).toHaveLength(3);
    await pass(LONGEST);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

// The seam is a gesture nobody is told twice, and a gesture is the one thing a switch, a keyboard
// or an unsteady hand cannot do.
describe("the button under the pack", () => {
  const tearOpen = () => screen.getByRole("button", { name: "Tear open" });

  it("opens the foil once it is the pack", async () => {
    const { onTear, onDone } = renderScene();
    await settle(50);
    fireEvent.click(tearOpen());
    expect(onTear).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: NAME })).toBeNull();
    await pass(LONGEST);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("opens the plain pack before the foil is ready", async () => {
    const { onTear, onDone } = renderScene();
    fireEvent.click(tearOpen());
    await pass(LONGEST);
    expect(onTear).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("cannot be pressed again once the pack is torn, and leaves its place empty", async () => {
    const { onTear } = renderScene();
    await settle(50);
    const button = tearOpen();
    fireEvent.click(button);
    expect(button.closest(".nf-pack-foot")).toHaveClass("invisible");
    fireEvent.click(button);
    await pass(LONGEST);
    expect(onTear).toHaveBeenCalledTimes(1);
  });
});

describe("a hand that is quicker than the foil", () => {
  const at = (share: number) => ({
    pointerId: 1,
    clientX: PACK_BOX.left + share * PACK_BOX.width,
    clientY: 240,
  });

  it("is not swapped from under a finger, only once it has lifted", async () => {
    renderScene();
    fireEvent.pointerDown(pack(), at(0.1));
    fireEvent.pointerMove(pack(), at(0.3));
    await settle(1000);
    expect(stages[0].frames).toBeGreaterThan(0);
    expect(onScreen()).toBe("plain");
    fireEvent.pointerUp(pack(), at(0.3));
    expect(onScreen()).toBe("plain");
    await pass(400);
    expect(onScreen()).toBe("foil");
  });

  it("waits for the second finger too", async () => {
    renderScene();
    fireEvent.pointerDown(pack(), { ...at(0.1), pointerId: 1 });
    fireEvent.pointerDown(pack(), { ...at(0.2), pointerId: 2 });
    await settle(50);
    fireEvent.pointerUp(pack(), { ...at(0.1), pointerId: 1 });
    await pass(1000);
    expect(onScreen()).toBe("plain");
    fireEvent.pointerCancel(pack(), { ...at(0.2), pointerId: 2 });
    await pass(400);
    expect(onScreen()).toBe("foil");
  });

  it("opens the plain pack to its end, and the foil never shows", async () => {
    const { container, onTear, onDone } = renderScene();
    fireEvent.pointerDown(pack(), at(0.1));
    await settle(50);
    fireEvent.pointerMove(pack(), at(0.9));
    expect(onTear).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="foil-pack"]')).toBeNull();
    expect(stages[0].stopped).toBe(true);
    fireEvent.pointerUp(window, at(0.9));
    await pass(CEREMONY_MS - 200);
    expect(onDone).not.toHaveBeenCalled();
    expect(container.querySelectorAll('[data-testid="opening-card"]')).toHaveLength(3);
    await pass(1000);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onTear).toHaveBeenCalledTimes(1);
  });

  it("keeps the foil coming when the plain pack had nothing to deal", async () => {
    const onTear = vi.fn(() => false);
    renderScene({ onTear });
    openIt();
    await settle(50);
    expect(onScreen()).toBe("foil");
    onTear.mockReturnValue(true);
    openIt();
    expect(onTear).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: NAME })).toBeNull();
  });

  it("hands the keyboard over with the pack", async () => {
    renderScene();
    act(() => pack().focus());
    await settle(50);
    expect(onScreen()).toBe("foil");
    expect(pack()).toHaveFocus();
  });

  it("takes no focus that was not there", async () => {
    renderScene();
    act(() => pack().focus());
    act(() => pack().blur());
    await settle(50);
    expect(onScreen()).toBe("foil");
    expect(pack()).not.toHaveFocus();
  });
});

describe("less motion, asked for on the way", () => {
  it("puts the plain pack back while it is sealed", async () => {
    const motion = motionSwitch();
    renderScene();
    await settle(50);
    act(() => motion.reduce());
    expect(onScreen()).toBe("plain");
    expect(screen.queryByTestId("foil-pack")).toBeNull();
  });

  it("ends a torn one with its cards, and deals no other", async () => {
    const motion = motionSwitch();
    const { onTear, onDone } = renderScene();
    await settle(50);
    openIt();
    await pass(300);
    act(() => motion.reduce());
    await pass(LONGEST);
    expect(onDone.mock.calls).toEqual([[null]]);
    expect(onTear).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: NAME })).toBeNull();
  });
});

// The seam and the button used to be there before the pack was, and before there was a pack to
// deal: a quick thumb on either got nothing, and no word about it.
describe("a pack that is not ready", () => {
  const getting = () => screen.getByRole("button", { name: "Getting your pack…" });
  const grips = (root: HTMLElement) => root.querySelectorAll(".nf-grip").length;

  /** Everything a hand could try on it, on whichever pack is on the screen. */
  function tryIt(root: HTMLElement) {
    fireEvent.click(getting());
    for (const el of root.querySelectorAll(".nf-pack-here, .nf-pack-here *")) {
      fireEvent.keyDown(el, { key: "Enter" });
      fireEvent.pointerDown(el, { pointerId: 1, clientX: PACK_BOX.left + 10, clientY: 240 });
      fireEvent.pointerMove(el, { pointerId: 1, clientX: PACK_BOX.left + PACK_BOX.width, clientY: 240 }); // prettier-ignore
      fireEvent.pointerUp(el, { pointerId: 1, clientX: PACK_BOX.left + PACK_BOX.width, clientY: 240 }); // prettier-ignore
    }
  }

  it.each<[string, () => Partial<Props>]>([
    ["there is nothing to deal yet", () => ({ ready: false })],
    [
      "its print has not come",
      () => {
        print.here = false;
        return {};
      },
    ],
  ])("cannot be torn by seam or button while %s", async (_, arrange) => {
    const { container, onTear } = renderScene(arrange());
    expect(screen.queryByRole("button", { name: NAME })).toBeNull();
    expect(getting()).toBeDisabled();
    expect(grips(container)).toBe(0);
    tryIt(container);
    expect(onTear).not.toHaveBeenCalled();
  });

  it("gets its seam and its button together, plain or foil", async () => {
    const { container, update, onTear } = renderScene({ ready: false });
    // The foil has had all the time it needs and is still not to be torn.
    await settle(50);
    expect(screen.queryByRole("button", { name: NAME })).toBeNull();
    expect(grips(container)).toBe(0);
    update({ ready: true });
    expect(onScreen()).toBe("foil");
    expect(grips(container)).toBe(1);
    expect(screen.getByRole("button", { name: "Tear open" })).toBeEnabled();
    openIt();
    expect(onTear).toHaveBeenCalledTimes(1);
  });

  it("keeps the pack's place while its print is on the way", () => {
    print.here = false;
    const { container, update } = renderScene();
    const scene = container.querySelector(".nf-pack-scene");
    expect(scene).toHaveAttribute("data-unprinted");
    expect(container.querySelector(".nf-pack-here")).not.toBeNull();
    print.here = true;
    update({});
    expect(scene).not.toHaveAttribute("data-unprinted");
  });

  it("says why, and asks again where asking again would help", () => {
    const retry = vi.fn();
    const { update } = renderScene({ ready: false, hold: { says: "It's still yours.", retry } });
    expect(screen.getByRole("status")).toHaveTextContent("It's still yours.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    update({ hold: { says: "No signal." } });
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    update({ ready: true, hold: null });
    expect(screen.getByRole("button", { name: "Tear open" })).toBeEnabled();
  });

  it("says when the pack is only being looked at again", () => {
    renderScene({ replay: true });
    fireEvent.click(screen.getByRole("button", { name: "Replay today's pack" }));
    expect(screen.queryByRole("button", { name: "Tear open" })).toBeNull();
  });

  it("does not go back to waiting once it is torn", async () => {
    const { container, update, onDone } = renderScene();
    openIt();
    update({ ready: false });
    expect(container.querySelector(".nf-pack-scene")).not.toHaveAttribute("data-unprinted");
    await pass(LONGEST);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

// The arrow stands half beside the foil, so a finger that went for it landed next to the pack.
describe("the arrow on the seam", () => {
  const hold = (root: HTMLElement) => [
    ...root.querySelectorAll<HTMLElement>('[data-testid="grip-hold"]'),
  ];
  const at = (x: number) => ({ pointerId: 1, clientX: x, clientY: PACK_BOX.top + 40 });

  it.each(["plain", "foil"])("can be pulled itself, on the %s pack", async (which) => {
    const { container, onTear } = renderScene();
    if (which === "foil") await settle(50);
    expect(onScreen()).toBe(which);
    // One, and inside what handles the tear.
    expect(hold(container)).toHaveLength(1);
    const [arrow] = hold(container);
    expect(pack()).toContainElement(arrow);

    // Starting left of the pack's own box, which is where the arrow is painted.
    fireEvent.pointerDown(arrow, at(PACK_BOX.left - 20));
    fireEvent.pointerMove(pack(), at(PACK_BOX.left + 60));
    fireEvent.pointerCancel(pack(), at(PACK_BOX.left + 60));
    expect(onTear).not.toHaveBeenCalled();

    if (which === "plain") await pass(400);
    expect(onScreen()).toBe(which === "plain" ? "foil" : which);
  });

  it("opens the pack once, however often it is tapped", async () => {
    const { container, onTear } = renderScene();
    await settle(50);
    const [arrow] = hold(container);
    for (let i = 0; i < 3; i++) {
      fireEvent.pointerDown(arrow, at(PACK_BOX.left - 10));
      fireEvent.pointerUp(arrow, at(PACK_BOX.left - 10));
    }
    expect(onTear).toHaveBeenCalledTimes(1);
  });

  it("goes with the pack once that is torn", () => {
    const { container } = renderScene();
    openIt();
    expect(hold(container)).toHaveLength(0);
  });
});
