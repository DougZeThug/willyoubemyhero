// Draws the foil pack: one transparent WebGL2 canvas over the page, in front of
// the cards. foil-cloth.ts decides where the foil is; this decides what it looks
// like and when the parts of the rip happen.
//
// Import this module dynamically, for card-light.ts's reason: most screens never
// need it, and a browser that cannot run it keeps the CSS pack.

import { createFoilPack, type FoilPack, type FoilSheet, type Vec } from "./foil-cloth";
import { FOIL_FRAG, FOIL_VERT, GLOW_FRAG, GLOW_VERT } from "./foil-shader";
import { seededRng } from "./format";
import { dropContext, linkProgram } from "./gl-quad";
import { TEAR } from "./pack";
import { nth } from "./utils";

/** Where the pack is on the page, in CSS pixels. */
export type PackPlace = { cx: number; cy: number; w: number };
/** A card standing in the pack's mouth, in CSS pixels, so the back sheet can go behind it. */
export type CardInMouth = { cx: number; cy: number; w: number; h: number; rotate: number };

/** How far away the camera is, in pack widths. */
const CAMERA = 3.4;
/** How far a sealed pack leans, in degrees, anticlockwise. It straightens as it is torn. */
export const PACK_LEAN = 4;
const MAX_DPR = 2;
const CREASE_SIZE = 256;

/** Crumples, drawn once: fine wrinkles in two channels, the facets of crushed foil in the others. */
function creaseTexture(seed: string): Uint8Array {
  const rng = seededRng(`${seed}:creases`);
  const N = CREASE_SIZE;
  const height = new Float32Array(N * N);
  // Folds: long soft ridges at every angle, tiling at the edges.
  for (let k = 0; k < 46; k++) {
    const fx = Math.round((rng() * 2 - 1) * 9);
    const fy = Math.round((rng() * 2 - 1) * 7);
    const shift = rng() * 6.283;
    const bend = rng() * 1.6;
    const bendAt = Math.round(rng() * 3 + 1);
    const tall = 0.9 / (2.5 + Math.hypot(fx, fy));
    // Along a row the wave only turns, by the same angle at every point, so it is stepped
    // round with a few multiplications. This runs on the page's own thread, under a finger
    // that may already be tearing the plain pack, and a sine a point is slow enough to feel.
    const turnCos = Math.cos((6.28318 * fx) / N);
    const turnSin = Math.sin((6.28318 * fx) / N);
    for (let y = 0; y < N; y++) {
      const b = (6.28318 * y) / N;
      const start = fy * b + shift + bend * Math.sin(bendAt * b + shift);
      let sin = Math.sin(start);
      let cos = Math.cos(start);
      for (let i = y * N; i < (y + 1) * N; i++) {
        const near = 1 - Math.abs(sin);
        height[i] = (height[i] ?? 0) + tall * near * near * near;
        const next = sin * turnCos + cos * turnSin;
        cos = cos * turnCos - sin * turnSin;
        sin = next;
      }
    }
  }
  const wrap = (d: number) => Math.min(Math.abs(d), N - Math.abs(d));
  /** How far each row or column is from `middle`, squared. Worked out once, not at every point. */
  const away = (middle: number) => Float64Array.from({ length: N }, (_, i) => wrap(i - middle) ** 2); // prettier-ignore
  const middles = Array.from({ length: 70 }, () => ({
    x: away(rng() * N),
    y: away(rng() * N),
    nx: rng() * 2 - 1,
    ny: rng() * 2 - 1,
  }));
  const at = (x: number, y: number) => height[((y + N) % N) * N + ((x + N) % N)] ?? 0;
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(127.5 + v * 127.5)));
  const out = new Uint8Array(N * N * 4);
  const nearest = new Float64Array(N);
  const facet = new Uint8Array(N);
  for (let y = 0; y < N; y++) {
    nearest.fill(Infinity);
    middles.forEach((m, k) => {
      const down = m.y[y] ?? 0;
      for (let x = 0; x < N; x++) {
        const d = (m.x[x] ?? 0) + down;
        if (d < (nearest[x] ?? 0)) {
          nearest[x] = d;
          facet[x] = k;
        }
      }
    });
    for (let x = 0; x < N; x++) {
      const best = nth(middles, facet[x] ?? 0);
      const i = (y * N + x) * 4;
      out[i] = byte((at(x - 1, y) - at(x + 1, y)) * 2.6);
      out[i + 1] = byte((at(x, y + 1) - at(x, y - 1)) * 2.6);
      out[i + 2] = byte(best.nx);
      out[i + 3] = byte(best.ny);
    }
  }
  return out;
}

type SheetBuffers = {
  sheet: FoilSheet;
  data: Float32Array;
  live: WebGLBuffer | null;
  vao: WebGLVertexArrayObject | null;
  count: number;
};

