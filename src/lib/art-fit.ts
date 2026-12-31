// How a card's picture sits in the card.
//
// Every card in the app is five by seven, and nearly all of the art is drawn to that. Some of the
// older prints are not: two by three, mostly, with lettering right along the edge. On a shelf, on
// the stand and under a film they are trimmed to the card like all the others. Held up to be
// looked at, the whole print shows, and what is left of the card beside it goes on in the colours
// of the print's own edge.
//
// The <img> and the light over it (card-light.ts) both ask here, because the light draws the
// picture itself once it has depth: with two answers, a card would change size as it lights up.

/**
 * Standard trading card is 2.5in x 3.5in, and every card in the app is that shape, full stop. The
 * frame used to take its ratio from whatever the art happened to be exported at, which left the
 * vault grid with tiles of subtly different heights.
 */
export const CARD_ASPECT = 5 / 7;

/**
 * Off by less than this there is nothing to save: half a percent at either end, which is less
 * than the card's own line takes. Fitted, such a print would only have a hair beside it.
 */
const NEAR_ENOUGH = 0.01;

type Size = { w: number; h: number };

/** Whether showing all of this print takes room beside it. */
export const needsRoom = (artAspect: number) =>
  Number.isFinite(artAspect) &&
  artAspect > 0 &&
  Math.abs(artAspect / CARD_ASPECT - 1) > NEAR_ENOUGH;

/**
 * Where the art is under each point of its box: scale x, scale y, offset x, offset y.
 *
 * The part `object-fit: cover` shows or, asked for all of it, the same for `contain`: then the
 * scale is over 1 and the points beside the print are past its edge, where a clamped texture has
 * the colour of the edge.
 */
export function artCrop(
  art: Size,
  box: Size,
  whole = false,
): readonly [number, number, number, number] {
  const off = art.w / art.h / (box.w / box.h);
  const fit = whole && needsRoom(art.w / art.h);
  const sx = fit ? Math.max(1, 1 / off) : Math.min(1, 1 / off);
  const sy = fit ? Math.max(1, off) : Math.min(1, off);
  return [sx, sy, (1 - sx) / 2, (1 - sy) / 2];
}

/** The same in the card's own terms: how much of it, at either end, is not the print. */
export function room(artAspect: number): { side: "x" | "y"; share: number } {
  const off = artAspect / CARD_ASPECT;
  return off < 1 ? { side: "x", share: (1 - off) / 2 } : { side: "y", share: (1 - 1 / off) / 2 };
}
