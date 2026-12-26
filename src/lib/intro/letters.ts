// The name: two lines across the screen, then home into the nameplate.
import type { IntroMeta, Rect } from "./intro-file";
import { onScreen, type Lens } from "./lens";
import { T, clamp, hit, inCubic, inOut, mix, nth, ramp, rnd, smooth, type Frame } from "./timeline";
import type { Show, ShowLetter, ShowLine } from "./show-script";
import { trackAt } from "./tracks";
import type { Scene } from "./types";

/** One line of the name: its box on the card, then how large and how high it stands on screen. */
type Line = {
  x0: number;
  x1: number;
  y0: number;
  tall: number;
  n: number;
  s: number;
  cx: number;
  cy: number;
  roll: number;
};

function onCard(meta: IntroMeta, row: number) {
  const its = meta.letters.filter((l) => l[4] === row);
  const y0 = Math.min(...its.map((l) => l[1]));
  const y1 = Math.max(...its.map((l) => l[3]));
  return {
    x0: nth(its, 0)[0],
    x1: Math.max(...its.map((l) => l[2])),
    y0,
    tall: y1 - y0,
    n: its.length,
  };
}

/** Where the two lines stand on this screen; `own`: where this film wants them instead. */
export function nameLines(
  meta: IntroMeta,
  { w, h }: Pick<Lens, "w" | "h">,
  own?: Show["letters"]["lines"],
): readonly [first: Line, last: Line] {
  const first = onCard(meta, 0);
  const last = onCard(meta, 1);
  const wide = Math.min(w * 0.9, h * 0.62);
  // Long names fill the width, short ones stop at a height that leaves the hands in view.
  const big = Math.min(wide / (last.x1 - last.x0), (h * 0.15) / last.tall);
  const top = Math.min(wide / (first.x1 - first.x0), big * 1.5, (h * 0.165) / first.tall);
  const foot = h - Math.max(40, h * 0.062);
  const mid = { cx: w / 2, roll: 0 };
  const lines = [
    { ...first, ...mid, s: top, cy: foot - last.tall * big - 13 - (first.tall * top) / 2 },
    { ...last, ...mid, s: big, cy: foot - (last.tall * big) / 2 },
  ] as const;
  if (!own) return lines;
  const placed = (l: Line, { x, y, s, roll }: ShowLine): Line => ({
    ...l,
    s: l.s * s,
    cx: w / 2 + x * w,
    cy: y === undefined ? l.cy : y * h,
    roll,
  });
  return [placed(lines[0], own[0]), placed(lines[1], own[1])];
}

type Glyph = {
  x: number;
  y: number;
  s: number;
  roll: number;
  a: number;
  heat: number;
  printed: number;
  /** Seen from the side: above 0 narrower, below 0 lower. */
  thin: number;
  /** How far its sides still reach back into the dark. */
  depth: number;
  box: Rect;
  /** Which letter it is, and the top and the height of its line on the card. */
  tag: [number, number, number];
};

function glyph(
  i: number,
  f: Frame,
  { look, meta }: Scene,
  lens: Lens,
  both: readonly [Line, Line],
) {
  const { t } = f;
  const [x0, y0, x1, y1, line] = nth(meta.letters, i);
  const first = line === 0;
  const l = first ? both[0] : both[1];
  // where it stands across the screen, and where it is printed
  const bigX = lens.w / 2 + ((x0 + x1) / 2 - (l.x0 + l.x1) / 2) * l.s;
  const bigY = l.cy + ((y0 + y1) / 2 - l.y0 - l.tall / 2) * l.s;
  const [hx, hy] = onScreen(lens, (x0 + x1) / 2, (y0 + y1) / 2);

  const at = first ? T.name[0] : T.name[1];
  const row = first ? i : i - both[0].n;
  const land = at + (row - (l.n - 1) / 2) * 0.006;
  const k = ramp(t, land - 0.15, land);
  // thrown at the wall: big and fast, a hair past, then still
  const settle =
    t > land
      ? 1 - 0.045 * Math.exp(-(t - land) * 16) * Math.cos((t - land) * 46)
      : 1 + (first ? (look.slam ?? 1.5) : 1.5) * (1 - k * k);
  const leave = T.stamp - 0.62 + i * 0.012;
  const go = inOut(ramp(t, leave, T.stamp - 0.14));
  // They gather over the plate, then drop into it together.
  const over = go * (1 - inCubic(ramp(t, T.stamp - 0.16, T.stamp)));
  const drift = 1 + 0.02 * ramp(t, land, T.close[0]);
  const arc = Math.sin(go * Math.PI);
  const cx = lens.w / 2;
  const made: Glyph = {
    x: mix(cx + (bigX - cx) * settle * drift, hx + (hx - cx) * 0.22 * over, go) + f.camera.jx * 0.6,
    y:
      mix(bigY + (t < land ? (1 - k * k) * -lens.h * 0.12 : 0), hy - 16 * over, go) -
      arc * 26 +
      f.camera.jy * 0.6,
    s:
      Math.exp(mix(Math.log(l.s * settle * drift), Math.log(lens.view[2]), go)) * (1 + 0.22 * over),
    roll: (rnd(i * 7) - 0.5) * 0.5 * arc,
    a: clamp(k * 9),
    heat: hit(t, land, 0.06) * +(t >= land),
    printed: smooth(ramp(t, T.stamp - 0.06, T.stamp + 0.08)),
    thin: 0,
    depth: Math.max(1 - go, over * 0.8) * clamp(k * 2),
    box: [x0, y0, x1 - x0, y1 - y0],
    tag: [i, l.y0, l.tall],
  };
  return made;
}