/** Six numbers a point: where it is, and which way its printed face looks. */
function writeSheet({ sheet, data }: SheetBuffers) {
  let i = 0;
  sheet.rows.forEach((row, r) => {
    const above = sheet.rows[r - 1] ?? row;
    const below = sheet.rows[r + 1] ?? row;
    row.forEach((p, c) => {
      const left = row[c - 1] ?? p;
      const right = row[c + 1] ?? p;
      const over = nth(above, c);
      const under = nth(below, c);
      const ax = right.x - left.x;
      const ay = right.y - left.y;
      const az = right.z - left.z;
      const bx = over.x - under.x;
      const by = over.y - under.y;
      const bz = over.z - under.z;
      data[i++] = p.x;
      data[i++] = p.y;
      data[i++] = p.z;
      data[i++] = (ay * bz - az * by) * sheet.side;
      data[i++] = (az * bx - ax * bz) * sheet.side;
      data[i++] = (ax * by - ay * bx) * sheet.side;
    });
  });
}

function sheetBuffers(gl: WebGL2RenderingContext, sheet: FoilSheet): SheetBuffers {
  const cols = nth(sheet.rows, 0).length;
  const points = sheet.rows.flat();
  const uv = new Float32Array(points.flatMap((p) => [p.u, p.v]));
  const index: number[] = [];
  for (let r = 0; r + 1 < sheet.rows.length; r++) {
    for (let c = 0; c + 1 < cols; c++) {
      const a = r * cols + c;
      index.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
    }
  }
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const live = gl.createBuffer();
  const data = new Float32Array(points.length * 6);
  gl.bindBuffer(gl.ARRAY_BUFFER, live);
  gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return { sheet, data, live, vao, count: index.length };
}

/** What the rest of the opening asks of the pack. */
export type FoilStage = {
  cloth: FoilPack;
  /** Light inside the pack, 0..1. Eased, so callers may set it in steps. */
  glow: number;
  /** Where the light has moved to, as the phone or the finger leans. */
  lean: { x: number; y: number };
  cards: CardInMouth[];
  /** Where the finger is on the pack, 0..1 each way, or null. */
  finger: { x: number; y: number } | null;
  throwStrip: (speed: Vec) => void;
  drop: () => void;
  place: (at: PackPlace, page: { w: number; h: number }) => void;
  /** Advance by `dt` seconds and draw. */
  frame: (dt: number) => void;
  /** The wrapper has left the screen. */
  readonly gone: boolean;
  stop: () => void;
};

