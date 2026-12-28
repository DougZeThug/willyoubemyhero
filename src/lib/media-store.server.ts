// Putting image files into storage and taking them out again. Split from the handlers
// in media.functions.ts so the roster and the secret cards write what goes with a card
// one way.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { hasIntroChunk, readIntroFile } from "./intro/intro-file";
import { MAX_IMAGE_DATA_URL_LENGTH, MAX_INTRO_BYTES, MAX_INTRO_MB, type CardLayers } from "./media";
import {
  cardIntroPath,
  cardLayerPaths,
  filesThere,
  forgetSignedPath,
  launchIntroPath,
} from "./media-sign.server";
import { nth } from "./utils";

function decodeDataUrl(dataUrl: string) {
  if (dataUrl.length > MAX_IMAGE_DATA_URL_LENGTH) throw new Error("Image is too large");
  const match = dataUrl.match(/^data:(image\/(png|jpeg|jpg|webp));base64,(.+)$/);
  if (!match) throw new Error("Unsupported image format");
  return {
    contentType: nth(match, 1),
    ext: nth(match, 2) === "jpg" ? "jpeg" : nth(match, 2),
    bytes: Uint8Array.from(atob(nth(match, 3)), (char) => char.charCodeAt(0)),
  };
}

/** A picture, for every place that stores one. */
export function decodeImageDataUrl(dataUrl: string) {
  const image = decodeDataUrl(dataUrl);
  // An introduction opens as a small picture of its card, so it would pass for art and
  // replace the real thing, which deletes it.
  if (hasIntroChunk(image.bytes)) {
    throw new Error(
      "That is an introduction, not a picture. A player's goes in Bulk Card Upload, a secret card's in Add files under Secret Cards.",
    );
  }
  return image;
}

/** An introduction film, as the bytes to store. Refuses anything this app could not play. */
export function decodeIntro(dataUrl: string): Uint8Array {
  const { contentType, bytes } = decodeDataUrl(dataUrl);
  if (bytes.length > MAX_INTRO_BYTES) {
    throw new Error(`An introduction can be ${MAX_INTRO_MB} MB at most.`);
  }
  if (contentType !== "image/webp" || !readIntroFile(bytes)) {
    throw new Error("There is no introduction in that file that this app can play.");
  }
  return bytes;
}

/** Whether this film has to wait. `hold_film` answers, and has then written down that it does. */
async function holdFilm(db: SupabaseClient, artPath: string): Promise<boolean> {
  const ask = () => db.rpc("hold_film", { _art_path: artPath });
  let answer = await ask();
  // Refused, because the card got one with an earlier launch. The list is written ahead of the
  // file, so an upload that failed back then leaves a line for a film nobody ever had, and that one
  // would stand in the way for good. Only where storage says for certain that there is no file.
  if (answer.error?.code === "P0001") {
    const there = await filesThere([launchIntroPath(artPath)]);
    if (there?.size === 0) {
      const now = new Date().toISOString();
      await db.from("launch_films").delete().eq("art_path", artPath).lte("goes_live_at", now);
      answer = await ask();
    }
  }
  // Never on a guess: stored where it is not held, it plays for everybody at once.
  if (answer.error) throw new Error(`Nothing was added. ${answer.error.message}`);
  return answer.data === true;
}

/**
 * Store a card's introduction beside its art, over any that was there, and say where. While a
 * launch is planned it waits for that, and a film the card already has plays on until then.
 */
