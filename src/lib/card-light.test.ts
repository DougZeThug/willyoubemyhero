// The light's arithmetic, and the engine's one promise: it draws while something moves and at no
// other time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  backingSize,
  cardLook,
  coverCrop,
  createCardLight,
  followStep,
  PATTERN_INDEX,
  type CardLightEngine,
  type Follow,
} from "./card-light";
import { FRAG } from "./card-light-shader";
import { rarityStyle, type Rarity } from "./card-rarity";
import { SECRET_RARITY, secretFoil } from "./secret-cards";
import { SECRET_TIER_ORDER } from "./secret-rarity";
import { EDITION_ORDER } from "./card-edition";
import { installFakeWebGl, type FakeWebGl } from "@/test/fake-webgl";

describe("what a card tells the shader", () => {
  it("gives all six foils their own branch, and the shader has each of them", () => {
    const indices = Object.values(PATTERN_INDEX);
    expect(new Set(indices).size).toBe(6);
    for (const i of indices) expect(FRAG).toContain(`uPattern==${i}`);
  });

  it("stamps metal for every finish but standard", () => {
    for (const edition of EDITION_ORDER) {
      const { metal } = cardLook(rarityStyle("base"), edition);
      expect(metal, edition).toBe(edition === "standard" ? 0 : 1);
    }
  });

  it("has no nameplate to stamp on a secret", () => {
    expect(cardLook(SECRET_RARITY, "standard").plate).toBe(0);
    expect(cardLook(rarityStyle("champion"), "standard").plate).toBe(1);
  });

  it("counts a secret's level up from common, and leaves every player card at nothing", () => {
    const levels = SECRET_TIER_ORDER.map((t) => cardLook(secretFoil("ember", null, t), "standard").level); // prettier-ignore
    expect(levels).toEqual([4, 3, 2, 1, 0]);
    expect(cardLook(rarityStyle("champion"), "gold").level).toBe(0);
  });

  it("changes nothing but the level between two copies of one secret", () => {
    const { level: _common, ...common } = cardLook(secretFoil("onyx", null, "common"), "standard");
    const { level: _mythic, ...mythic } = cardLook(secretFoil("onyx", null, "mythic"), "standard");
    expect(mythic).toEqual(common);
  });

  it("hands colours over in display space, 0 to 1", () => {
    // Gold: red over green over blue. A failed parse would come out as flat white.
    const [r, g, b] = cardLook(rarityStyle("base"), "gold").metalA;
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
    expect(r).toBeLessThanOrEqual(1);
  });
});

describe("coverCrop", () => {
  const card = { w: 5, h: 7 };
  it("shows all of art that is already card shaped", () => {
    expect(coverCrop({ w: 500, h: 700 }, card)).toEqual([1, 1, 0, 0]);
  });
  it("trims the sides of wide art and the ends of tall art, evenly", () => {
    const [sx, sy, ox, oy] = coverCrop({ w: 1000, h: 700 }, card);
    expect([sx, sy, ox, oy]).toEqual([0.5, 1, 0.25, 0]);
    const tall = coverCrop({ w: 500, h: 1400 }, card);
    expect(tall).toEqual([1, 0.5, 0, 0.25]);
  });
});

describe("backingSize", () => {
  it("stops at two device pixels per pixel, and at 1000 wide", () => {
    expect(backingSize({ w: 300, h: 420 }, 1)).toEqual({ w: 300, h: 420 });
    expect(backingSize({ w: 300, h: 420 }, 3)).toEqual({ w: 600, h: 840 });
    expect(backingSize({ w: 800, h: 1120 }, 2)).toEqual({ w: 1000, h: 1400 });
  });
  it("allows three when asked to, and still stops at 1000 wide", () => {
    expect(backingSize({ w: 300, h: 420 }, 3, 3)).toEqual({ w: 900, h: 1260 });
    expect(backingSize({ w: 400, h: 560 }, 3, 3)).toEqual({ w: 1000, h: 1400 });
  });
});

