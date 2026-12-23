// The light on a full-size card, through HoloCard, with a fake GPU behind it. What matters most is
// the other half: whenever the light cannot be on, the card must be exactly the CSS card.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { act, fireEvent, render } from "@testing-library/react";
import { HoloCard } from "./holo-card";
import { rarityStyle } from "@/lib/card-rarity";
import { SECRET_RARITY, secretFront } from "@/lib/secret-cards";
import { find } from "@/test/dom";
import { setMatchMedia } from "@/test/setup";
import { installFakeWebGl, settle, type FakeWebGl } from "@/test/fake-webgl";

vi.mock("@/lib/card-sfx", () => ({ playFlip: vi.fn() }));

const CSS_LIGHT = ".holo-foil, .holo-idle, .holo-glare, .holo-sparkle";

type Props = Partial<React.ComponentProps<typeof HoloCard>>;
const card = (props: Props = {}) => (
  <HoloCard
    frontUrl="/alice.webp"
    backUrl={null}
    backContent={<div>stats</div>}
    name="Alice Ace"
    rarity={rarityStyle("champion")}
    edition="gold"
    tilt="hero"
    {...props}
  />
);

let web: FakeWebGl;
const front = (root: HTMLElement) => find(root, ".holo-face");
const light = (root: HTMLElement) => root.querySelector("[data-live] canvas");

beforeEach(() => {
  vi.useFakeTimers();
  web = installFakeWebGl();
});
afterEach(() => {
  web.restore();
  vi.useRealTimers();
});

describe("a card the device can light", () => {
  it("swaps the CSS foil for the canvas and keeps the chrome", async () => {
    const { container } = render(card());
    expect(front(container).querySelector(".holo-foil")).not.toBeNull();
    await settle();
    expect(light(front(container))).not.toBeNull();
    expect(front(container).querySelector(CSS_LIGHT)).toBeNull();
    expect(front(container).querySelector(".card-edition")).not.toBeNull();
    expect(front(container).querySelector("img")).not.toBeNull();
    expect(web.contexts[0].draws()).toBeGreaterThan(0);
  });

  it("keeps the foil off the front even while the card is handled", async () => {
    const { container } = render(card());
    await settle();
    const scene = find(container, ".holo-scene");
    scene.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 140 }) as DOMRect;
    fireEvent.pointerMove(scene, { pointerType: "mouse", clientX: 100, clientY: 70 });
    await settle();
    expect(front(container).querySelector(CSS_LIGHT)).toBeNull();
    // The lean reached the light, and as a uniform rather than as a render.
    expect(web.contexts[0].uniforms.uTilt).toEqual([1, 0]);
    expect(web.contexts[0].uniforms.uActive).toBe(1);
  });

  it("keeps a secret's prism edge", async () => {
    const { container } = render(card({ rarity: SECRET_RARITY, edition: "standard" }));
    await settle();
    expect(light(container)).not.toBeNull();
    expect(front(container).querySelector(".holo-prism-edge")).not.toBeNull();
  });

  it("holds the foil under the light until the fade is over", async () => {
    const { container } = render(card());
    await settle(50);
    expect(light(container)).not.toBeNull();
    expect(front(container).querySelector(".holo-foil")).not.toBeNull();
    await settle(400);
    expect(front(container).querySelector(".holo-foil")).toBeNull();
  });

  it("reads the medium file of a set, with CORS, and leaves the visible image alone", async () => {
    const set = { thumb: "/t.webp", medium: "/m.webp", large: "/l.webp" };
    const { container } = render(card({ frontUrl: set }));
    await settle();
    const [copy] = web.decode.mock.calls[0];
    expect(copy.getAttribute("src")).toBe("/m.webp");
    expect(copy.crossOrigin).toBe("anonymous");
    expect(front(container).querySelector("img")).not.toHaveAttribute("crossorigin");
  });
});