export async function storeIntro(
  supabaseAdmin: SupabaseClient<Database>,
  artPath: string,
  bytes: Uint8Array,
): Promise<string> {
  // The generated types have not met the launch, which is added by hand in production.
  const db: SupabaseClient = supabaseAdmin;
  const held = await holdFilm(db, artPath);
  const path = held ? launchIntroPath(artPath) : cardIntroPath(artPath);
  const { error } = await supabaseAdmin.storage
    .from("participant-photos")
    // Browsers keep a stored file for an hour by default, and a better take of a film
    // goes to the same address: the commissioner puts it up and wants to see it now.
    .upload(path, bytes, { contentType: "image/webp", upsert: true, cacheControl: "60" });
  if (error) throw error;
  // Same path, new bytes: the cached url would keep serving the old film.
  forgetSignedPath(path);
  if (!held) {
    // One that came with an earlier launch would go on playing in front of this one.
    const older = await db.from("launch_films").delete().eq("art_path", artPath).select("art_path");
    if (older.error) {
      throw new Error(
        `The introduction is stored, but an earlier one may still play instead of it. Add it again. ${older.error.message}`,
      );
    }
    if (older.data.length > 0) await removePaths(supabaseAdmin, [launchIntroPath(artPath)]);
  }
  return path;
}

export async function removePaths(
  supabaseAdmin: SupabaseClient<Database>,
  paths: (string | null | undefined)[],
) {
  const toRemove = paths.filter((path): path is string => Boolean(path));
  if (toRemove.length === 0) return;
  await supabaseAdmin.storage.from("participant-photos").remove(toRemove);
  for (const path of toRemove) forgetSignedPath(path);
}

export type SizedDataUrls = {
  thumb: string;
  medium: string;
  large: string;
};

export type SizedCardPaths = {
  thumb: string | null;
  medium: string | null;
  large: string | null;
};

/** The three sizes of one picture, stored side by side. */
export async function uploadSized(
  supabaseAdmin: SupabaseClient<Database>,
  basePath: string,
  dataUrls: SizedDataUrls,
): Promise<SizedCardPaths> {
  const sizes: (keyof SizedDataUrls)[] = ["large", "medium", "thumb"];
  const paths: Partial<Record<keyof SizedDataUrls, string>> = {};

  await Promise.all(
    sizes.map(async (size) => {
      const { contentType, ext, bytes } = decodeImageDataUrl(dataUrls[size]);
      const path = `${basePath}-${size}.${ext}`;
      const { error } = await supabaseAdmin.storage
        .from("participant-photos")
        .upload(path, bytes, { contentType, upsert: true });
      if (error) throw error;
      paths[size] = path;
    }),
  );

  return {
    large: paths.large ?? null,
    medium: paths.medium ?? null,
    thumb: paths.thumb ?? null,
  };
}

type LayerBytes = Record<keyof CardLayers, Uint8Array>;

/** The two halves of a card's depth, as the bytes to store. Refuses anything not WebP. */
export function decodeCardLayers(dataUrls: CardLayers): LayerBytes {
  const files = {
    maps: decodeImageDataUrl(dataUrls.maps),
    backdrop: decodeImageDataUrl(dataUrls.backdrop),
  };
  // The stored names end in .webp, and the maps only survive a lossless format:
  // a jpeg of them is noise.
  for (const { contentType } of Object.values(files)) {
    if (contentType !== "image/webp") throw new Error("Card layers have to be WebP files.");
  }
  return { maps: files.maps.bytes, backdrop: files.backdrop.bytes };
}

/** Store a card's depth beside its art: both files, or neither. */
export async function storeCardLayers(
  supabaseAdmin: SupabaseClient<Database>,
  artPath: string,
  files: LayerBytes,
) {
  const paths = cardLayerPaths(artPath);
  const uploads = await Promise.allSettled(
    (["maps", "backdrop"] as const).map(async (kind) => {
      const { error } = await supabaseAdmin.storage
        .from("participant-photos")
        .upload(paths[kind], files[kind], { contentType: "image/webp", upsert: true });
      if (error) throw error;
    }),
  );
  // Settled, not raced: a half still in flight when its partner failed would land
  // after the clean-up. A new map over an old backdrop is worse than a flat card.
  const failed = uploads.find((u) => u.status === "rejected");
  if (failed) {
    await removePaths(supabaseAdmin, Object.values(paths));
    throw failed.reason;
  }
  // Same paths, new bytes: the cached urls would keep serving the old ones.
  for (const path of Object.values(paths)) forgetSignedPath(path);
}
