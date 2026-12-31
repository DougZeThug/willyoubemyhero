import { dropContext } from "@/lib/gl-quad";
import { CLOCK_FACE, paintClockFace } from "./clock-face";
import { grid, linked, many, startProgram, texture } from "./gl";
import type { ClipPlayer } from "./clip";
import { createLens, type Place } from "./lens";
import { GLYPH_ATTRIBUTES } from "./letters";
import { smokeTile } from "./smoke";
import { createPainter, type Gear, type Layer, type Leaving, type Textures } from "./painter";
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
  load: (scene: Scene, pictures: Pictures, clip?: { player: ClipPlayer; prop: number }) => boolean;
  /** In CSS pixels, but for `dpr`. `card` is where the finished card stands. */
  resize: (w: number, h: number, dpr: number) => void;
  /** Where the card is while the film is on, and where it comes to stand. Wipes nothing. */
  place: (card: Place, rest: Place) => void;
  /** Brings the clip on to this moment. It only goes forwards. */
  advance: (t: number) => void;
  /** Puts back the picture the clip starts from, for a film that is seen again. */
  rewind: () => void;
  /** Any moment of the film, in seconds. Below 0 is the empty place waiting for it to start. */
  draw: (t: number, leaving?: Leaving) => void;
  /** Holds on to the picture just drawn, for a `leaving` to fade from. In the same task as it. */
  keep: () => void;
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
    leave: startProgram(gl, S.FULL_VERT, S.LEAVE_FRAG),
  };
}

const art = { mip: true, premultiply: true };

function loadTextures(gl: WebGL2RenderingContext, p: Pictures): Textures {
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
      // Every picture is drawn solid. It is there for the end, when the page comes in round the card.
      alpha: true,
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
    // No smaller copies: it is only ever seen at the size it was drawn.
    was: texture(gl, face),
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
  let paint: ReturnType<typeof createPainter> | null = null;
  /** `still` is the drawn picture the clip starts from, `into` is where its own pictures go. */
  let moving: {
    player: ClipPlayer;
    prop: number;
    still: WebGLTexture;
    into: WebGLTexture;
  } | null = null;
  /** Puts the clip's newest picture in the place of the last one. */
  const advance = (t: number) => {
    const frame = moving?.player.due(t);
    if (!moving || !frame) return;
    try {
      gl.bindTexture(gl.TEXTURE_2D, moving.into);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
      if (textures) textures.props[moving.prop] = moving.into;
    } finally {
      frame.close();
    }
  };
  return {
    load(scene, pictures, clip) {
      if (!Object.values(programs).every((p) => linked(gl, p))) return false;
      if (textures) for (const t of Object.values(textures).flat()) gl.deleteTexture(t);
      // One of the two is among those already; deleting it twice does nothing.
      if (moving) for (const t of [moving.still, moving.into]) gl.deleteTexture(t);
      moving = null;
      const { win } = scene.meta;
      lens.home = [350 + (win[0] + win[2]) / 2 - 356, 430, 1500];
      shown = "";
      textures = loadTextures(gl, pictures);
      const still = clip && textures.props[clip.prop];
      const first = clip && pictures.props[clip.prop];
      if (clip && still && first) {
        // A picture that changes all the time has no smaller copies of itself.
        const into = texture(gl, first, { premultiply: true });
        moving = { ...clip, still, into };
      }
      paint = createPainter(gear, scene, textures);
      // A picture with its end missing passes for a whole one everywhere but here.
      return gl.getError() === gl.NO_ERROR;
    },
    resize(w, h, dpr) {
      lens.w = w;
      lens.h = h;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    },
    place: (card, rest) => void Object.assign(lens, { card, rest }),
    advance,
    rewind() {
      if (moving && textures) textures.props[moving.prop] = moving.still;
    },
    draw: (t, leaving) => paint?.(t, leaving),
    keep() {
      gl.bindTexture(gl.TEXTURE_2D, gear.was);
      gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 0, 0, canvas.width, canvas.height, 0);
    },
    finish: () => gl.finish(),
    lost: () => gl.isContextLost(),
    dispose: () => dropContext(gl),
  };
}