describe("a card it cannot", () => {
  const plain = (props: Props = {}) => {
    web.restore();
    const { container, unmount } = render(card(props));
    const html = front(container).innerHTML;
    unmount();
    web = installFakeWebGl();
    return html;
  };

  it("is the same DOM with no WebGL2", async () => {
    const before = plain();
    web.restore();
    web = installFakeWebGl({ supported: false });
    const { container } = render(card());
    await settle();
    expect(front(container).innerHTML).toBe(before);
    expect(front(container).querySelector(".holo-foil")).not.toBeNull();
  });

  it("is the same DOM when the art refuses CORS", async () => {
    const before = plain();
    web.decode.mockImplementation((img) =>
      img.crossOrigin ? Promise.reject(new Error("CORS")) : Promise.resolve(),
    );
    const { container } = render(card());
    await settle();
    expect(front(container).innerHTML).toBe(before);
  });

  it("goes back to the same DOM when the context is lost", async () => {
    const before = plain();
    const { container } = render(card());
    await settle();
    act(() => {
      web.contexts[0].canvas.dispatchEvent(new Event("webglcontextlost"));
    });
    expect(front(container).innerHTML).toBe(before);
  });

  it("lights up again after a lost context, and gives up on a GPU that keeps losing it", async () => {
    const { container } = render(card());
    await settle();
    for (let tries = 1; tries <= 4; tries++) {
      expect(web.contexts).toHaveLength(tries);
      expect(light(container)).not.toBeNull();
      act(() => {
        web.contexts[tries - 1].canvas.dispatchEvent(new Event("webglcontextlost"));
      });
      expect(light(container)).toBeNull();
      await settle(1500);
    }
    expect(web.contexts).toHaveLength(4);
    expect(front(container).querySelector(".holo-foil")).not.toBeNull();
  });

  it("puts the light out when reduced motion is switched on mid-session", async () => {
    let reduced = false;
    let changed: () => void = () => undefined;
    setMatchMedia((q) => reduced && q.includes("reduce"));
    const real = window.matchMedia;
    window.matchMedia = (q) =>
      Object.assign(real(q), {
        addEventListener: (_: string, listener: () => void) => {
          if (q.includes("reduce")) changed = listener;
        },
      });
    const { container } = render(card());
    await settle();
    expect(light(container)).not.toBeNull();
    reduced = true;
    act(() => changed());
    expect(container.querySelector("canvas")).toBeNull();
    expect(front(container).querySelector(".holo-foil")).not.toBeNull();
  });

  it("never asks for a context for a grid card, reduced motion, or a card with no art", async () => {
    const { container: grid } = render(card({ tilt: "calm" }));
    const { container: empty } = render(card({ frontUrl: null }));
    setMatchMedia((q) => q.includes("reduce"));
    const { container: still } = render(card());
    await settle();
    for (const c of [grid, empty, still]) {
      expect(c.querySelector("canvas")).toBeNull();
      expect(front(c).querySelector(".holo-foil")).not.toBeNull();
    }
    expect(web.contexts).toHaveLength(0);
  });
});

describe("when the art changes", () => {
  it("hides the old light in the same render, and waits for both copies of the new art", async () => {
    const { container, rerender } = render(card());
    await settle();

    let showNew: () => void = () => undefined;
    web.decode.mockImplementation((img) =>
      img.crossOrigin ? Promise.resolve() : new Promise((resolve) => (showNew = resolve)),
    );
    rerender(card({ frontUrl: "/bob.webp" }));
    expect(container.querySelector("canvas")).toBeNull();
    expect(front(container).querySelector(".holo-foil")).not.toBeNull();

    // Uploaded, but the browser is still painting Alice.
    await settle();
    expect(web.contexts[0].uploads()).toBe(2);
    expect(container.querySelector("canvas")).toBeNull();

    showNew();
    await settle();
    expect(light(container)).not.toBeNull();
    expect(web.contexts).toHaveLength(1);
  });

  it("does not relight the first card with the second one's art on a quick step back", async () => {
    const { container, rerender } = render(card());
    await settle();
    rerender(card({ frontUrl: "/bob.webp" }));
    await settle(0);
    rerender(card());
    expect(container.querySelector("canvas")).toBeNull();
    await settle();
    expect(light(container)).not.toBeNull();
    const last = web.decode.mock.calls.filter(([img]) => img.crossOrigin).at(-1);
    expect(last?.[0].getAttribute("src")).toBe("/alice.webp");
  });

  it("does not hand a re-run effect a context that was already killed", async () => {
    const { container } = render(<StrictMode>{card()}</StrictMode>);
    await settle();
    const canvas = light(container);
    expect(canvas).not.toBeNull();
    expect(web.contexts.find((c) => c.canvas === canvas)?.released()).toBe(false);
  });
});

