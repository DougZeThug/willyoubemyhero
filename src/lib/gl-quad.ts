// A canvas with one rectangle on it and one shader over that: all a light effect
// needs. card-light.ts carries textures and more state, so it has its own.

export type GlQuad = {
  gl: WebGL2RenderingContext;
  uniform: (name: string) => WebGLUniformLocation | null;
  stop: () => void;
};

export function linkProgram(
  gl: WebGL2RenderingContext,
  vert: string,
  frag: string,
): WebGLProgram | null {
  const made = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, vert],
    [gl.FRAGMENT_SHADER, frag],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(made, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(made);
  if (gl.getProgramParameter(made, gl.LINK_STATUS)) return made;
  // A lost context fails to link too, and has nothing to say about why.
  if (!gl.isContextLost()) {
    const why = gl.getAttachedShaders(made)?.map((s) => gl.getShaderInfoLog(s) ?? "");
    console.error("shader did not link", gl.getProgramInfoLog(made), why?.join(" "));
  }
  return null;
}

/** Give the GPU back now: a browser keeps only so many contexts, and is slow to collect them. */
export function dropContext(gl: WebGL2RenderingContext) {
  gl.getExtension("WEBGL_lose_context")?.loseContext();
}

/** A context and program drawing a full rectangle, or null where WebGL2 is not to be had. */
export function mountQuad(canvas: HTMLCanvasElement, vert: string, frag: string): GlQuad | null {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false });
  if (!gl) return null;
  const made = linkProgram(gl, vert, frag);
  if (!made) {
    dropContext(gl);
    return null;
  }
  gl.useProgram(made);
  gl.bindVertexArray(gl.createVertexArray());
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const found = new Map<string, WebGLUniformLocation | null>();
  return {
    gl,
    uniform(name) {
      if (!found.has(name)) found.set(name, gl.getUniformLocation(made, name));
      return found.get(name) ?? null;
    },
    stop: () => dropContext(gl),
  };
}