/** The same for a film that moves its letters itself. */
function ownGlyph(
  i: number,
  its: ShowLetter,
  { deep }: Show["letters"],
  f: Frame,
  { meta }: Scene,
  lens: Lens,
  both: readonly [Line, Line],
): Glyph {
  const [x0, y0, x1, y1, line] = nth(meta.letters, i);
  const l = line === 0 ? both[0] : both[1];
  const now = (track: ShowLetter["x"]) => trackAt(track, f.t);
  const tall = l.tall * l.s;
  // along its line, which may be tilted
  const along = ((x0 + x1) / 2 - (l.x0 + l.x1) / 2) * l.s + now(its.x) * tall;
  const down = ((y0 + y1) / 2 - l.y0 - l.tall / 2) * l.s + now(its.y) * tall;
  const c = Math.cos(l.roll);
  const n = Math.sin(l.roll);
  const [hx, hy] = onScreen(lens, (x0 + x1) / 2, (y0 + y1) / 2);
  const go = now(its.go);
  return {
    x: mix(l.cx + along * c - down * n + f.camera.jx * 0.6, hx, go),
    y: mix(l.cy + along * n + down * c + f.camera.jy * 0.6, hy, go),
    s: Math.exp(mix(Math.log(l.s), Math.log(lens.view[2]), go)) * now(its.s),
    roll: now(its.roll) + l.roll * (1 - go),
    a: clamp(now(its.a)),
    heat: now(its.heat),
    printed: smooth(f.printed),
    thin: its.thin === undefined ? 0 : now(its.thin),
    depth: (1 - clamp(go)) * deep,
    box: [x0, y0, x1 - x0, y1 - y0],
    tag: [i, l.y0, l.tall],
  };
}

/** Every letter as it is at this moment. */
export function nameLetters(f: Frame, scene: Scene, lens: Lens): Glyph[] {
  const own = scene.show?.letters;
  const both = nameLines(scene.meta, lens, own?.lines);
  return scene.meta.letters.map((_, i) =>
    own ? ownGlyph(i, nth(own.each, i), own, f, scene, lens, both) : glyph(i, f, scene, lens, both),
  );
}

/** How many layers the sides of the letters are drawn in. */
const DEEP = 9;
/** Room round each letter for its rim. */
const MARGIN = 2.7;
/** Numbers a letter takes: which it is, its box on the card, where it goes, and how it looks. */
export const GLYPH_ATTRIBUTES = [
  [1, 4],
  [4, 4],
  [5, 4],
  [6, 4],
] as const;

/** Every letter that shows at this moment, back to front, sixteen numbers each. */
export function nameGlyphs(f: Frame, scene: Scene, lens: Lens): number[] {
  if (f.printed >= 1 || (!scene.show && f.t < T.name[0] - 0.16)) return [];
  const { fine = 1 } = scene.meta;
  const margin = MARGIN / fine;
  const all = nameLetters(f, scene, lens);
  const rows: number[] = [];
  const put = (g: Glyph, side: number, dx: number, dy: number, scale: number) => {
    const [x, y, w, h] = g.box;
    rows.push(...g.tag, g.thin, x - margin, y - margin, w + 2 * margin, h + 2 * margin);
    rows.push(g.x + dx, g.y + dy, g.s * scale, g.roll, side, g.a, g.heat, g.printed);
  };
  for (let d = DEEP; d > 0; d--)
    for (const g of all)
      if (g.depth > 0.02 && g.a > 0)
        put(
          g,
          d / DEEP,
          (lens.w / 2 - g.x) * 0.0022 * d * g.depth,
          (1.15 * d * g.s * 0.62 * g.depth) / fine,
          1 - 0.0022 * d * g.depth,
        );
  for (const g of all) if (g.a > 0) put(g, 0, 0, 0, 1);
  return rows;
}
