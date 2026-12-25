import { dropContext } from "@/lib/gl-quad";
import { CLOCK_FACE, paintClockFace } from "./clock-face";
import { grid, linked, many, startProgram, texture } from "./gl";
import { createLens, type Place } from "./lens";
import { GLYPH_ATTRIBUTES } from "./letters";
import { smokeTile } from "./smoke";
import { createPainter, type Gear, type Layer, type Textures } from "./painter";
import * as S from "./shaders";
import type { Scene } from "./types";

export type Pictures = Record<Layer, HTMLImageElement> & {
  table?: HTMLImageElement;
  fx?: HTMLImageElement;
  blank?: HTMLImageElement;
  props: HTMLImageElement[];
};

export type Stage = {
  /** Takes on a film; the last one's pictures are let go. False if a shader or a picture did not take. */
  load: (scene: Scene, pictures: Pictures) => boolean;
  /** In CSS pixels, but for `dpr`. `card` is where the finished card stands. */
  resize: (w: number, h: number, dpr: number, card: Place) => void;
  /** Any moment of the film, in seconds. Below 0 is the empty place waiting for it to start. */
  draw: (t: number) => void;
  /** Waits until everything asked for so far has really been drawn. */
  finish: () => void;
  lost: () => boolean;
  /** Gives the GPU back. The canvas can never be drawn on again. */
  dispose: () => void;
};

function startPrograms(gl: WebGL2RenderingContext): Gear["programs"] {
  return {
    plate: startProgram(gl, S.LAYER_VERT, S.PLATE_FRAG),
    lit: startProgram(gl, S.LAYER_VERT, S.LIT_FRAG),
    frame: startProgram(gl, S.LAYER_VERT, S.FRAME_FRAG),
    sweep: startProgram(gl, S.LAYER_VERT, S.SWEEP_FRAG),
    air: startProgram(gl, S.FULL_VERT, S.AIR_FRAG),
    dark: startProgram(gl, S.FULL_VERT, S.DARK_FRAG),
    ball: startProgram(gl, S.BALL_VERT, S.BALL_FRAG),
    bits: startProgram(gl, S.BITS_VERT, S.BITS_FRAG),
    name: startProgram(gl, S.NAME_VERT, S.NAME_FRAG),
  };
}

function loadTextures(gl: WebGL2RenderingContext, p: Pictures): Textures {
  const art = { mip: true, premultiply: true };
  return {
    plate: texture(gl, p.plate, { mip: true, wrap: "mirror" }),
    "plate-soft": texture(gl, p["plate-soft"], { wrap: "mirror" }),
    "plate-aux": texture(gl, p["plate-aux"], { mip: true, wrap: "mirror" }),
    player: texture(gl, p.player, art),
    "player-n": texture(gl, p["player-n"], { mip: true }),
    "player-z": texture(gl, p["player-z"]),
    frame: texture(gl, p.frame, art),
    "frame-id": texture(gl, p["frame-id"], { nearest: true }),
    name: texture(gl, p.name, { mip: true }),
    table: p.table ? texture(gl, p.table, art) : null,
    fx: p.fx ? texture(gl, p.fx, art) : null,
    blank: p.blank ? texture(gl, p.blank, art) : null,
    props: p.props.map((prop) => texture(gl, prop, art)),
  };
}

/**
 * Null where WebGL2 is not to be had. The shaders are sent off here and only asked after in
 * `load`, so the GPU can build them while the pictures are still being decoded.
 */
export function createStage(canvas: HTMLCanvasElement): Stage | null {
  const face = Object.assign(document.createElement("canvas"), CLOCK_FACE);
  const ink = face.getContext("2d");
  const gl =
    ink &&
    canvas.getContext("webgl2", {
      antialias: false,
      depth: false,
      alpha: false,
      powerPreference: "high-performance",
    });
  // A canvas a film was disposed on still answers, with the context that was lost with it.
  if (!gl || gl.isContextLost()) return null;

  const programs = startPrograms(gl);
  const lens = createLens();
  const digits = texture(gl, face);
  let shown = "";
  const gear: Gear = {
    gl,
    lens,
    programs,
    quad: grid(gl, 1, 1),
    fine: grid(gl, 80, 112),
    slab: grid(gl, 24, 24),
    bits: many(gl, [
      [1, 4],
      [2, 4],
      [3, 2],
    ]),
    glyphs: many(gl, GLYPH_ATTRIBUTES),
    noise: texture(gl, smokeTile(), { mip: true, wrap: "repeat" }),
    digits,
    setClock(text) {
      if (text === shown) return;
      shown = text;
      paintClockFace(ink, text);
      gl.bindTexture(gl.TEXTURE_2D, digits);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, face);
    },
  };
  let textures: Textures | null = null;
  let paint: ((t: number) => void) | null = null;
  return {
    load(scene, pictures) {
      if (!Object.values(programs).every((p) => linked(gl, p))) return false;
      if (textures) for (const t of Object.values(textures).flat()) gl.deleteTexture(t);
      const { win } = scene.meta;
      lens.home = [350 + (win[0] + win[2]) / 2 - 356, 430, 1500];
      shown = "";
      textures = loadTextures(gl, pictures);
      paint = createPainter(gear, scene, textures);
      // A picture with its end missing passes for a whole one everywhere but here.
      return gl.getError() === gl.NO_ERROR;
    },
    resize(w, h, dpr, card) {
      lens.w = w;
      lens.h = h;
      lens.card = card;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    },
    draw: (t) => paint?.(t),
    finish: () => gl.finish(),
    lost: () => gl.isContextLost(),
    dispose: () => dropContext(gl),
  };
}