describe("when nobody can be looking at the front", () => {
  it("goes out and stops drawing while magnified, and comes back after", async () => {
    const { container, rerender } = render(card());
    await settle();
    rerender(card({ interactive: false }));
    expect(light(container)).toBeNull();
    // Still mounted, so it has something to fade; the foil is what shows now.
    expect(container.querySelector("canvas")).not.toBeNull();
    expect(front(container).querySelector(".holo-foil")).not.toBeNull();
    const drawn = web.contexts[0].draws();
    await settle();
    expect(web.contexts[0].draws()).toBe(drawn);

    rerender(card());
    await settle();
    expect(light(container)).not.toBeNull();
    expect(web.contexts).toHaveLength(1);
  });

  it("takes no context at all for a card that has never been interactive", async () => {
    render(card({ interactive: false }));
    await settle();
    expect(web.contexts).toHaveLength(0);
  });

  it("stops drawing once the card is turned over", async () => {
    const { rerender } = render(card({ flipped: false }));
    await settle();
    rerender(card({ flipped: true }));
    const drawn = web.contexts[0].draws();
    await settle();
    expect(web.contexts[0].draws()).toBe(drawn);
    rerender(card({ flipped: false }));
    await settle();
    expect(web.contexts[0].draws()).toBeGreaterThan(drawn);
  });
});

