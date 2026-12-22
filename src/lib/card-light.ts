// Real light on the one full-size card on screen.
//
// A transparent WebGL2 canvas laid over the card's artwork. It reads a second copy
// of the art, works out which parts stand proud from how bright they are, and
// lights that relief, the tier's foil and the edition's metal from wherever the
// card is leaning. The <img> underneath is never touched.
//
// Import this module dynamically (card-light.tsx does): the grid renders the same
// HoloCard and must not download a shader it never runs.

import type { FoilPattern, Rarity } from "./card-rarity";
import { editionStyle, type Edition } from "./card-edition";
import { oklchToHex } from "./color";
import { FRAG, VERT } from "./card-light-shader";

type Rgb = readonly [number, number, number];

/** The `uPattern` branches in the shader. A Record, so a new foil cannot compile without one. */
export const PATTERN_INDEX: Record<FoilPattern, number> = {
  refractor: 0,
  prismatic: 1,
  scanline: 2,
  hazard: 3,
  matte: 4,
  rosette: 5,
};

/** The shader blends in display space, so this wants gamma-encoded sRGB, not linear light. */
function displayRgb(css: string): Rgb {
  const n = parseInt(oklchToHex(css).slice(1), 16);
  if (!Number.isFinite(n)) return [1, 1, 1];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Everything about a card that decides how it catches light, as uniforms. */
export function cardLook(rarity: Rarity, edition: Edition) {
  const metal = editionStyle(edition);
  return {
    pattern: PATTERN_INDEX[rarity.pattern],
    foilA: displayRgb(rarity.holoA),
    foilB: displayRgb(rarity.holoB),
    strength: rarity.strength,
    sparkle: rarity.sparkle,
    metal: edition === "standard" ? 0 : 1,
    metalA: displayRgb(metal.metalA),
    metalB: displayRgb(metal.metalB),
    metalSpec: displayRgb(metal.specular),
    // Roster art is printed with a nameplate along the foot. A secret is whatever
    // an admin uploaded, so stamping its bottom quarter would press metal into a
    // picture. The prism edge is what marks a secret across every foil.
    plate: rarity.prismEdge ? 0 : 1,
    idle: rarity.idle,
  };
}

/** The part of the art `object-fit: cover` shows: scale x, scale y, offset x, offset y. */
export function coverCrop(
  art: { w: number; h: number },
  box: { w: number; h: number },
): readonly [number, number, number, number] {
  const artAspect = art.w / art.h;
  const boxAspect = box.w / box.h;
  const sx = artAspect > boxAspect ? boxAspect / artAspect : 1;
  const sy = artAspect > boxAspect ? 1 : artAspect / boxAspect;
  return [sx, sy, (1 - sx) / 2, (1 - sy) / 2];
}

const MAX_DPR = 2;
const MAX_WIDTH = 1000;

/** Canvas pixels for a card this big. Capped, because light is soft and phones are 3x. */
export function backingSize(css: { w: number; h: number }, dpr: number) {
  const scale = Math.min(dpr, MAX_DPR, MAX_WIDTH / css.w);
  return { w: Math.round(css.w * scale), h: Math.round(css.h * scale) };
}

/** x and y are the lean, -1..1 across the card; active is 1 in the hand and 0 at rest. */
export type Pose = { x: number; y: number; active: number };

export type Follow = { at: Pose; speed: Pose; settled: boolean };

const AXES = ["x", "y", "active"] as const;
const REST: Pose = { x: 0, y: 0, active: 0 };

/** Stiffness per second: about 90ms behind a finger, and home inside a third of a second. */
const FOLLOW_RATE = 22;

/**
 * Ease the light toward where the card is leaning.
 *
 * The card itself tracks 1:1 while held and is eased home by a CSS transition this
 * module cannot read, so the light needs an ease of its own or it would jump on
 * release. Critically damped and solved exactly, so a long frame cannot overshoot.
 */
export function followStep(from: Follow, goal: Pose, dt: number): Follow {
  const at = { ...goal };
  const speed = { ...REST };
  const decay = Math.exp(-FOLLOW_RATE * dt);
  let settled = true;
  for (const axis of AXES) {
    const gap = from.at[axis] - goal[axis];
    const pull = from.speed[axis] + FOLLOW_RATE * gap;
    const nextGap = (gap + pull * dt) * decay;
    const nextSpeed = (from.speed[axis] - FOLLOW_RATE * pull * dt) * decay;
    if (Math.abs(nextGap) > 0.002 || Math.abs(nextSpeed) > 0.02) settled = false;
    at[axis] = goal[axis] + nextGap;
    speed[axis] = nextSpeed;
  }
  return settled ? { at: goal, speed: REST, settled } : { at, speed, settled };
}

/** Where the light wanders on a card worth showing off that nobody is holding. */
function driftAt(seconds: number): Pose {
  return { x: 0.22 * Math.sin(seconds * 0.5), y: 0.14 * Math.sin(seconds * 0.37), active: 0 };
}

/** A hair under 1/30s, so a 60Hz screen draws every second frame rather than every third. */
const DRIFT_FRAME_MS = 30;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
}

