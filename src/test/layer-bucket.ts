import type { SupabaseResponses } from "./supabase-mock";

/** The two depth files a front may have beside it. */
export const layerFiles = (artPath: string) => [`${artPath}.maps.webp`, `${artPath}.backdrop.webp`];

export const introFile = (artPath: string) => `${artPath}.intro.webp`;

/** The same film while it waits for a launch, and from then on. */
export const launchIntroFile = (artPath: string) => `${artPath}.intro-launch.webp`;

/** Everything a front may have beside it but a launch's film. In the bucket, so a film sent to the wrong person shows. */
export const extraFiles = (artPath: string) => [...layerFiles(artPath), introFile(artPath)];

/** What a card with depth carries when storage answers through `bucketWith`. */
export const layersOf = (artPath: string) => ({
  maps: `https://signed/${artPath}.maps.webp`,
  backdrop: `https://signed/${artPath}.backdrop.webp`,
});

/** Storage holding exactly `files`. It signs any single path, and lists the misses of a batch. */
export function bucketWith(...files: string[]): SupabaseResponses {
  return {
    "storage.createSignedUrl": (call) => ({
      data: { signedUrl: `https://signed/${String(call.filters[0].args[0])}` },
    }),
    "storage.createSignedUrls": (call) => ({
      data: (call.filters[0].args[0] as string[]).map((path) => ({
        path,
        error: files.includes(path) ? null : "Either the object does not exist",
        signedUrl: files.includes(path) ? `https://signed/${path}` : null,
      })),
    }),
  };
}
