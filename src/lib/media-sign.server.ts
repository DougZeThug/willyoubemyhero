// Signing storage paths into short-lived URLs, with a process-wide cache so a
// roster of photos is not re-signed on every request. Split from the handlers in
// media.functions.ts so other server modules can sign a path without importing
// the upload and archive endpoints.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CardLayers, ImageUrlSet } from "./media";
import { VARIANT_WIDTHS } from "./media";

const SIGNED_TTL_S = 8 * 60 * 60;
/** Re-sign well before expiry so a URL handed out now stays valid for hours. */
const SIGNED_REUSE_MS = 6 * 60 * 60_000;
/**
 * Bounded so a long-lived server process can't accumulate every event ever. Roomy
 * enough for a roster and a vault of secrets, each with its sizes, two layers and a film.
 */
const SIGNED_CACHE_MAX = 2000;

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
 * Where a card front's introduction film lives, beside the art for the same reason: a
 * new front can never play the film that was cut from the old one.
 *
 * Not one of cardLayerPaths. Those are signed wherever a card is shown full size, and a
 * secret's film names and shows its card, so only its owner may ever be handed one.
 */
export function cardIntroPath(cardPath: string): string {
  return `${cardPath}.intro.webp`;
}

/**
 * The same for a film that was added ahead of a launch, then and ever after. An address of its
 * own, because an older version of the app may be the one that is published, and it plays
 * whatever lies at the one above.
 */
export function launchIntroPath(cardPath: string): string {
  return `${cardPath}.intro-launch.webp`;
}

const everydayPaths = (cardPath: string) => [
  ...Object.values(cardLayerPaths(cardPath)),
  cardIntroPath(cardPath),
];

/** Every file a front may have beside it. */
export function extraPaths(cardPath: string): string[] {
  return [...everydayPaths(cardPath), launchIntroPath(cardPath)];
}

/**
 * The art whose launch film plays by now. A list that cannot be read hides those films: a card
 * without its film is still a card, and a film too early cannot be taken back.
 */
async function launchedFilms(): Promise<Set<string>> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // The generated types have not met this table, which is added by hand in production.
    const { data } = await (supabaseAdmin as SupabaseClient)
      .from("launch_films")
      .select("art_path")
      .lte("goes_live_at", new Date().toISOString())
      .returns<{ art_path: string }[]>();
    return new Set(data?.map((row) => row.art_path));
  } catch {
    return new Set();
  }
}

type FrontExtras = Pick<ImageUrlSet, "layers" | "intro">;

/**
 * Sign a list of files that may not exist, in one call, and leave out the ones that do
 * not.
 *
 * One call for the whole list, because a card without them is the ordinary case and a
 * request per missing file would be dozens of round trips to learn nothing. A miss
 * is not cached, so a file shows up on the next read after it is uploaded. It never
 * throws: a card without its extras is still a card.
 */
async function signExisting(paths: string[]): Promise<Map<string, string>> {
  // Kept for this call alone. Reading the cache back at the end would lose the files of
  // whatever a long list had pushed out of it by then.
  const urls = new Map<string, string>();
  const unsigned = new Set<string>();
  for (const file of paths) {
    const hit = cachedUrl(file);
    if (hit) urls.set(file, hit);
    else unsigned.add(file);
  }
  if (unsigned.size > 0) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data } = await supabaseAdmin.storage
        .from("participant-photos")
        .createSignedUrls([...unsigned], SIGNED_TTL_S);
      for (const { path, signedUrl } of data ?? []) {
        if (!path || !signedUrl) continue;
        // Another request may have signed it while this one waited. Its url is the
        // one already out there, and a second would only cost a download.
        const held = cachedUrl(path);
        if (!held) rememberUrl(path, signedUrl);
        urls.set(path, held ?? signedUrl);
      }
    } catch {
      /* flat cards, and whatever was already signed keeps its extras */
    }
  }
  return urls;
}

