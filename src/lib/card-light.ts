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
import { secretTierLevel } from "./secret-rarity";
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
    // Counted from 0 at common, which adds nothing, as on every player card.
    level: secretTierLevel(rarity.level) - 1,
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
/** With depth on, the canvas carries the picture itself, and 2x is visibly softer than the <img>. */
const MAX_DPR_LAYERED = 3;
const MAX_WIDTH = 1000;

/** Canvas pixels for a card this big. Capped, because light is soft and phones are 3x. */
export function backingSize(css: { w: number; h: number }, dpr: number, maxDpr = MAX_DPR) {
  const scale = Math.min(dpr, maxDpr, MAX_WIDTH / css.w);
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

/** How far the picture recedes behind the card's surface, in card widths. */
const DEPTH = 0.06;
/** How long the picture takes to sink in, once its layers are on the GPU. */
const SHOW_S = 0.3;

/** A frame slower than this is one a 60Hz screen missed. */
const SLOW_FRAME_MS = 22;
/** Slower than a phone on battery saver, which draws at 30fps however little there is to draw. */
const CRAWL_FRAME_MS = 42;
/** This many in a row is the GPU and not a hiccup. */
const SLOW_FRAMES = 12;

/** Texture units. The art has the first to itself and is the only one with mipmaps. */
const ART_UNIT = 0;
const MAPS_UNIT = 1;
const BACKDROP_UNIT = 2;
const SHARP_UNIT = 3;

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
  gl.activeTexture(gl.TEXTURE0 + ART_UNIT);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  // The shader reads relief off the mip levels, so these are not only for shrinking.
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

/** Too big does not throw, it samples black, which would paint out the card. */
function canSample(gl: WebGL2RenderingContext, image: HTMLImageElement): boolean {
  const { naturalWidth: w, naturalHeight: h } = image;
  return w > 0 && h > 0 && Math.max(w, h) <= Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
}

function uploadLayer(gl: WebGL2RenderingContext, unit: number, image: HTMLImageElement) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  // One texture per unit for the engine's life: a new one per card would pile up as
  // somebody steps through the roster.
  if (gl.getParameter(gl.TEXTURE_BINDING_2D) === null) {
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    // The default minifier wants mipmaps, and without them samples black.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  // The maps are numbers, and a colour profile would bend every one of them.
  const raw = unit === MAPS_UNIT;
  if (raw) gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  if (raw) gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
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
    level: at("uLevel"),
    height: at("uHeight"),
    back: at("uBack"),
    sharp: at("uSharp"),
    depth: at("uDepth"),
    show: at("uShow"),
  };
}

/** What gives the art on screen its depth, decoded and readable by a canvas. */
export type LayerImages = {
  maps: HTMLImageElement;
  backdrop: HTMLImageElement;
  /** The file the <img> is showing, or null when that is the art already uploaded. */
  sharp: HTMLImageElement | null;
};