describe("depth", () => {
  const LAYERS = { maps: "/alice.maps.webp", backdrop: "/alice.backdrop.webp" };
  const sizes = (who: string) => ({ thumb: `/${who}-t`, medium: `/${who}-m`, large: `/${who}-l` });
  const alice = { ...sizes("alice"), layers: LAYERS };
  const deep = (root: HTMLElement) => root.querySelector(".card-light[data-layered]");
  /** Every picture fetched for the canvas, in order. */
  const fetched = () =>
    web.decode.mock.calls
      .filter(([img]) => img.crossOrigin === "anonymous")
      .map(([img]) => img.getAttribute("src"));
  const uploaded = () => web.contexts[0].textures.map((t) => t.src);
  /** Which of its candidates the browser chose for the visible <img>. */
  let chosen = "/alice-l";

  beforeEach(() => {
    chosen = "/alice-l";
    vi.spyOn(HTMLImageElement.prototype, "currentSrc", "get").mockImplementation(
      () => new URL(chosen, document.baseURI).href,
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("asks for the layers only once the light is up", async () => {
    let decoded: () => void = () => undefined;
    web.decode.mockImplementation((img) =>
      img.crossOrigin ? Promise.resolve() : new Promise((resolve) => (decoded = resolve)),
    );
    const { container } = render(card({ frontUrl: alice }));
    await settle();
    expect(fetched()).toEqual(["/alice-m"]);

    decoded();
    await settle(50);
    expect(light(container)).not.toBeNull();
    expect(deep(container)).toBeNull();
    await settle();
    expect(deep(container)).not.toBeNull();
    const sharp = new URL("/alice-l", document.baseURI).href;
    expect(fetched()).toEqual(["/alice-m", LAYERS.maps, LAYERS.backdrop, sharp]);
    expect(web.contexts[0].uniforms.uShow).toBe(1);
  });

  it("does not download the art again when the <img> shows that very file", async () => {
    chosen = "/alice-m";
    const { container } = render(card({ frontUrl: alice }));
    await settle();
    expect(deep(container)).not.toBeNull();
    expect(fetched()).toEqual(["/alice-m", LAYERS.maps, LAYERS.backdrop]);
    expect(web.contexts[0].uniforms.uSharp).toBe(0);
  });

  it("waits for a card to finish turning to its front", async () => {
    const { container, rerender } = render(card({ frontUrl: alice, faceDown: true, flipMs: 700 }));
    await settle();
    expect(fetched()).toEqual(["/alice-m"]);
    rerender(card({ frontUrl: alice, faceDown: true, flipMs: 700, flipped: true }));
    await settle(650);
    expect(fetched()).toEqual(["/alice-m"]);
    // Two: the first ends with the turn, and the load starts from the commit after it.
    await settle();
    await settle();
    expect(deep(container)).not.toBeNull();
  });

  it("keeps the depth through a flip and a magnify, without loading it again", async () => {
    const { container, rerender } = render(card({ frontUrl: alice }));
    await settle();
    const loads = fetched().length;
    rerender(card({ frontUrl: alice, flipped: true }));
    await settle();
    rerender(card({ frontUrl: alice }));
    await settle();
    rerender(card({ frontUrl: alice, interactive: false }));
    await settle();
    rerender(card({ frontUrl: alice }));
    await settle();
    expect(deep(container)).not.toBeNull();
    expect(fetched()).toHaveLength(loads);
  });

  it("switches on for urls that arrive later, without the light going out", async () => {
    const { container, rerender } = render(card({ frontUrl: sizes("alice") }));
    await settle();
    const canvas = light(container);
    expect(deep(container)).toBeNull();

    rerender(card({ frontUrl: alice }));
    expect(light(container)).toBe(canvas);
    expect(front(container).querySelector(".holo-foil")).toBeNull();
    await settle();
    expect(light(container)).toBe(canvas);
    expect(deep(container)).not.toBeNull();
    // One upload of the art. A second would mean the light had been put up again.
    expect(uploaded().filter((src) => src === "/alice-m")).toHaveLength(1);
  });

  it("keeps the depth it has when the same art's urls go away", async () => {
    const { container, rerender } = render(card({ frontUrl: alice }));
    await settle();
    rerender(card({ frontUrl: sizes("alice") }));
    await settle();
    expect(deep(container)).not.toBeNull();
    expect(web.contexts[0].uniforms.uShow).toBe(1);
  });

  it("takes new layers for the same art", async () => {
    const { container, rerender } = render(card({ frontUrl: alice }));
    await settle();
    const layers = { maps: "/new.maps.webp", backdrop: "/new.backdrop.webp" };
    rerender(card({ frontUrl: { ...alice, layers } }));
    await settle();
    expect(deep(container)).not.toBeNull();
    expect(uploaded()).toEqual(expect.arrayContaining([layers.maps, layers.backdrop]));
  });

  it("counts as layered all through a replacement in the same light", async () => {
    const { container, rerender } = render(card({ frontUrl: alice }));
    await settle();
    const layers = { maps: "/new.maps.webp", backdrop: "/new.backdrop.webp" };
    rerender(card({ frontUrl: { ...alice, layers } }));
    // Frame by frame: the gap was the few between handing the files over and drawing them.
    for (let frame = 0; frame < 20; frame++) {
      await settle(16);
      expect(deep(container)).not.toBeNull();
    }
    expect(uploaded()).toEqual(expect.arrayContaining([layers.maps, layers.backdrop]));
  });

  it("does not count as layered in a new light until its own depth is drawn", async () => {
    const { container, rerender } = render(card({ frontUrl: alice }));
    await settle();
    const layers = { maps: "/bob.maps.webp", backdrop: "/bob.backdrop.webp" };
    rerender(card({ frontUrl: { ...sizes("bob"), layers } }));
    await settle(50);
    expect(light(container)).not.toBeNull();
    expect(deep(container)).toBeNull();
    await settle();
    expect(deep(container)).not.toBeNull();
  });

  it("does not load a secret again when a render builds an equal front", async () => {
    chosen = "/gary.webp";
    const gary = { artUrl: "/gary.webp", layers: LAYERS };
    const { container, rerender } = render(card({ frontUrl: secretFront(gary) }));
    await settle();
    const canvas = light(container);
    expect(deep(container)).not.toBeNull();
    // The art once, for the light, and its two layers. No sharper copy: there is one file.
    expect(fetched()).toEqual(["/gary.webp", LAYERS.maps, LAYERS.backdrop]);

    rerender(card({ frontUrl: secretFront({ ...gary, layers: { ...LAYERS } }) }));
    await settle();
    expect(light(container)).toBe(canvas);
    expect(fetched()).toHaveLength(3);
    // And the visible picture is the one url preloadCard warmed.
    const img = front(container).querySelector("img");
    expect(img).toHaveAttribute("src", "/gary.webp");
    expect(img).toHaveAttribute("srcset", "/gary.webp 1200w");
  });

  it("never puts one card's depth on the next one's art", async () => {
    let mapsArrive: () => void = () => undefined;
    web.decode.mockImplementation((img) =>
      img.getAttribute("src") === LAYERS.maps
        ? new Promise((resolve) => (mapsArrive = resolve))
        : Promise.resolve(),
    );
    const { container, rerender } = render(card({ frontUrl: alice }));
    await settle();
    rerender(card({ frontUrl: sizes("bob") }));
    mapsArrive();
    await settle();
    expect(light(container)).not.toBeNull();
    expect(deep(container)).toBeNull();
    expect(uploaded()).toEqual(["/alice-m", "/bob-m"]);
    expect(web.contexts[0].uniforms.uShow).toBe(0);
  });

  it("puts the depth back on a card stepped away from and back to", async () => {
    const { container, rerender } = render(card({ frontUrl: alice }));
    await settle();
    rerender(card({ frontUrl: sizes("bob") }));
    await settle();
    expect(deep(container)).toBeNull();
    rerender(card({ frontUrl: alice }));
    expect(deep(container)).toBeNull();
    await settle();
    expect(deep(container)).not.toBeNull();
    expect(web.contexts[0].uniforms.uShow).toBe(1);
  });

  it.each([LAYERS.maps, LAYERS.backdrop])("keeps the flat light when %s fails", async (broken) => {
    web.decode.mockImplementation((img) =>
      img.getAttribute("src") === broken ? Promise.reject(new Error("404")) : Promise.resolve(),
    );
    const { container } = render(card({ frontUrl: alice }));
    await settle();
    expect(light(container)).not.toBeNull();
    expect(deep(container)).toBeNull();
    expect(uploaded()).toEqual(["/alice-m"]);
  });

  it("comes back after a lost context", async () => {
    const { container } = render(card({ frontUrl: alice }));
    await settle();
    act(() => {
      web.contexts[0].canvas.dispatchEvent(new Event("webglcontextlost"));
    });
    expect(deep(container)).toBeNull();
    await settle(1500);
    await settle();
    expect(web.contexts).toHaveLength(2);
    expect(deep(container)).not.toBeNull();
    expect(web.contexts[1].uniforms.uShow).toBe(1);
  });

  /** A deep card held at a lean, and how many frames a change to its props draws. */
  async function framesDrawnBy(change: Props) {
    const still = { frontUrl: alice, rarity: rarityStyle("base") };
    const { container, rerender } = render(card(still));
    await settle();
    const scene = find(container, ".holo-scene");
    scene.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 140 }) as DOMRect;
    fireEvent.pointerMove(scene, { pointerType: "mouse", clientX: 100, clientY: 70 });
    await settle();
    expect(web.contexts[0].uniforms.uTilt).toEqual([1, 0]);
    const before = web.contexts[0].draws();
    rerender(card({ ...still, ...change }));
    await settle();
    return web.contexts[0].draws() - before;
  }

  it("leaves the canvas square on when the card is magnified, in one frame", async () => {
    expect(await framesDrawnBy({ interactive: false })).toBe(1);
    expect(web.contexts[0].uniforms.uTilt).toEqual([0, 0]);
  });

  it("draws no such frame when the card is turned over", async () => {
    expect(await framesDrawnBy({ flipped: true })).toBe(0);
    expect(web.contexts[0].uniforms.uTilt).toEqual([1, 0]);
  });
});

it("gives everything back on unmount", async () => {
  const { unmount } = render(card());
  await settle();
  unmount();
  expect(web.contexts[0].released()).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
