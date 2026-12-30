import type { Place } from "./lens";

/**
 * Where the finished card stands: as large as fits, with room under it for a row of buttons. Apart
 * from the engine, for a page that puts a card there with no film before it.
 */
export function introPlace(w: number, h: number, card: { W: number; H: number }): Place {
  const cw = Math.min(w * 0.88, 460, ((h - 132) * card.W) / card.H);
  const ch = (cw * card.H) / card.W;
  return { w: cw, h: ch, x: (w - cw) / 2, y: Math.max(16, (h - 84 - ch) / 2) };
}
