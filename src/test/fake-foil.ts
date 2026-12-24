// A stand-in for the foil's WebGL half. The foil itself is the real one, so a test can tear it and
// read how far it got; only the drawing is missing. Use it from a test file as
//   vi.mock("@/lib/foil-pack", () => import("@/test/fake-foil"));
import { vi } from "vitest";
import { createFoilPack } from "@/lib/foil-cloth";
import type { FoilStage } from "@/lib/foil-pack";

export type FakeStage = {
  canvas: HTMLCanvasElement;
  seed: string;
  stage: FoilStage;
  frames: number;
  stopped: boolean;
  /** Set to make the next frame throw. */
  breaks: boolean;
};

/** Every stage made since `installFakeFoil`, oldest first. */
export const stages: FakeStage[] = [];
let supported = true;

export function createFoilStage(canvas: HTMLCanvasElement, _art: unknown, seed: string) {
  if (!supported) return null;
  const cloth = createFoilPack(seed);
  const stage: FoilStage = {
    cloth,
    glow: 0,
    lean: { x: 0, y: 0 },
    cards: [],
    finger: null,
    throwStrip: cloth.throwStrip,
    drop: cloth.drop,
    place: vi.fn(),
    frame: () => {
      if (made.breaks) throw new Error("the GPU went away");
      made.frames++;
    },
    gone: false,
    stop: () => {
      made.stopped = true;
    },
  };
  const made: FakeStage = { canvas, seed, stage, frames: 0, stopped: false, breaks: false };
  stages.push(made);
  return stage;
}

/** Where every element is, as far as the page can tell: a pack 260 wide on a phone. */
export const PACK_BOX = { left: 70, top: 200, width: 260, height: 364 };

/** Give jsdom what the foil asks a browser for. Returns the way back. */
export function installFakeFoil({ webgl = true, readable = true } = {}) {
  stages.length = 0;
  supported = webgl;
  const spies = [
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null),
    vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockReturnValue({ ...PACK_BOX, right: 330, bottom: 564, x: 70, y: 200 } as DOMRect),
  ];
  const { prototype } = HTMLElement;
  prototype.setPointerCapture = vi.fn();
  prototype.releasePointerCapture = vi.fn();
  HTMLImageElement.prototype.decode = () =>
    readable ? Promise.resolve() : Promise.reject(new Error("CORS"));
  return () => {
    spies.forEach((spy) => spy.mockRestore());
    Reflect.deleteProperty(prototype, "setPointerCapture");
    Reflect.deleteProperty(prototype, "releasePointerCapture");
    Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
  };
}

/** From here on a picture is asked for and never arrives. */
export function stallPictures() {
  HTMLImageElement.prototype.decode = () => new Promise(() => undefined);
}

/** The motion setting as a switch, for a test that turns it while something is playing. */
export function motionSwitch() {
  const listeners = new Set<() => void>();
  let reduce = false;
  window.matchMedia = vi.fn().mockImplementation((media: string) => ({
    get matches() {
      return media.includes("reduce") && reduce;
    },
    media,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  }));
  const set = (to: boolean) => () => {
    reduce = to;
    listeners.forEach((fn) => fn());
  };
  return { reduce: set(true), restore: set(false) };
}
