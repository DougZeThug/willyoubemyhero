// Signing storage paths into short-lived URLs, with a process-wide cache so a
// roster of photos is not re-signed on every request. Split from the handlers in
// media.functions.ts so other server modules can sign a path without importing
// the upload and archive endpoints.
import type { CardLayers, ImageUrlSet } from "./media";
import { VARIANT_WIDTHS } from "./media";

const SIGNED_TTL_S = 8 * 60 * 60;
/** Re-sign well before expiry so a URL handed out now stays valid for hours. */
const SIGNED_REUSE_MS = 6 * 60 * 60_000;
/** Bounded so a long-lived server process can't accumulate every event ever. */
const SIGNED_CACHE_MAX = 600;

const signedCache = new Map<string, { url: string; mintedAt: number }>();
const signingNow = new Map<string, Promise<string | null>>();

/** Lower quality where the image is small enough that nobody can tell. */
const QUALITY_FOR_WIDTH: Record<number, number> = {
  [320]: 58,
  [800]: 68,
  [1200]: 74,
};

function cacheKey(path: string, width?: number) {
  return width ? `${path}@${width}` : path;
}

function cachedUrl(key: string): string | null {
  const hit = signedCache.get(key);
  return hit && Date.now() - hit.mintedAt < SIGNED_REUSE_MS ? hit.url : null;
}

function rememberUrl(key: string, url: string) {
  if (signedCache.size >= SIGNED_CACHE_MAX) {
    const oldest = signedCache.keys().next().value;
    if (oldest) signedCache.delete(oldest);
  }
  signedCache.delete(key);
  signedCache.set(key, { url, mintedAt: Date.now() });
}

async function mintSignedUrl(path: string, width?: number): Promise<string | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const key = cacheKey(path, width);
  const { data: signed } = await supabaseAdmin.storage.from("participant-photos").createSignedUrl(
    path,
    SIGNED_TTL_S,
    width
      ? {
          transform: {
            width,
            quality: QUALITY_FOR_WIDTH[width] ?? 72,
            resize: "contain",
          },
        }
      : undefined,
  );
  if (!signed?.signedUrl) return null;
  rememberUrl(key, signed.signedUrl);
  return signed.signedUrl;
}

export async function signPath(path: string | null, width?: number): Promise<string | null> {
  if (!path) return null;
  const key = cacheKey(path, width);
  const hit = cachedUrl(key);
  if (hit) return hit;
  const pending = signingNow.get(key);
  if (pending) return pending;
  const p = mintSignedUrl(path, width).finally(() => signingNow.delete(key));
  signingNow.set(key, p);
  return p;
}

export function forgetSignedPath(path: string | null | undefined) {
  if (!path) return;
  signedCache.delete(path);
  for (const w of Object.values(VARIANT_WIDTHS)) signedCache.delete(cacheKey(path, w));
}

export async function signSet(paths: {
  thumb: string | null;
  medium: string | null;
  large: string | null;
}): Promise<ImageUrlSet> {
  // A missing variant path is the common case — nothing was ever backfilled —
  // so fall back to a resize of the original rather than to the original itself.
  const [thumb, medium, large] = await Promise.all([
    paths.thumb ? signPath(paths.thumb) : signPath(paths.large, VARIANT_WIDTHS.thumb),
    paths.medium ? signPath(paths.medium) : signPath(paths.large, VARIANT_WIDTHS.medium),
    // With no variants the stored file is the untouched original — the
    // multi-megabyte PNG — so it is never handed back as is. With them, it is the
    // encoder's own output: at most 1600px, and re-encoded unless it was already
    // under the passthrough budget (image-encode.ts), so a second transform here
    // would only cost a generation of quality.
    paths.medium ? signPath(paths.large) : signPath(paths.large, VARIANT_WIDTHS.large),
  ]);
  return { thumb, medium, large };
}

/**
 * Where a card front's two layer files live: beside the art, under its own path.
 *
 * No column holds these. The path carries a timestamp, so a new front has no layers
 * until somebody uploads them, and can never wear the depth of the art it replaced.
 */
export function cardLayerPaths(cardPath: string): CardLayers {
  return { maps: `${cardPath}.maps.webp`, backdrop: `${cardPath}.backdrop.webp` };
}

/**
 * Sign the layers of every front that has both, keyed by its card path.
 *
 * One call for the roster, because a card without layers is the ordinary case and a
 * request per missing file would be twenty-six round trips to learn nothing. A miss
 * is not cached, so layers show up on the next read after they are uploaded. It never
 * throws: a card without depth is still a card.
 */
export async function signCardLayers(cardPaths: string[]): Promise<Map<string, CardLayers>> {
  const wanted = cardPaths.map((path) => ({ path, files: cardLayerPaths(path) }));
  const unsigned = wanted
    .flatMap(({ files }) => [files.maps, files.backdrop])
    .filter((file) => !cachedUrl(file));
  if (unsigned.length > 0) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data } = await supabaseAdmin.storage
        .from("participant-photos")
        .createSignedUrls([...new Set(unsigned)], SIGNED_TTL_S);
      for (const { path, signedUrl } of data ?? []) {
        // Another request may have signed it while this one waited. Its url is the
        // one already out there, and a second would only cost a download.
        if (path && signedUrl && !cachedUrl(path)) rememberUrl(path, signedUrl);
      }
    } catch {
      /* flat cards, and whatever was already signed keeps its depth */
    }
  }
  const signed = new Map<string, CardLayers>();
  for (const { path, files } of wanted) {
    const maps = cachedUrl(files.maps);
    const backdrop = cachedUrl(files.backdrop);
    if (maps && backdrop) signed.set(path, { maps, backdrop });
  }
  return signed;
}
