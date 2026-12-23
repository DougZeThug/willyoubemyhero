// Enough of WebGL2 and its observers for jsdom, which has none of them. Every draw is counted and
// every uniform kept, so a test can ask what was drawn and whether anything still is.
import { vi } from "vitest";
import { act } from "@testing-library/react";
// Loaded up front so the component's dynamic import resolves in a few microtasks.
import "@/lib/card-light";

export type FakeGl = {
  canvas: HTMLCanvasElement;
  uniforms: Record<string, unknown>;
  draws: () => number;
  uploads: () => number;
  /** Every texture upload: which unit it went to, what, and whether colour conversion was off. */
  textures: { unit: number; src: string | null; raw: boolean }[];
  /** The minifying filter of the texture bound to a unit. */
  minFilter: (unit: number) => unknown;
  released: () => boolean;
};

export type FakeWebGl = {
  /** One per getContext("webgl2") call that was answered. */
  contexts: FakeGl[];
  /** What the visible <img>s and CORS copies do when asked to decode. */
  decode: ReturnType<typeof vi.fn<(img: HTMLImageElement) => Promise<void>>>;
  setOnScreen: (on: boolean) => void;
  setHidden: (hidden: boolean) => void;
  restore: () => void;
};

function fakeContext(canvas: HTMLCanvasElement, compiles: boolean): { gl: unknown; fake: FakeGl } {
  let draws = 0;
  let uploads = 0;
  let released = false;
  const uniforms: Record<string, unknown> = {};
  const textures: FakeGl["textures"] = [];
  let unit = 0;
  let conversion: unknown = "BROWSER_DEFAULT_WEBGL";
  const bound = new Map<number, Record<string, unknown>>();
  const real: Record<string, (...args: never[]) => unknown> = {
    getUniformLocation: (_: unknown, name: string) => name,
    getParameter: (name: string) =>
      name === "TEXTURE_BINDING_2D" ? (bound.get(unit) ?? null) : 4096,
    activeTexture: (to: number) => {
      unit = to;
    },
    bindTexture: (_: unknown, texture: Record<string, unknown>) => {
      bound.set(unit, texture);
    },
    texParameteri: (_: unknown, name: string, value: unknown) => {
      const texture = bound.get(unit);
      if (texture) texture[name] = value;
    },
    pixelStorei: (_: unknown, value: unknown) => {
      conversion = value;
    },
    getShaderParameter: () => compiles,
    isContextLost: () => released,
    getExtension: () => ({ loseContext: () => (released = true) }),
    drawArrays: () => {
      draws++;
    },
    texImage2D: (...args: unknown[]) => {
      uploads++;
      const image = args.at(-1) as HTMLImageElement;
      textures.push({ unit, src: image.getAttribute("src"), raw: conversion === "NONE" });
    },
  };
  const gl = new Proxy(
    {},
    {
      get: (_, prop: string) => {
        if (prop in real) return real[prop];
        // A number, because the engine adds the unit to it.
        if (prop === "TEXTURE0") return 0;
        if (prop.startsWith("uniform"))
          return (at: string, ...v: unknown[]) => {
            uniforms[at] = v.length > 1 ? v : v[0];
          };
        // Constants are upper case; everything else is a call that succeeds.
        return prop === prop.toUpperCase() ? prop : () => ({});
      },
    },
  );
  return {
    gl,
    fake: {
      canvas,
      uniforms,
      draws: () => draws,
      uploads: () => uploads,
      textures,
      minFilter: (of) => bound.get(of)?.TEXTURE_MIN_FILTER,
      released: () => released,
    },
  };
}

export function installFakeWebGl({ supported = true, compiles = true } = {}): FakeWebGl {
  const contexts: FakeGl[] = [];
  const watchers = new Set<(on: boolean) => void>();
  const decode = vi.fn((_: HTMLImageElement) => Promise.resolve());

  vi.stubGlobal("WebGL2RenderingContext", vi.fn());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      notify: (on: boolean) => void;
      constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
        this.notify = (on) => cb([{ isIntersecting: on }]);
      }
      observe() {
        watchers.add(this.notify);
      }
      disconnect() {
        watchers.delete(this.notify);
      }
    },
  );
  const spies = [
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      if (!supported) return null;
      const { gl, fake } = fakeContext(this, compiles);
      contexts.push(fake);
      return gl as never;
    }),
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300),
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(420),
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800),
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(1120),
  ];
  // jsdom has no decode() to spy on.
  HTMLImageElement.prototype.decode = function (this: HTMLImageElement) {
    return decode(this);
  };

  return {
    contexts,
    decode,
    setOnScreen: (on) => watchers.forEach((notify) => notify(on)),
    setHidden: (hidden) => {
      Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    },
    restore: () => {
      spies.forEach((spy) => spy.mockRestore());
      Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
      Reflect.deleteProperty(document, "hidden");
      vi.unstubAllGlobals();
    },
  };
}

/** Let the lazy chunk, the decodes and then `ms` of frames happen. Needs fake timers. */
export async function settle(ms = 1000) {
  // One act per hop: an act only commits when it ends, and each hop (engine, texture, timer)
  // starts from an effect of the commit before it.
  for (let hop = 0; hop < 3; hop++) {
    await act(async () => {
      await vi.dynamicImportSettled();
      await vi.advanceTimersByTimeAsync(0);
    });
  }
  await act(() => vi.advanceTimersByTimeAsync(ms));
}
