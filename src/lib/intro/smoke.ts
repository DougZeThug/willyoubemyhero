import type { Pixels } from "./gl";
import { mix, rnd, smooth } from "./timeline";

const SIZE = 256;

/** Five octaves of soft noise that meet themselves at the edges. */
function layer(seed: number) {
  const out = new Float32Array(SIZE * SIZE);
  for (let o = 0, cells = 4, amp = 0.5; o < 5; o++, cells *= 2, amp *= 0.55)
    for (let i = 0; i < out.length; i++) {
      const fx = ((i % SIZE) / SIZE) * cells;
      const fy = (Math.floor(i / SIZE) / SIZE) * cells;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const kx = smooth(fx - x0);
      const ky = smooth(fy - y0);
      const at = (x: number, y: number) =>
        rnd(((x + cells) % cells) * 1.37 + ((y + cells) % cells) * 71.3 + o * 517 + seed);
      const above = mix(at(x0, y0), at(x0 + 1, y0), kx);
      const below = mix(at(x0, y0 + 1), at(x0 + 1, y0 + 1), kx);
      out[i] = (out[i] ?? 0) + amp * mix(above, below, ky);
    }
  return out;
}

/** The smoke's own picture: one drift in red, another in green. */
export function smokeTile(): Pixels {
  const data = new Uint8Array(SIZE * SIZE * 4);
  const b = layer(91);
  layer(3).forEach((a, i) => data.set([a * 235, (b[i] ?? 0) * 235, 0, 255], i * 4));
  return { w: SIZE, h: SIZE, data };
}
