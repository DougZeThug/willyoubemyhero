export const CLOCK_FACE = { width: 320, height: 112 };

/** Which of its seven strokes each digit lights. */
const STROKES = [
  "abcdef",
  "bc",
  "abged",
  "abgcd",
  "fgbc",
  "afgcd",
  "afgedc",
  "abc",
  "abcdefg",
  "abcdfg",
];

const isDigit = (ch: string) => ch >= "0" && ch <= "9";

const H = 92;
/** How thick a stroke is. */
const G = 11;

/** From where to where each stroke of a digit goes, for one that starts at `x` and is `w` wide. */
function strokes(x: number, w: number): Record<string, readonly [number, number, number, number]> {
  const left = x + G / 2;
  const right = x + w * 0.8 - G / 2;
  const top = G / 2;
  const mid = H / 2;
  const low = H - G / 2;
  const e = G * 0.42;
  return {
    a: [left + e, top, right - e, top],
    b: [right, top + e, right, mid - e],
    c: [right, mid + e, right, low - e],
    d: [left + e, low, right - e, low],
    e: [left, mid + e, left, low - e],
    f: [left, top + e, left, mid - e],
    g: [left + e, mid, right - e, mid],
  };
}

/** A scoreboard clock, white on black; the shader gives it the board's own colour. */
export function paintClockFace(c: CanvasRenderingContext2D, text: string) {
  c.globalCompositeOperation = "source-over";
  c.fillStyle = "#000";
  c.fillRect(0, 0, CLOCK_FACE.width, CLOCK_FACE.height);
  c.save();
  c.translate(16, 10);
  c.transform(1, 0, -0.1, 1, 10, 0);
  // a colon or a point is as wide as this much of a digit
  const thin = 0.42;
  const wide = [...text].reduce((n, ch) => n + (isDigit(ch) ? 1 : thin), 0);
  const w = 284 / wide;
  c.lineWidth = G;
  c.lineCap = "butt";
  c.strokeStyle = "#fff";
  c.fillStyle = "#fff";
  c.shadowColor = "#fff";
  c.shadowBlur = 9;
  let x = 0;
  for (const ch of text) {
    const lit = isDigit(ch) ? STROKES[Number(ch)] : undefined;
    if (lit === undefined) {
      for (const y of ch === ":" ? [H * 0.32, H * 0.68] : [H - G / 2])
        c.fillRect(x + w * 0.1, y - G / 2, G, G);
      x += w * thin;
      continue;
    }
    const lines = strokes(x, w);
    for (const name of lit) {
      const line = lines[name];
      if (!line) continue;
      c.beginPath();
      c.moveTo(line[0], line[1]);
      c.lineTo(line[2], line[3]);
      c.stroke();
    }
    x += w;
  }
  c.restore();
}
