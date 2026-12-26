// How a film gives way to the card it was about: the numbers, apart from the screen that
// draws them, because where one box ends up on another can be checked without a browser.

/**
 * From the film's last frame to the card lying there by itself. The card crosses a good
 * part of the screen in the first 0.4 s of it, and in less than that it looks like a cut.
 */
export const FILM_LANDS_MS = 560;

/**
 * How a card turns when its film has already shown it: it simply lies there face up, and
 * its shine waits until the film is off it.
 *
 * Only until somebody turns it by hand, and changed in that very turn. The light and the
 * punch of a turn are CSS animations as long as `flipMs`, so a longer one given to a card
 * at rest would start them again over a card that is not moving.
 */
export const FILM_TURN = { flipMs: 0, shineDelayMs: FILM_LANDS_MS };

export type Box = { x: number; y: number; w: number; h: number };

/**
 * What puts the card in a film's last frame onto the card on the page.
 *
 * `clip` cuts the frame down to the card, and the move and the scale then carry what is
 * left to `to`. The card on the page is always 5:7 and shows its art `object-cover`, and
 * the film's card is as tall as its art, so the two share a middle and whatever sticks
 * out is cut away.
 */
export function landOn(frame: { w: number; h: number }, from: Box, to: Box) {
  const scale = Math.max(to.w / from.w, to.h / from.h);
  const w = to.w / scale;
  const h = to.h / scale;
  const left = from.x + (from.w - w) / 2;
  const top = from.y + (from.h - h) / 2;
  return {
    scale,
    x: to.x - left * scale,
    y: to.y - top * scale,
    clip: { top, right: frame.w - left - w, bottom: frame.h - top - h, left },
  };
}