describe("followStep", () => {
  const still: Follow = {
    at: { x: 1, y: -1, active: 1 },
    speed: { x: 0, y: 0, active: 0 },
    settled: false,
  };
  const rest = { x: 0, y: 0, active: 0 };

  it("comes home without overshooting, lands exactly, and says so", () => {
    let follow = still;
    let steps = 0;
    while (!follow.settled && steps < 200) {
      const next = followStep(follow, rest, 1 / 60);
      expect(next.at.x).toBeLessThanOrEqual(follow.at.x);
      expect(next.at.x).toBeGreaterThanOrEqual(0);
      follow = next;
      steps++;
    }
    expect(follow.at).toEqual(rest);
    expect(steps / 60).toBeLessThan(0.6);
  });

  it("survives one very long frame", () => {
    expect(followStep(still, rest, 5).at).toEqual(rest);
  });
});

describe("the engine", () => {
  let web: FakeWebGl;
  let engine: CardLightEngine;
  const draws = () => web.contexts[0].draws();
  /** Frames drawn over the next `ms`. */
  const drawnIn = (ms: number) => {
    const before = draws();
    vi.advanceTimersByTime(ms);
    return draws() - before;
  };

  function start(rarity = rarityStyle("base")) {
    const made = createCardLight(vi.fn());
    if (!made) throw new Error("expected an engine");
    engine = made;
    engine.setLook(rarity, "standard");
    engine.setArt(new Image());
    engine.mount(document.createElement("div"));
    engine.setRunning(true);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    web = installFakeWebGl();
  });
  afterEach(() => {
    engine.dispose();
    web.restore();
    vi.useRealTimers();
  });

  it("draws the card once and then schedules nothing", () => {
    start();
    expect(drawnIn(1000)).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("draws while the light catches up with a lean, then stops again", () => {
    start();
    vi.advanceTimersByTime(1000);
    engine.lean({ x: 1, y: 0, active: 1 });
    expect(drawnIn(1000)).toBeGreaterThan(5);
    expect(web.contexts[0].uniforms.uTilt).toEqual([1, 0]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("drifts at about 30fps on a tier that idles, and only while nobody holds it", () => {
    start(rarityStyle("champion"));
    vi.advanceTimersByTime(1000);
    const drifting = drawnIn(1000);
    expect(drifting).toBeGreaterThan(20);
    expect(drifting).toBeLessThanOrEqual(34);

    engine.lean({ x: 0.5, y: 0.5, active: 1 });
    vi.advanceTimersByTime(1000);
    expect(drawnIn(1000)).toBe(0);
  });

  it("stops while the document is hidden, and comes back", () => {
    start(rarityStyle("champion"));
    vi.advanceTimersByTime(100);
    web.setHidden(true);
    expect(drawnIn(1000)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    web.setHidden(false);
    expect(drawnIn(1000)).toBeGreaterThan(20);
  });

  it("stops while the card is scrolled off screen, and comes back", () => {
    start(rarityStyle("champion"));
    vi.advanceTimersByTime(100);
    web.setOnScreen(false);
    engine.lean({ x: 1, y: 1, active: 1 });
    expect(drawnIn(1000)).toBe(0);
    web.setOnScreen(true);
    expect(drawnIn(1000)).toBeGreaterThan(0);
  });

  it("refuses art the GPU could only sample as black", () => {
    start();
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(9000);
    expect(engine.setArt(new Image())).toBe(false);
  });

  it("leaves nothing running once disposed, and gives the context back", () => {
    start(rarityStyle("champion"));
    vi.advanceTimersByTime(100);
    engine.dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect(web.contexts[0].released()).toBe(true);
    // Neither the document nor the observers can wake it again.
    web.setHidden(false);
    web.setOnScreen(true);
    expect(drawnIn(1000)).toBe(0);
  });
});

describe("depth", () => {
  let web: FakeWebGl;
  let engine: CardLightEngine;
  const gl = () => web.contexts[0];
  const picture = (src: string) => Object.assign(new Image(), { src });
  const layers = (sharp: string | null = "/sharp") => ({
    maps: picture("/maps"),
    backdrop: picture("/backdrop"),
    sharp: sharp === null ? null : picture(sharp),
  });

  /** A lit card that has drawn its first frame and gone quiet, unless its tier drifts. */
  function start(rarity: Rarity = rarityStyle("base")) {
    const made = createCardLight(vi.fn());
    if (!made) throw new Error("expected an engine");
    engine = made;
    engine.setLook(rarity, "standard");
    engine.setArt(picture("/art"));
    engine.mount(document.createElement("div"));
    engine.setRunning(true);
    vi.advanceTimersByTime(100);
  }
  function deepen() {
    const shown = vi.fn();
    expect(engine.setLayers(layers(), shown)).toBe(true);
    vi.advanceTimersByTime(1000);
    return shown;
  }
  /** Frames that take `ms` each. */
  const frameTime = (ms: number) =>
    vi.stubGlobal("requestAnimationFrame", (draw: FrameRequestCallback) =>
      setTimeout(() => draw(performance.now()), ms),
    );
  /** Keep the card moving under a finger for a second. */
  function handle() {
    for (let i = 0; i < 20; i++) {
      engine.lean({ x: i % 2 ? 0.8 : -0.8, y: 0, active: 1 });
      vi.advanceTimersByTime(50);
    }
  }

  beforeEach(() => {
    vi.useFakeTimers();
    web = installFakeWebGl();
    vi.stubGlobal("devicePixelRatio", 3);
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      clearTimeout(id);
    });
    frameTime(16);
  });
  afterEach(() => {
    engine.dispose();
    web.restore();
    vi.useRealTimers();
  });

  it("stays off, at today's size, for a card without layers", () => {
    start();
    handle();
    expect(gl().uniforms).toMatchObject({ uShow: 0, uDepth: 0 });
    expect(gl().canvas.width).toBe(600);
  });

  it("uploads one picture a frame, eases in, says so once, and then schedules nothing", () => {
    start();
    const shown = vi.fn();
    engine.setLayers(layers(), shown);
    const uploadedAfter = [16, 16, 16].map((ms) => {
      vi.advanceTimersByTime(ms);
      return gl().uploads() - 1;
    });
    expect(uploadedAfter).toEqual([1, 2, 3]);

    vi.advanceTimersByTime(130);
    expect(gl().uniforms.uShow).toBeGreaterThan(0);
    expect(gl().uniforms.uShow).toBeLessThan(1);
    expect(shown).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    expect(gl().uniforms).toMatchObject({ uShow: 1, uDepth: 0.06 });
    expect(shown).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives each picture its own unit, unmipmapped, and only the maps untouched by colour", () => {
    start();
    deepen();
    expect(gl().textures).toEqual([
      { unit: 0, src: "/art", raw: false },
      { unit: 1, src: "/maps", raw: true },
      { unit: 2, src: "/backdrop", raw: false },
      { unit: 3, src: "/sharp", raw: false },
    ]);
    expect(gl().uniforms).toMatchObject({ uHeight: 1, uBack: 2, uSharp: 3 });
    for (const unit of [1, 2, 3]) expect(gl().minFilter(unit)).toBe("LINEAR");
    expect(gl().minFilter(0)).toBe("LINEAR_MIPMAP_LINEAR");
  });

  it("reads the art itself where the <img> is showing the same file", () => {
    start();
    engine.setLayers(layers(null), vi.fn());
    vi.advanceTimersByTime(1000);
    expect(gl().uploads()).toBe(3);
    expect(gl().uniforms).toMatchObject({ uSharp: 0, uShow: 1 });
  });

  it("drops the depth with the art it belonged to, and uploads the next to unit 0", () => {
    start();
    deepen();
    engine.setArt(picture("/next"));
    vi.advanceTimersByTime(1000);
    expect(gl().textures.at(-1)).toMatchObject({ unit: 0, src: "/next" });
    expect(gl().uniforms).toMatchObject({ uShow: 0, uDepth: 0 });
    expect(gl().canvas.width).toBe(600);
  });

  it("abandons layers still on their way when the art changes", () => {
    start();
    const shown = vi.fn();
    engine.setLayers(layers(), shown);
    vi.advanceTimersByTime(16);
    engine.setArt(picture("/next"));
    vi.advanceTimersByTime(1000);
    expect(gl().textures.map((t) => t.src)).toEqual(["/art", "/maps", "/next"]);
    expect(gl().uniforms.uShow).toBe(0);
    expect(shown).not.toHaveBeenCalled();
  });

  it("refuses a layer the GPU could only sample as black", () => {
    start();
    const tooBig = layers();
    Object.defineProperty(tooBig.maps, "naturalWidth", { value: 9000 });
    expect(engine.setLayers(tooBig, vi.fn())).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(gl().uploads()).toBe(1);
    expect(gl().uniforms.uShow).toBe(0);
  });

  it("draws sharper with depth, and steps down once for good when held frames are slow", () => {
    start();
    deepen();
    expect(gl().canvas.width).toBe(900);
    handle();
    expect(gl().canvas.width).toBe(900);

    frameTime(33);
    handle();
    expect(gl().canvas.width).toBe(600);

    frameTime(16);
    handle();
    engine.setArt(picture("/next"));
    deepen();
    expect(gl().canvas.width).toBe(600);
  });

  it("keeps a secret's level on battery saver, and gives it up for good on a phone that crawls", () => {
    start(secretFoil("jade", null, "mythic"));
    deepen();
    expect(gl().uniforms.uLevel).toBe(4);

    // Low power mode draws at 30fps on the fastest phone there is.
    frameTime(33);
    handle();
    handle();
    expect(gl().canvas.width).toBe(600);
    expect(gl().uniforms.uLevel).toBe(4);

    frameTime(50);
    handle();
    expect(gl().uniforms.uLevel).toBe(0);

    frameTime(16);
    engine.setLook(secretFoil("jade", null, "epic"), "standard");
    expect(gl().uniforms.uLevel).toBe(0);
  });

  it("never goes back to the bigger canvas once the level has gone", () => {
    // Held while the depth is still on its way, so only the level is there to give up.
    start(secretFoil("jade", null, "rare"));
    frameTime(50);
    handle();
    expect(gl().uniforms.uLevel).toBe(0);
    frameTime(16);
    deepen();
    expect(gl().canvas.width).toBe(600);
  });

  it("does not hold a slow player card against the secret after it", () => {
    start();
    frameTime(50);
    handle();
    engine.setLook(secretFoil("jade", null, "epic"), "standard");
    expect(gl().uniforms.uLevel).toBe(2);
  });

  it("does not take a few slow frames for a slow phone", () => {
    start();
    deepen();
    for (let burst = 0; burst < 4; burst++) {
      frameTime(33);
      engine.lean({ x: burst % 2 ? 1 : -1, y: 0, active: 1 });
      vi.advanceTimersByTime(33 * 8);
      frameTime(16);
      vi.advanceTimersByTime(33);
      engine.lean({ x: 0, y: 0, active: 1 });
      vi.advanceTimersByTime(100);
    }
    expect(gl().canvas.width).toBe(900);
  });

  it("never steps down for drifting, which is slow on purpose", () => {
    start(secretFoil("jade", null, "mythic"));
    deepen();
    frameTime(50);
    vi.advanceTimersByTime(3000);
    expect(gl().canvas.width).toBe(900);
    expect(gl().uniforms.uLevel).toBe(4);
  });

  it("flattens with exactly one more frame, drawn there and then", () => {
    start();
    deepen();
    engine.lean({ x: 1, y: 1, active: 1 });
    vi.advanceTimersByTime(1000);
    expect(gl().uniforms.uTilt).toEqual([1, 1]);

    const before = gl().draws();
    engine.flatten();
    expect(gl().draws()).toBe(before + 1);
    expect(gl().uniforms.uTilt).toEqual([0, 0]);
    engine.setRunning(false);
    vi.advanceTimersByTime(1000);
    expect(gl().draws()).toBe(before + 1);
    // Already out: there is nothing in the canvas left to straighten.
    engine.flatten();
    expect(gl().draws()).toBe(before + 1);
  });

  it("has nothing to flatten on a card without layers", () => {
    start();
    const before = gl().draws();
    engine.flatten();
    expect(gl().draws()).toBe(before);
  });
});

describe("a device that cannot", () => {
  it("answers null, and does not hold on to a context it cannot use", () => {
    const none = installFakeWebGl({ supported: false });
    expect(createCardLight(vi.fn())).toBeNull();
    none.restore();

    const broken = installFakeWebGl({ compiles: false });
    expect(createCardLight(vi.fn())).toBeNull();
    expect(broken.contexts[0].released()).toBe(true);
    broken.restore();
  });
});
