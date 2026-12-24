// The small WebGL2 pieces the stage is put together from.
import { nth } from "./timeline";

export type Program = {
  program: WebGLProgram;
  u: (name: string) => WebGLUniformLocation | null;
};
export type Mesh = { vao: WebGLVertexArrayObject; n: number };
/** One shape drawn many times over, each copy with its own numbers. */
export type Many = Mesh & { buffer: WebGLBuffer; floats: number };

/** Bound by hand, because one shape is drawn by several programs and they have to agree. */
const ATTRIBUTES = ["aUv", "aPos", "aCol", "aKind", "aBox", "aAt", "aLook"];

/** Sent off without waiting: asking whether it linked is what makes the page stop for it. */
export function startProgram(gl: WebGL2RenderingContext, vert: string, frag: string): Program {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vert],
    [gl.FRAGMENT_SHADER, frag],
  ] as const) {
    const shader = gl.createShader(type);
    // Only a lost context has none to give, and that is found when the link is checked.
    if (!shader) continue;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  for (const [i, name] of ATTRIBUTES.entries()) gl.bindAttribLocation(program, i, name);
  gl.linkProgram(program);
  const seen = new Map<string, WebGLUniformLocation | null>();
  return {
    program,
    u(name) {
      if (!seen.has(name)) seen.set(name, gl.getUniformLocation(program, name));
      return seen.get(name) ?? null;
    },
  };
}

export function linked(gl: WebGL2RenderingContext, { program }: Program): boolean {
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return true;
  if (!gl.isContextLost()) {
    const why = gl.getAttachedShaders(program)?.map((s) => gl.getShaderInfoLog(s) ?? "");
    console.error("intro shader did not link", gl.getProgramInfoLog(program), why?.join(" "));
  }
  return false;
}

/** A rectangle from 0 to 1, cut into cells so its corners can stand at different depths. */
export function grid(gl: WebGL2RenderingContext, nx: number, ny: number): Mesh {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const points = new Float32Array((nx + 1) * (ny + 1) * 2);
  for (let y = 0, i = 0; y <= ny; y++)
    for (let x = 0; x <= nx; x++, i += 2) points.set([x / nx, y / ny], i);
  const ids = new Uint32Array(nx * ny * 6);
  for (let y = 0, i = 0; y < ny; y++)
    for (let x = 0; x < nx; x++, i += 6) {
      const a = y * (nx + 1) + x;
      ids.set([a, a + 1, a + nx + 1, a + 1, a + nx + 2, a + nx + 1], i);
    }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ids, gl.STATIC_DRAW);
  return { vao, n: ids.length };
}

/** `attributes`: where each one goes in ATTRIBUTES, and how many numbers it takes. */
export function many(
  gl: WebGL2RenderingContext,
  attributes: readonly (readonly [location: number, size: number])[],
): Many {
  const base = grid(gl, 1, 1);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  const floats = attributes.reduce((n, [, size]) => n + size, 0);
  let at = 0;
  for (const [location, size] of attributes) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, floats * 4, at);
    gl.vertexAttribDivisor(location, 1);
    at += size * 4;
  }
  return { ...base, buffer, floats };
}

export type TextureOptions = {
  mip?: boolean;
  nearest?: boolean;
  wrap?: "clamp" | "repeat" | "mirror";
  premultiply?: boolean;
};
export type Pixels = { w: number; h: number; data: Uint8Array };

export function texture(
  gl: WebGL2RenderingContext,
  source: HTMLImageElement | HTMLCanvasElement | Pixels,
  { mip = false, nearest = false, wrap = "clamp", premultiply = false }: TextureOptions = {},
): WebGLTexture {
  const made = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, made);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
  // Several of these are measurements, not colours, and must arrive as they were written.
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  if ("data" in source) {
    const { w, h, data } = source;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  } else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  const edge = { clamp: gl.CLAMP_TO_EDGE, repeat: gl.REPEAT, mirror: gl.MIRRORED_REPEAT }[wrap];
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, edge);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, edge);
  if (mip) gl.generateMipmap(gl.TEXTURE_2D);
  const near = nearest ? gl.NEAREST : gl.LINEAR;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : near);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, near);
  return made;
}

/** Card to clock face, from three of its corners. Column by column, as WebGL reads a matrix. */
export function onto(corners: readonly (readonly [number, number])[]): number[] {
  const [ax, ay] = nth(corners, 0);
  const [bx, by] = nth(corners, 1);
  const [cx, cy] = nth(corners, 2);
  const ux = bx - ax;
  const uy = by - ay;
  const vx = cx - ax;
  const vy = cy - ay;
  const d = ux * vy - uy * vx;
  return [
    vy / d,
    -uy / d,
    0,
    -vx / d,
    ux / d,
    0,
    (ay * vx - ax * vy) / d,
    (ax * uy - ay * ux) / d,
    1,
  ];
}
