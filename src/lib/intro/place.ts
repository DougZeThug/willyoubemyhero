import type { Place } from "./lens";

/** Between the card and what stands under it. */
const CLEAR = 20;
const TOP = 16;
/** Smaller than this it is no card to look at any more, however large the letters under it are. */
const LEAST = 80;

/**
 * Where the finished card stands: as large as fits, with room under it for a row of buttons. Apart
 * from the engine, for a page that puts a card there with no film before it.
 *
 * `foot` is how much really stands there, up from the lower edge. With large letters that can be
 * two rows, and then the card goes up out of their way, and gets smaller only where up is not enough.
 */
export function introPlace(w: number, h: number, card: { W: number; H: number }, foot = 0): Place {
  const cw = Math.min(w * 0.88, 460, ((h - 132) * card.W) / card.H);
  const ch = (cw * card.H) / card.W;
  const y = Math.max(TOP, (h - 84 - ch) / 2);
  const room = h - foot - CLEAR;
  if (y + ch <= room) return { w: cw, h: ch, x: (w - cw) / 2, y };
  const fits = Math.min(ch, Math.max(LEAST, room - TOP));
  const wide = (fits * card.W) / card.H;
  return { w: wide, h: fits, x: (w - wide) / 2, y: Math.max(TOP, room - fits) };
}
