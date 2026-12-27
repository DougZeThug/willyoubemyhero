/** Curves to draw: parsing the traced outlines, bending them, and blending drawn ones. */

/** Start point, then two handles and an end point for every curve, all in one row. */
export type Outline = readonly number[];

export function parse(source: string): Outline[] {
  return source.split("|").map((part) => part.split(" ").map(Number));
}

type Bend = (x: number, y: number) => readonly [number, number];

/** Lays the outlines down as the current path, each point bent on its way. */
export function lay(ctx: Ctx, outlines: readonly Outline[], bend?: Bend): void {
  ctx.beginPath();
  for (const o of outlines) {
    const at = (i: number) => (bend ? bend(o[i], o[i + 1]) : ([o[i], o[i + 1]] as const));
    const start = at(0);
    ctx.moveTo(start[0], start[1]);
    for (let i = 2; i < o.length; i += 6) {
      const a = at(i);
      const b = at(i + 2);
      const c = at(i + 4);
      ctx.bezierCurveTo(a[0], a[1], b[0], b[1], c[0], c[1]);
    }
    ctx.closePath();
  }
}

/** The page's canvas and a worker's have the same pen for everything used here. */
export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** A weighted mix of outlines that have the same number of curves. */
export function blend(parts: readonly (readonly [Outline, number])[]): number[] {
  let total = 0;
  for (const [, weight] of parts) total += weight;
  const out = new Array<number>(parts[0][0].length).fill(0);
  for (const [outline, weight] of parts) {
    const share = weight / (total || 1);
    for (let i = 0; i < out.length; i += 1) out[i] += outline[i] * share;
  }
  return out;
}

export type Point = readonly [number, number];

/** A smooth line through points, for limbs and lines that bend from frame to frame. */
export function through(ctx: Ctx, points: readonly Point[]): void {
  const last = points.length - 1;
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < last; i += 1) {
    const [x, y] = points[i];
    const next = points[i + 1];
    ctx.quadraticCurveTo(x, y, (x + next[0]) / 2, (y + next[1]) / 2);
  }
  ctx.lineTo(points[last][0], points[last][1]);
}

/** Points along a two-handled curve, with the direction it is heading at each. */
export function sample(
  [ax, ay]: Point,
  [bx, by]: Point,
  [cx, cy]: Point,
  [dx, dy]: Point,
  count: number,
): { x: number; y: number; nx: number; ny: number }[] {
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count;
    const u = 1 - t;
    const x = u * u * u * ax + 3 * u * u * t * bx + 3 * u * t * t * cx + t * t * t * dx;
    const y = u * u * u * ay + 3 * u * u * t * by + 3 * u * t * t * cy + t * t * t * dy;
    const vx = u * u * (bx - ax) + 2 * u * t * (cx - bx) + t * t * (dx - cx);
    const vy = u * u * (by - ay) + 2 * u * t * (cy - by) + t * t * (dy - cy);
    const length = Math.hypot(vx, vy) || 1;
    return { x, y, nx: -vy / length, ny: vx / length };
  });
}