/** A front's layers, when both of them were signed: one without the other is no depth. */
function layersIn(urls: Map<string, string>, cardPath: string): CardLayers | undefined {
  const files = cardLayerPaths(cardPath);
  const maps = urls.get(files.maps);
  const backdrop = urls.get(files.backdrop);
  return maps && backdrop ? { maps, backdrop } : undefined;
}

/** Sign the layers of every front that has both, keyed by its card path. */
export async function signCardLayers(cardPaths: string[]): Promise<Map<string, CardLayers>> {
  const urls = await signExisting(cardPaths.flatMap((path) => Object.values(cardLayerPaths(path))));
  const signed = new Map<string, CardLayers>();
  for (const path of cardPaths) {
    const layers = layersIn(urls, path);
    if (layers) signed.set(path, layers);
  }
  return signed;
}

/**
 * Everything a front may have beside it, from that same one call: its layers and its
 * introduction. Only what is there has a key, as ImageUrlSet promises.
 */
export async function signFrontExtras(cardPaths: string[]): Promise<Map<string, FrontExtras>> {
  if (cardPaths.length === 0) return new Map();
  // Side by side, so the list costs no wait of its own. A film whose time has not come is not
  // even signed.
  const [urls, launched] = await Promise.all([
    signExisting(cardPaths.flatMap(everydayPaths)),
    launchedFilms().then((art) =>
      signExisting(cardPaths.filter((path) => art.has(path)).map(launchIntroPath)),
    ),
  ]);
  return new Map(
    cardPaths.map((path) => {
      const layers = layersIn(urls, path);
      const intro = launched.get(launchIntroPath(path)) ?? urls.get(cardIntroPath(path));
      return [path, { ...(layers && { layers }), ...(intro && { intro }) }];
    }),
  );
}

type LookUp<T> = (cardPath: string | null) => Promise<T | undefined>;

/**
 * That same one call, already under way, as something to look a card up in. Start it,
 * sign the art, and await it last: the layers then cost no round trip of their own.
 *
 * A film is never among them, so this is the one for every answer but the vault's.
 */
export function startCardLayers(cardPaths: (string | null)[]): LookUp<CardLayers> {
  const signing = signCardLayers(cardPaths.flatMap((path) => path ?? []));
  return async (path) => (path ? (await signing).get(path) : undefined);
}

/** The same with the introduction in it. A secret's may only go to somebody who owns it. */
export function startFrontExtras(cardPaths: (string | null)[]): LookUp<FrontExtras> {
  const signing = signFrontExtras(cardPaths.flatMap((path) => path ?? []));
  return async (path) => (path ? (await signing).get(path) : undefined);
}

/**
 * Which of these files are there, or null when storage would not say. Signing is the one bulk
 * question storage answers about files in many folders, and the urls are thrown away.
 */
export async function filesThere(paths: string[]): Promise<Set<string> | null> {
  if (paths.length === 0) return new Set();
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.storage
      .from("participant-photos")
      .createSignedUrls(paths, 60);
    if (error) return null;
    return new Set(data.flatMap((file) => (file.signedUrl ? (file.path ?? []) : [])));
  } catch {
    return null;
  }
}

/**
 * What each of these fronts has beside it, or null when storage would not say.
 *
 * For the admin's counts, where "none" and "could not ask" must read differently.
 * signFrontExtras answers both with a flat card.
 */
export async function cardsWithExtras(
  cardPaths: string[],
): Promise<Map<string, { depth: boolean; intro: boolean }> | null> {
  const there = await filesThere(cardPaths.flatMap(extraPaths));
  return (
    there &&
    new Map(
      cardPaths.map((path) => [
        path,
        {
          depth: Object.values(cardLayerPaths(path)).every((file) => there.has(file)),
          // One that waits for the launch counts: it is up, which is what the admin asks.
          intro: there.has(cardIntroPath(path)) || there.has(launchIntroPath(path)),
        },
      ]),
    )
  );
}