export function createFoilStage(
  canvas: HTMLCanvasElement,
  art: TexImageSource,
  seed: string,
): FoilStage | null {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
    powerPreference: "high-performance",
  });
  if (!gl) return null;

  const foil = linkProgram(gl, FOIL_VERT, FOIL_FRAG);
  const glowing = linkProgram(gl, GLOW_VERT, GLOW_FRAG);
  if (!foil || !glowing) {
    dropContext(gl);
    return null;
  }
  const uniformsOf = (from: WebGLProgram, names: string[]) =>
    Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(from, name)]));
  const f = uniformsOf(foil, ["uPlace", "uPage", "uRoll", "uArt", "uCreases", "uLean", "uStrip", "uFront", "uCut", "uSeed", "uCrush", "uGlow", "uSide", "uCards", "uCardHalf", "uCardCount", "uDpr"]); // prettier-ignore
  const g = uniformsOf(glowing, ["uPlace", "uPage", "uGlow", "uFront", "uTime", "uCut", "uSpark"]);

  const texture = (unit: number, upload: () => void, wrap: number) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    upload();
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  };
  texture(0, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, art), gl.CLAMP_TO_EDGE); // prettier-ignore
  const creases = creaseTexture(seed);
  texture(1, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, CREASE_SIZE, CREASE_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, creases), gl.REPEAT); // prettier-ignore

  const cloth = createFoilPack(seed);
  const sheets = cloth.sheets.map((sheet) => sheetBuffers(gl, sheet));
  const quad = gl.createVertexArray();
  gl.bindVertexArray(quad);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  const cut = TEAR.stripH;
  const seedNumber = seededRng(`${seed}:edge`)() * 100;
  let at: PackPlace = { cx: 0, cy: 0, w: 1 };
  let page = { w: 1, h: 1 };
  let dpr = 1;
  let time = 0;
  let glow = 0;
  let crush = 0;
  let roll = (PACK_LEAN * Math.PI) / 180;
  const lean = { x: 0, y: 0 };
  const turn = { x: 0, y: 0 };
  let droppedFor = -1;
  let frontSpeed = 0;
  let lastFront = 0;

  const stage: FoilStage = {
    cloth,
    glow: 0,
    lean: { x: 0, y: 0 },
    cards: [],
    finger: null,
    throwStrip: cloth.throwStrip,
    drop() {
      cloth.drop();
      if (droppedFor < 0) droppedFor = 0;
    },
    get gone() {
      return droppedFor > 1.1;
    },
    place(next, size) {
      at = next;
      page = size;
      dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      const w = Math.round(size.w * dpr);
      const h = Math.round(size.h * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    },
    frame(dt) {
      time += dt;
      const ease = 1 - Math.exp(-dt * 9);
      glow += (stage.glow - glow) * ease;
      // Untouched, the light wanders, so a sealed pack is never a still picture.
      lean.x += (stage.lean.x + 0.16 * Math.sin(time * 0.7) - lean.x) * ease;
      lean.y += (stage.lean.y + 0.1 * Math.sin(time * 0.53 + 1) - lean.y) * ease;
      const want = stage.finger
        ? { x: (stage.finger.y - 0.5) * 0.16, y: (stage.finger.x - 0.5) * 0.3 }
        : { x: 0.02 * Math.sin(time * 0.9), y: 0.05 * Math.sin(time * 0.7) };
      turn.x += (want.x - turn.x) * ease;
      turn.y += (want.y - turn.y) * ease;
      // Upright before a card is out: the mouth is where the cards were told it is.
      const upright = Math.min(1, cloth.front / 0.4);
      roll += ((PACK_LEAN * Math.PI * (1 - upright)) / 180 - roll) * ease;
      cloth.pose.turnX = turn.x;
      cloth.pose.turnY = turn.y;
      if (droppedFor >= 0) {
        droppedFor += dt;
        crush = Math.min(1, droppedFor / 0.35);
      }
      cloth.step(dt);
      const moved = Math.max(0, cloth.front - lastFront) / Math.max(dt, 0.001);
      lastFront = cloth.front;
      frontSpeed += (Math.min(1, moved * 0.9) - frontSpeed) * (1 - Math.exp(-dt * 14));
      draw();
    },
    stop() {
      dropContext(gl);
    },
  };

  /** A uniform's place, or null for one the compiler dropped, which GL ignores. */
  const spot = (from: Record<string, WebGLUniformLocation | null>, name: string) =>
    from[name] ?? null;

  function drawFoil() {
    if (!gl) return;
    const u = (name: string) => spot(f, name);
    gl.useProgram(foil);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.uniform1i(u("uArt"), 0);
    gl.uniform1i(u("uCreases"), 1);
    gl.uniform4f(u("uPlace"), at.cx, at.cy, at.w, CAMERA);
    gl.uniform2f(u("uPage"), page.w, page.h);
    gl.uniform1f(u("uRoll"), roll);
    gl.uniform2f(u("uLean"), lean.x, lean.y);
    gl.uniform1f(u("uFront"), cloth.front >= 1 ? 1.2 : cloth.front);
    gl.uniform1f(u("uCut"), cut);
    gl.uniform1f(u("uSeed"), seedNumber);
    gl.uniform1f(u("uGlow"), glow);
    gl.uniform1f(u("uDpr"), dpr);
    const cards = stage.cards.slice(0, 4);
    const spots = new Float32Array(16);
    cards.forEach((c, i) => {
      const a = (c.rotate * Math.PI) / 180;
      spots.set([c.cx, c.cy, Math.cos(a), Math.sin(a)], i * 4);
    });
    const [first] = cards;
    gl.uniform4fv(u("uCards"), spots);
    gl.uniform2f(u("uCardHalf"), first ? first.w / 2 : 0, first ? first.h / 2 : 0);
    gl.uniform1f(u("uCardCount"), cards.length);
    for (const buffers of sheets) {
      const { sheet, data, live, vao, count } = buffers;
      writeSheet(buffers);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, live);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
      gl.uniform1f(u("uStrip"), sheet.part === "strip" ? 1 : 0);
      gl.uniform1f(u("uSide"), sheet.side);
      gl.uniform1f(u("uCrush"), sheet.part === "strip" ? 0 : crush);
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
    }
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  }

  function drawLight() {
    if (!gl) return;
    const u = (name: string) => spot(g, name);
    gl.useProgram(glowing);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniform4f(u("uPlace"), at.cx, at.cy, at.w, CAMERA);
    gl.uniform2f(u("uPage"), page.w, page.h);
    // The light belongs to the pack, so it goes out as the wrapper is let go of.
    gl.uniform1f(u("uGlow"), droppedFor < 0 ? glow : glow * Math.max(0, 1 - droppedFor * 3));
    gl.uniform1f(u("uFront"), cloth.front);
    gl.uniform1f(u("uTime"), time);
    gl.uniform1f(u("uCut"), cut);
    const held = 0.25 * Math.min(1, cloth.front * 20);
    gl.uniform1f(u("uSpark"), cloth.front < 1 ? held + frontSpeed : 0);
    gl.bindVertexArray(quad);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function draw() {
    if (!gl) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (stage.gone) return;
    drawFoil();
    if (glow > 0.004 || frontSpeed > 0.01) drawLight();
    gl.bindVertexArray(null);
  }

  return stage;
}