/** The linked program with its one triangle bound, or null on a GPU that refuses it. */
function buildProgram(gl: WebGL2RenderingContext): WebGLProgram | null {
  const vert = compile(gl, gl.VERTEX_SHADER, VERT);
  const frag = compile(gl, gl.FRAGMENT_SHADER, FRAG);
  if (!vert || !frag) return null;
  const program = gl.createProgram();
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  // One triangle that overshoots the canvas: no diagonal seam across the card.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "aPos");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  return program;
}

function bindArtTexture(gl: WebGL2RenderingContext) {
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  // The shader reads relief off the mip levels, so these are not only for shrinking.
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

function uniformsOf(gl: WebGL2RenderingContext, program: WebGLProgram) {
  const at = (name: string) => gl.getUniformLocation(program, name);
  return {
    cover: at("uCover"),
    texel: at("uTexel"),
    tilt: at("uTilt"),
    active: at("uActive"),
    strength: at("uStrength"),
    sparkle: at("uSparkle"),
    pattern: at("uPattern"),
    foilA: at("uFoilA"),
    foilB: at("uFoilB"),
    metal: at("uMetal"),
    metalA: at("uMetalA"),
    metalB: at("uMetalB"),
    metalSpec: at("uMetalSpec"),
    plate: at("uPlate"),
  };
}

export type CardLightEngine = {
  /** Upload the art. False when it cannot be used, and then nothing may be shown. */
  setArt: (image: HTMLImageElement) => boolean;
  setLook: (rarity: Rarity, edition: Edition) => void;
  /** Where the card is leaning now. Called from the tilt's own frame, never from render. */
  lean: (pose: Pose) => void;
  /** Whether anybody can see it: false while magnified or turned away. */
  setRunning: (on: boolean) => void;
  /** Put the canvas on screen. Returns the way to take it off again. */
  mount: (host: HTMLElement) => () => void;
  dispose: () => void;
};

/**
 * Null means this device cannot light a card, and the CSS foil stays.
 *
 * The canvas is made here rather than by React because `dispose` kills its context
 * for good: an element React kept across an effect re-run would hand the next
 * engine a dead one.
 */
export function createCardLight(onLost: () => void): CardLightEngine | null {
  const canvas = document.createElement("canvas");
  canvas.className = "block h-full w-full";
  const context = canvas.getContext("webgl2", { antialias: false, depth: false });
  if (!context) return null;
  // Re-bound so the closures below keep the narrowed type.
  const gl = context;
  // Browsers hand out a small fixed number of contexts and collect dropped ones
  // late. Without this, stepping through a roster exhausts them.
  const release = () => gl.getExtension("WEBGL_lose_context")?.loseContext();

  const program = buildProgram(gl);
  if (!program) {
    release();
    return null;
  }
  const uniforms = uniformsOf(gl, program);
  bindArtTexture(gl);

  let look: ReturnType<typeof cardLook> | null = null;
  let art: { w: number; h: number } | null = null;
  let box = { w: 0, h: 0 };
  let target = REST;
  let follow: Follow = { at: REST, speed: REST, settled: true };
  let running = false;
  let mounted = false;
  let onScreen = true;
  let raf = 0;
  let previous: number | null = null;
  let driftSeconds = 0;

  const visible = () => running && mounted && onScreen && !document.hidden && box.w > 0;

  function sleep() {
    cancelAnimationFrame(raf);
    raf = 0;
  }

  function wake() {
    if (raf || !visible()) return;
    // The time spent asleep is not motion to catch up on.
    previous = null;
    raf = requestAnimationFrame(frame);
  }

  function applyLook(l: ReturnType<typeof cardLook>) {
    gl.uniform1i(uniforms.pattern, l.pattern);
    gl.uniform3fv(uniforms.foilA, l.foilA);
    gl.uniform3fv(uniforms.foilB, l.foilB);
    gl.uniform1f(uniforms.strength, l.strength);
    gl.uniform1f(uniforms.sparkle, l.sparkle);
    gl.uniform1f(uniforms.metal, l.metal);
    gl.uniform3fv(uniforms.metalA, l.metalA);
    gl.uniform3fv(uniforms.metalB, l.metalB);
    gl.uniform3fv(uniforms.metalSpec, l.metalSpec);
    gl.uniform1f(uniforms.plate, l.plate);
  }

  function paint(size: { w: number; h: number }) {
    // Sized in the same task that draws: resizing blanks the canvas, and doing it
    // from the observer would show a frame with no light.
    const { w, h } = backingSize(box, window.devicePixelRatio || 1);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    gl.uniform4fv(uniforms.cover, coverCrop(size, box));
    gl.uniform2f(uniforms.texel, 1 / size.w, 1 / size.h);
    gl.uniform2f(uniforms.tilt, follow.at.x, follow.at.y);
    gl.uniform1f(uniforms.active, follow.at.active);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function frame(now: number) {
    raf = 0;
    if (!art || !look || !visible()) return;
    const drifting = look.idle && target.active === 0;
    const elapsed = previous === null ? 1000 / 60 : now - previous;
    // Capped only once the card has settled, so letting go is still smooth.
    if (drifting && follow.at.active < 0.01 && previous !== null && elapsed < DRIFT_FRAME_MS) {
      raf = requestAnimationFrame(frame);
      return;
    }
    previous = now;
    const dt = Math.min(elapsed, 50) / 1000;
    if (drifting) driftSeconds += dt;
    follow = followStep(follow, drifting ? driftAt(driftSeconds) : target, dt);
    paint(art);
    if (drifting || !follow.settled) raf = requestAnimationFrame(frame);
  }

  const resized = new ResizeObserver(([entry]) => {
    if (!entry) return;
    box = { w: entry.contentRect.width, h: entry.contentRect.height };
    wake();
  });
  const seen = new IntersectionObserver((entries) => {
    onScreen = entries.at(-1)?.isIntersecting ?? onScreen;
    if (onScreen) wake();
    else sleep();
  });
  const onVisibility = () => (document.hidden ? sleep() : wake());
  document.addEventListener("visibilitychange", onVisibility);

  function unmount() {
    sleep();
    mounted = false;
    resized.disconnect();
    seen.disconnect();
    canvas.remove();
  }

  function stop() {
    unmount();
    document.removeEventListener("visibilitychange", onVisibility);
    canvas.removeEventListener("webglcontextlost", onContextLost);
  }

  function onContextLost() {
    stop();
    onLost();
  }
  canvas.addEventListener("webglcontextlost", onContextLost);

  return {
    setArt(image) {
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      // Too big does not throw, it samples black, which would paint out the card.
      const limit = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
      if (!width || !height || Math.max(width, height) > limit || gl.isContextLost()) return false;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.generateMipmap(gl.TEXTURE_2D);
      art = { w: width, h: height };
      wake();
      return true;
    },
    setLook(rarity, edition) {
      look = cardLook(rarity, edition);
      applyLook(look);
      wake();
    },
    lean(pose) {
      target = pose;
      wake();
    },
    setRunning(on) {
      running = on;
      if (on) wake();
      else sleep();
    },
    mount(host) {
      host.append(canvas);
      mounted = true;
      onScreen = true;
      // Measured now, not on the observer's first call, so the first frame is
      // drawn before the browser paints the canvas at all. clientWidth ignores the
      // card's tilt, which a bounding rect would not.
      box = { w: host.clientWidth, h: host.clientHeight };
      resized.observe(host);
      seen.observe(host);
      wake();
      return unmount;
    },
    dispose() {
      stop();
      release();
    },
  };
}
