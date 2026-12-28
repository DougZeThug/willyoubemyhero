import type { IntroMeta, Rect, V3 } from "./intro-file";
import { mix, type Frame } from "./timeline";

/** So far may that hand slide, in the card's own pixels. */
const SLIDE = 9;

/** Where the finished card stands, in CSS pixels. */
export type Place = { x: number; y: number; w: number; h: number };

/** From the card's own pixels to the screen's. The shaders do the same sum. */
export type Lens = {
  w: number;
  h: number;
  card: Place;
  /** From here the layers line up into the printed card; from anywhere else they open up. */
  home: V3;
  /** What is in the middle, CSS pixels per card pixel, and how far the picture is tilted. */
  view: [number, number, number, number];
  /** Where that middle is on the screen, and the screen's size. */
  screen: Rect;
  eye: V3;
  /** The whole picture made narrower or lower, round its middle. */
  warp: readonly [number, number];
};

export function createLens(): Lens {
  return {
    w: 1,
    h: 1,
    card: { x: 0, y: 0, w: 559, h: 800 },
    home: [350, 430, 1500],
    view: [0, 0, 1, 0],
    screen: [0, 0, 1, 1],
    eye: [350, 430, 1500],
    warp: [1, 1],
  };
}

/** Points it where this frame looks from, on its way to the finished card in its place. */
export function aim(lens: Lens, f: Frame, meta: IntroMeta) {
  const { w, h, card, home } = lens;
  lens.warp = f.warp;
  // Wide screens keep the whole height of the picture and let the dark have the sides.
  const full = Math.min(Math.max(w / 300, h / 560), h / 548);
  const cardZoom = card.w / meta.W;
  const k = meta.whole ? 1 : f.closing;
  const zoom = Math.exp(mix(Math.log(full * f.camera.zoom), Math.log(cardZoom), k));
  lens.view = [
    mix(f.camera.fx, meta.W / 2, k),
    mix(f.camera.fy, meta.H / 2, k),
    zoom,
    f.camera.roll,
  ];
  lens.screen = [
    mix(w / 2, card.x + card.w / 2, k) + f.camera.jx,
    mix(h / 2, card.y + card.h / 2, k) + f.camera.jy,
    w,
    h,
  ];
  const [x, y, z] = f.camera.eye;
  lens.eye = [mix(x, home[0], k), mix(y, home[1], k), mix(z, home[2], k)];
}

export function onScreen(
  { view, screen, warp }: Lens,
  x: number,
  y: number,
): readonly [number, number] {
  const sx = (x - view[0]) * view[2];
  const sy = (y - view[1]) * view[2];
  const c = Math.cos(view[3]);
  const k = Math.sin(view[3]);
  return [(sx * c - sy * k) * warp[0] + screen[0], (sx * k + sy * c) * warp[1] + screen[1]];
}

/** Where a point at that depth is seen on the card's plane, and how much larger. */
export function throughEye(
  { home, eye }: Lens,
  x: number,
  y: number,
  z: number,
): readonly [number, number, number] {
  const lx = home[0] + ((x - home[0]) * (home[2] - z)) / home[2];
  const ly = home[1] + ((y - home[1]) * (home[2] - z)) / home[2];
  const k = eye[2] / Math.max(eye[2] - z, 60);
  return [eye[0] + (lx - eye[0]) * k, eye[1] + (ly - eye[1]) * k, k];
}

/**
 * How deep someone may be drawn. A hand held out slides across the body behind it as the eye leaves
 * its place, and what it uncovers was never painted: the print there is only pulled long. So the
 * further the eye goes, the flatter they become. `reach` is how far that hand comes forward.
 */
export function depthOf(lens: Lens, [x, y, w, h]: Rect, z: number, reach: number): number {
  const at = [x + w / 2, y + 0.4 * h] as const;
  const [nearX, nearY] = throughEye(lens, ...at, z + reach);
  const [farX, farY] = throughEye(lens, ...at, z);
  return Math.min(1, SLIDE / Math.max(Math.hypot(nearX - farX, nearY - farY), 1e-6));
}
