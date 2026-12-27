/** Curves to draw: parsing the traced outlines, bending them, and blending drawn ones. */

/** Start point, then two handles and an end point for every curve, all in one row. */
export type Outline = readonly number[];

export function parse(source: string): Outline[] {
  return source.split("|").map((part) => part.split(" ").map(Number));
}

export type Point = readonly [number, number];

/**
 * The point that starts at a place in the row. Rows are traced in whole curves, so there
 * is always one to find.
 */
export const pointAt = (outline: Outline, i: number): Point => [
  outline[i] ?? 0,
  outline[i + 1] ?? 0,
];

type Bend = (x: number, y: number) => Point;

/** Lays the outlines down as the current path, each point bent on its way. */
export function lay(ctx: Ctx, outlines: readonly Outline[], bend?: Bend): void {
  ctx.beginPath();
  for (const o of outlines) {
    const at = (i: number) => (bend ? bend(...pointAt(o, i)) : pointAt(o, i));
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
  const total = parts.reduce((sum, [, weight]) => sum + weight, 0) || 1;
  const [first] = parts;
  return (first?.[0] ?? []).map((_, i) =>
    parts.reduce((sum, [outline, weight]) => sum + (outline[i] ?? 0) * (weight / total), 0),
  );
}

/** A smooth line through points, for limbs and lines that bend from frame to frame. */
export function through(ctx: Ctx, points: readonly Point[]): void {
  ctx.beginPath();
  const [start] = points;
  const end = points.at(-1);
  if (!start || !end) return;
  ctx.moveTo(start[0], start[1]);
  points.slice(1, -1).forEach(([x, y], i) => {
    const next = points[i + 2] ?? end;
    ctx.quadraticCurveTo(x, y, (x + next[0]) / 2, (y + next[1]) / 2);
  });
  ctx.lineTo(end[0], end[1]);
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
