// A print that is not card shaped, held up: all of it, and the card going on beside it. jsdom
// decodes nothing, so the size a browser would have read is put on the picture by hand.
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CardPicture } from "./card-picture";

function loaded(w: number, h: number, src: string) {
  const img = screen.getByAltText<HTMLImageElement>("Kit Cobble");
  for (const [key, value] of Object.entries({
    naturalWidth: w,
    naturalHeight: h,
    complete: true,
    currentSrc: src,
  }))
    Object.defineProperty(img, key, { value, configurable: true });
  fireEvent.load(img);
  return img;
}
const strips = () => screen.queryAllByTestId("card-surround");

describe("CardPicture", () => {
  it("shows a two by three print whole, between two strips of its own edge", () => {
    render(<CardPicture whole src="/tall.webp" alt="Kit Cobble" />);
    // Nothing is known of it yet, and a card that is card shaped must not move when it is.
    expect(screen.getByAltText("Kit Cobble")).toHaveClass("object-cover");
    expect(loaded(1000, 1500, "/tall.webp")).toHaveClass("object-contain");
    expect(strips()).toHaveLength(2);
    for (const strip of strips()) expect(strip).toHaveAttribute("aria-hidden");
  });

  it.each([
    ["is card shaped", true, 1000, 1400],
    ["is only being shown on a shelf", false, 1000, 1500],
  ])("fills the card with one that %s", (_, whole, w, h) => {
    render(<CardPicture whole={whole} src="/art.webp" alt="Kit Cobble" />);
    expect(loaded(w, h, "/art.webp")).toHaveClass("object-cover");
    expect(strips()).toHaveLength(0);
  });

  it("takes away what stood in for a whole print once it is there", () => {
    // A smaller size of it, trimmed to the card: it would show beside the print, over the strips.
    const style = { filter: "saturate(1.06)", background: "url(/small.webp) center / cover" };
    render(<CardPicture whole src="/tall.webp" alt="Kit Cobble" style={style} />);
    const img = screen.getByAltText("Kit Cobble");
    expect(img.style.background).toContain("small.webp");
    loaded(1000, 1500, "/tall.webp");
    expect(img.style.background).toBe("");
    expect(img.style.filter).toBe("saturate(1.06)");
  });

  it("measures the next print anew: front and back need not be one shape", () => {
    const { rerender } = render(<CardPicture whole src="/tall.webp" alt="Kit Cobble" />);
    loaded(1000, 1500, "/tall.webp");
    rerender(<CardPicture whole src="/back.webp" alt="Kit Cobble" />);
    expect(loaded(1000, 1400, "/back.webp")).toHaveClass("object-cover");
    expect(strips()).toHaveLength(0);
  });
});
