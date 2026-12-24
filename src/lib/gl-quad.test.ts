// A shader that will not build: the plain version takes over, and the context goes back.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFoilStage } from "./foil-pack";
import { mountQuad } from "./gl-quad";

const loseContext = vi.fn();

function brokenCanvas() {
  const gl = {
    createProgram: () => ({}),
    createShader: () => ({}),
    getProgramParameter: () => false,
    isContextLost: () => true,
    getExtension: () => ({ loseContext }),
  };
  const canvas = document.createElement("canvas");
  canvas.getContext = (() =>
    new Proxy(gl, {
      get: (made, prop) => Reflect.get(made, prop) ?? (() => undefined),
    })) as unknown as HTMLCanvasElement["getContext"];
  return canvas;
}

afterEach(() => {
  loseContext.mockClear();
});

describe("a shader that will not link", () => {
  it.each([
    ["the light", () => mountQuad(brokenCanvas(), "", "")],
    ["the foil", () => createFoilStage(brokenCanvas(), document.createElement("canvas"), "a")],
  ])("gives the GPU back and draws nothing: %s", (_, make) => {
    expect(make()).toBeNull();
    expect(loseContext).toHaveBeenCalledTimes(1);
  });
});
