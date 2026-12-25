// Makes introduction files for tests. Nothing in the app imports this.
import { introPictureNames, type IntroFile } from "./intro-file";

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** One pixel each, whole and decodable. */
export const TINY_WEBP = fromBase64("UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAdQt+KVrP+BiOh/AAA=");
export const TINY_PNG = fromBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
);

function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

function uint32(n: number) {
  const four = new Uint8Array(4);
  new DataView(four.buffer).setUint32(0, n, true);
  return four;
}

const ascii = (text: string) => new TextEncoder().encode(text);

function chunk(id: string, body: Uint8Array) {
  return join([ascii(id), uint32(body.length), body, new Uint8Array(body.length % 2)]);
}

/** A 1×1 WebP picture, with this payload in an `INTR` chunk at its end. */
export function wrapIntroPayload(payload: Uint8Array): Uint8Array<ArrayBuffer> {
  const body = join([
    ascii("WEBP"),
    chunk("VP8X", new Uint8Array(10)),
    TINY_WEBP.subarray(12),
    chunk("INTR", payload),
  ]);
  return join([ascii("RIFF"), uint32(body.length), body]);
}

/** Any header at all in front of any bytes at all, for files that are meant to be refused. */
export function packIntro(header: unknown, pictures: Uint8Array): Uint8Array<ArrayBuffer> {
  const json = ascii(JSON.stringify(header));
  return wrapIntroPayload(join([uint32(json.length), json, pictures]));
}

const LOOK: IntroFile["look"] = {
  accent: [0.1, 0.4, 0.5],
  tint: { l: [1, 1, 1], r: [1, 1, 1], c: [1, 1, 1] },
  tone: 0,
  crowd: [180, 260],
  edge: 1,
};

const META: IntroFile["meta"] = {
  W: 560,
  H: 800,
  win: [213, 30, 535, 620],
  plate: [72, 22, 604, 604],
  player: [223, 86, 315, 480],
  props: [],
  name: [28, 650, 506, 86],
  letters: [
    [60, 660, 100, 730, 0],
    [104, 660, 150, 730, 0],
    [220, 655, 300, 730, 1],
    [304, 655, 380, 730, 1],
    [384, 655, 470, 730, 1],
  ],
};

/** The header and the picture bytes of a valid film, before they are put together. */
export function introParts(over: Partial<IntroFile> = {}) {
  const meta = over.meta ?? META;
  const pictures: Record<string, Uint8Array> = {
    ...Object.fromEntries(
      introPictureNames(meta).map((n) => [n, n === "frame-id" ? TINY_PNG : TINY_WEBP]),
    ),
    ...over.pictures,
  };
  let at = 0;
  const spans: Record<string, [number, number]> = {};
  for (const [name, bytes] of Object.entries(pictures)) {
    spans[name] = [at, bytes.length];
    at += bytes.length;
  }
  const header = {
    v: 1,
    opening: over.opening ?? "headlights",
    first: over.first ?? "First",
    last: over.last ?? "Last",
    look: over.look ?? LOOK,
    meta,
    pictures: spans,
  };
  return { header, body: join(Object.values(pictures)) };
}

/**
 * A whole introduction file with 1×1 pictures. Give it `meta` or `opening` and the pictures they
 * need are put in; give it `pictures` and those replace the ones with the same names.
 */
export function buildIntroFile(over: Partial<IntroFile> = {}): Uint8Array<ArrayBuffer> {
  const { header, body } = introParts(over);
  return packIntro(header, body);
}
