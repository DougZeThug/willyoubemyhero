// The light on a full-size card, through HoloCard, with a fake GPU behind it. What matters most is
// the other half: whenever the light cannot be on, the card must be exactly the CSS card.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { act, fireEvent, render } from "@testing-library/react";
import { HoloCard } from "./holo-card";
import { rarityStyle } from "@/lib/card-rarity";
import { SECRET_RARITY } from "@/lib/secret-cards";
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

it("gives everything back on unmount", async () => {
  const { unmount } = render(card());
  await settle();
  unmount();
  expect(web.contexts[0].released()).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
