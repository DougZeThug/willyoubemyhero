// Image URL shapes, and the pure helpers that read them.
//
// Split out of media.functions.ts, which is where the *server* side of images
// lives: signing, uploading, decoding data URLs, the storage bucket. That module
// imports `require-auth.server` at the top, and while the tanstackStart transform
// does strip it — handler bodies become opaque RPC ids, so nothing references the
// guard and it tree-shakes — a client component reaching across that line and
// relying on a bundler pass to undo it is a bad boundary to have. Half the
// components in the app want `urlFromSet` and none of them want any of the rest.
//
// Everything here is plain data and arithmetic. No I/O, no imports, safe in a
// browser, on a server, and in a test with neither.

/**
 * Widths the storage renderer resizes to. The originals are ~3 MB PNGs and a
 * phone grid asks for a dozen at once, which is what left tiles showing their
 * alt text. Signing with a transform hands back a WebP a fraction of the size
 * and needs no re-upload, so it also covers every image whose variant columns
 * were never backfilled.
 *
 * `large` is deliberately 1200 and not 1600: a 1600px resize of a 3.1 MB PNG
 * measured 3.1 MB, i.e. no saving at all, and the browser picks the widest
 * srcset entry on a 3x phone screen — which is what stalled the grid.
 */
export const VARIANT_WIDTHS = { thumb: 320, medium: 800, large: 1200 } as const;

/** The renditions of one picture. Named, because an `ImageUrlSet` holds more than its sizes. */
export type ImageSize = keyof typeof VARIANT_WIDTHS;

/**
 * The longest data URL the server takes, in characters. Client-resized images are well
 * under this; the cap stops an admin token (or a stolen one) from filling storage with
 * arbitrarily large files.
 */
export const MAX_IMAGE_DATA_URL_LENGTH = 8 * 1024 * 1024;

const LAYER_PREFIX_LENGTH = "data:image/webp;base64,".length;
/**
 * The biggest depth file that fits under it. A layer goes up as its own bytes, never
 * re-encoded smaller, and base64 spends four characters on every three of them.
 */
export const MAX_LAYER_BYTES =
  Math.floor((MAX_IMAGE_DATA_URL_LENGTH - LAYER_PREFIX_LENGTH) / 4) * 3;
/** Rounded down, so a file that is refused is always over the number it is told. */
export const MAX_LAYER_MB = Math.floor(MAX_LAYER_BYTES / 100_000) / 10;

/**
 * The biggest introduction film, in bytes. It goes up as it is, and every phone on /live
 * fetches it while somebody is walking up to the start line.
 */
export const MAX_INTRO_BYTES = 2_500_000;
export const MAX_INTRO_MB = MAX_INTRO_BYTES / 1_000_000;

/**
 * What gives a full-size card its depth, for card-light.tsx. `maps` is data
 * and not a picture (heights and a mask, one per channel), so it is never resized
 * or re-encoded; `backdrop` is the art with what the player and frame hide painted in.
 */
export type CardLayers = { maps: string; backdrop: string };

export type ImageUrlSet = Record<ImageSize, string | null> & {
  /** Only on a card front that has both files. Left out otherwise, never undefined. */
  layers?: CardLayers;
  /** The athlete's introduction film, on a card front that has one. Left out otherwise. */
  intro?: string;
};

export type SizedPhotoUrls = Record<string, ImageUrlSet>;

export type CardUrls = {
  front: ImageUrlSet | null;
  back: ImageUrlSet | null;
};

/** Which face of a player's card an upload is for. */
export type CardSide = "front" | "back";

export function urlFromSet(
  set: ImageUrlSet | string | null | undefined,
  size: ImageSize = "large",
): string | null {
  if (!set) return null;
  if (typeof set === "string") return set;
  return set[size] ?? set.large ?? set.medium ?? set.thumb;
}

export function srcSetFromSet(
  set: ImageUrlSet | string | null | undefined,
  /**
   * Grid tiles never render wider than ~220 CSS px, so offering the widest
   * entry there just invites a phone with a 3x screen to download it.
   */
  max: ImageSize = "large",
): string | undefined {
  if (!set || typeof set === "string") return undefined;
  const parts: string[] = [];
  if (set.thumb) parts.push(`${set.thumb} ${VARIANT_WIDTHS.thumb}w`);
  if (max !== "thumb" && set.medium) parts.push(`${set.medium} ${VARIANT_WIDTHS.medium}w`);
  if (max === "large" && set.large) parts.push(`${set.large} ${VARIANT_WIDTHS.large}w`);
  return parts.length ? parts.join(", ") : undefined;
}

/**
 * How wide a card renders, for the browser's `srcSet` pick.
 *
 * Shared because preload.ts has to hand the browser the identical
 * string: the candidate it warms is only the candidate the card requests if both
 * run the selection algorithm on the same inputs.
 */
export const CARD_SIZES = "(max-width: 640px) 90vw, 420px";
/** Vault tiles sit two-up on a phone, so 90vw would over-fetch by a factor of four. */
export const CARD_GRID_SIZES = "(max-width: 640px) 45vw, 220px";