export type CardLightEngine = {
  /** Upload the art. False when it cannot be used, and then nothing may be shown. */
  setArt: (image: HTMLImageElement) => boolean;
  /**
   * Give the art now on the GPU its depth. False when a file cannot be used, and the
   * light stays flat. `onShown` is called once the picture has fully sunk in. The next
   * `setArt` takes the depth off again, along with anything still on its way.
   */
  setLayers: (layers: LayerImages, onShown: () => void) => boolean;
  setLook: (rarity: Rarity, edition: Edition) => void;
  /** Where the card is leaning now. Called from the tilt's own frame, never from render. */
  lean: (pose: Pose) => void;
  /** Whether anybody can see it: false while magnified or turned away. */
  setRunning: (on: boolean) => void;
  /**
   * Draw a running card with depth once more, square on. For when the light is about
   * to go out over a face still in view: the picture in the canvas is opaque, and one
   * frozen mid-shift would fade across the <img> as a second face.
   */
  flatten: () => void;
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
  /** Layer uploads still to do, one a frame, so three big textures are not one long stall. */
  let uploads: (() => void)[] = [];
  let layered = false;
  /** 0 to 1: how far the picture has sunk in, before easing. */
  let show = 0;
  let onShown: (() => void) | null = null;
  let layeredDpr = MAX_DPR_LAYERED;
  /** False once this phone has shown that it cannot afford a level's own foil. */
  let levels = true;
  let slowFrames = 0;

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
    gl.uniform1i(uniforms.level, levels ? l.level : 0);
  }

  function paint(size: { w: number; h: number }) {
    // Sized in the same task that draws: resizing blanks the canvas, and doing it
    // from the observer would show a frame with no light.
    const maxDpr = layered ? layeredDpr : MAX_DPR;
    const { w, h } = backingSize(box, window.devicePixelRatio || 1, maxDpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    gl.uniform4fv(uniforms.cover, coverCrop(size, box));
    gl.uniform2f(uniforms.texel, 1 / size.w, 1 / size.h);
    gl.uniform2f(uniforms.tilt, follow.at.x, follow.at.y);
    gl.uniform1f(uniforms.active, follow.at.active);
    const shown = show * show * (3 - 2 * show);
    gl.uniform1f(uniforms.show, shown);
    gl.uniform1f(uniforms.depth, DEPTH * shown);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /**
   * Depth costs a phone far more than light does, and a secret's level comes on top. One
   * that cannot keep up in the hand gives something up for good, rather than keep
   * changing its mind: first the bigger canvas, which saves the most and shows the
   * least, and the level only if it still crawls.
   */
  function watchSpeed(elapsed: number, l: ReturnType<typeof cardLook>) {
    const sharper = layered && layeredDpr > MAX_DPR;
    const richer = levels && l.level > 0;
    const limit = sharper ? SLOW_FRAME_MS : CRAWL_FRAME_MS;
    slowFrames = (sharper || richer) && elapsed > limit ? slowFrames + 1 : 0;
    if (slowFrames < SLOW_FRAMES) return;
    slowFrames = 0;
    // Also when it is the level that goes: the depth may not have landed yet, and a
    // phone that crawls without it has no use for the bigger canvas.
    layeredDpr = MAX_DPR;
    if (sharper) return;
    levels = false;
    applyLook(l);
  }

  /** Whether the depth needs no more frames, telling whoever asked for it once it is there. */
  function depthSettled(): boolean {
    if (uploads.length > 0) return false;
    if (!layered) return true;
    if (show < 1) return false;
    onShown?.();
    onShown = null;
    return true;
  }

  function frame(now: number) {
    raf = 0;
    if (!art || !look || !visible()) return;
    const uploading = uploads.length > 0;
    uploads.shift()?.();
    const drifting = look.idle && target.active === 0;
    const elapsed = previous === null ? 1000 / 60 : now - previous;
    // Capped only once the card has settled, so letting go is still smooth.
    if (drifting && follow.at.active < 0.01 && previous !== null && elapsed < DRIFT_FRAME_MS) {
      raf = requestAnimationFrame(frame);
      return;
    }
    // A drift frame is slow by design, and one with an upload in it proves nothing.
    watchSpeed(drifting || uploading ? 0 : elapsed, look);
    previous = uploading ? null : now;
    const dt = Math.min(elapsed, 50) / 1000;
    if (drifting) driftSeconds += dt;
    if (layered) show = Math.min(1, show + dt / SHOW_S);
    follow = followStep(follow, drifting ? driftAt(driftSeconds) : target, dt);
    paint(art);
    const depthDone = depthSettled();
    if (drifting || !follow.settled || !depthDone) raf = requestAnimationFrame(frame);
  }

  function dropLayers() {
    uploads = [];
    layered = false;
    show = 0;
    onShown = null;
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
      // First, and whatever happens next: these belong to the art being replaced.
      dropLayers();
      if (!canSample(gl, image) || gl.isContextLost()) return false;
      gl.activeTexture(gl.TEXTURE0 + ART_UNIT);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.generateMipmap(gl.TEXTURE_2D);
      art = { w: image.naturalWidth, h: image.naturalHeight };
      wake();
      return true;
    },
    setLayers({ maps, backdrop, sharp }, shown) {
      const images = [maps, backdrop, ...(sharp ? [sharp] : [])];
      if (!images.every((image) => canSample(gl, image)) || gl.isContextLost()) return false;
      uploads = [
        () => uploadLayer(gl, MAPS_UNIT, maps),
        () => uploadLayer(gl, BACKDROP_UNIT, backdrop),
        () => {
          if (sharp) uploadLayer(gl, SHARP_UNIT, sharp);
          // Until now all three read the art's unit, which is GL's default. A sampler
          // pointed at an empty unit is a warning on every draw.
          gl.uniform1i(uniforms.height, MAPS_UNIT);
          gl.uniform1i(uniforms.back, BACKDROP_UNIT);
          gl.uniform1i(uniforms.sharp, sharp ? SHARP_UNIT : ART_UNIT);
          layered = true;
        },
      ];
      onShown = shown;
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
    flatten() {
      if (!running || !art || !look || show === 0 || box.w === 0) return;
      follow = { at: REST, speed: REST, settled: true };
      paint(art);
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
