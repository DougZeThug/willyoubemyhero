// The server side of images: signing, uploading, the storage bucket. The shapes
// these hand back — and the pure helpers that read them — live in ./media, so a
// component that only wants a URL out of an ImageUrlSet never has to import a
// module that pulls in the admin guard.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "./require-auth.server";
import { errorMessage } from "./errors";
import {
  MAX_IMAGE_DATA_URL_LENGTH,
  type CardSide,
  type CardUrls,
  type SizedPhotoUrls,
} from "./media";
import {
  cardIntroPath,
  cardLayerPaths,
  signFrontExtras,
  signPath,
  signSet,
} from "./media-sign.server";
import {
  decodeCardLayers,
  decodeImageDataUrl,
  decodeIntro,
  removePaths,
  storeCardLayers,
  storeIntro,
} from "./media-store.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { uuid as zuuid } from "./zod-uuid";
import { publicClient } from "./public-client.server";
import { readAllRows } from "./paged-read.server";

export const getEventPhotoUrls = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ eventId: zuuid() }).parse(d))
  .handler(async ({ data }) => {
    const sb = publicClient();
    const { data: eps, error } = await sb
      .from("event_participants")
      .select("id, photo_path, photo_path_thumb, photo_path_medium")
      .eq("event_id", data.eventId);
    if (error) throw error;
    const rows = eps.filter((r) => Boolean(r.photo_path));
    if (rows.length === 0) return {};
    const out: SizedPhotoUrls = {};
    await Promise.all(
      rows.map(async (r) => {
        const set = await signSet({
          thumb: r.photo_path_thumb,
          medium: r.photo_path_medium,
          large: r.photo_path,
        });
        if (set.large) out[r.id] = set;
      }),
    );
    return out;
  });

const cardSide = z.enum(["front", "back"]);

type SizedCardPaths = {
  thumb: string | null;
  medium: string | null;
  large: string | null;
};

type CardPathColumn =
  | "card_path"
  | "card_path_thumb"
  | "card_path_medium"
  | "card_back_path"
  | "card_back_path_thumb"
  | "card_back_path_medium"
  | "photo_path"
  | "photo_path_thumb"
  | "photo_path_medium";

function cardPatch(side: CardSide, value: SizedCardPaths | null) {
  if (side === "front") {
    return {
      card_path: value?.large ?? null,
      card_path_thumb: value?.thumb ?? null,
      card_path_medium: value?.medium ?? null,
    };
  }
  return {
    card_back_path: value?.large ?? null,
    card_back_path_thumb: value?.thumb ?? null,
    card_back_path_medium: value?.medium ?? null,
  };
}

export type SizedDataUrls = {
  thumb: string;
  medium: string;
  large: string;
};

type StoredSizes = [large: string | null, thumb: string | null, medium: string | null];

/**
 * Every file behind one piece of art. A card front also has the layers and the
 * introduction beside it.
 */
function filesBehind(isFront: boolean, sizes: StoredSizes): (string | null)[] {
  const [large] = sizes;
  if (!isFront || !large) return sizes;
  return [...sizes, ...Object.values(cardLayerPaths(large)), cardIntroPath(large)];
}

async function uploadSized(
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

async function storeCard(
  eventId: string,
  eventParticipantId: string,
  side: CardSide,
  dataUrls: SizedDataUrls,
) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  // What this is about to replace, read before the write. The card-back and
  // secret-art uploads both do this; the player-card one did not, so storage
  // kept every version ever uploaded — and the path carries a timestamp, so
  // nothing ever overwrote anything.
  //
  // Scoped to the event, and refused before a single byte is uploaded. Both
  // callers take the roster row's id straight from the payload, and
  // requireAdmin only proves the caller holds a session for the event id
  // BESIDE it — the same gap B-36 closed in admin-write.functions.ts. Here it
  // is the sharper version of that gap: the cleanup below deletes files, so an
  // id from another event would destroy that event's card artwork rather than
  // merely overwrite a column.
  const { data: prev, error: lookupError } = await supabaseAdmin
    .from("event_participants")
    .select(
      "card_path, card_path_thumb, card_path_medium, card_back_path, card_back_path_thumb, card_back_path_medium",
    )
    .eq("id", eventParticipantId)
    .eq("event_id", eventId)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (!prev) throw new Error("That athlete is not part of this event.");

  const basePath = `cards/${eventId}/${eventParticipantId}-${side}-${Date.now()}`;
  const paths = await uploadSized(supabaseAdmin, basePath, dataUrls);

  const { data: updated, error: dbErr } = await supabaseAdmin
    .from("event_participants")
    .update(cardPatch(side, paths))
    .eq("id", eventParticipantId)
    .eq("event_id", eventId)
    .select("id");
  if (dbErr) throw dbErr;
  // The filter alone would affect nothing and still return ok, and the delete
  // below would then take the previous art with nothing pointing at the new.
  if (updated.length === 0) {
    throw new Error("That athlete is not part of this event.");
  }

  // Only after the row points at the new files, for the reason
  // deleteEventCardBack states: a failed write after a delete leaves the row
  // pointing at ghosts.
  await removePaths(
    supabaseAdmin,
    side === "front"
      ? filesBehind(true, [prev.card_path, prev.card_path_thumb, prev.card_path_medium])
      : [prev.card_back_path, prev.card_back_path_thumb, prev.card_back_path_medium],
  );

  return { urls: await signSet(paths), paths };
}

export const getEventCardUrls = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ eventId: zuuid() }).parse(d))
  .handler(async ({ data }) => {
    const sb = publicClient();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [{ data: eps, error: epsError }, { data: event, error: eventError }] = await Promise.all([
      sb
        .from("event_participants")
        .select(
          "id, card_path, card_path_thumb, card_path_medium, card_back_path, card_back_path_thumb, card_back_path_medium",
        )
        .eq("event_id", data.eventId),
      supabaseAdmin
        .from("events")
        .select("card_back_path, card_back_path_thumb, card_back_path_medium")
        .eq("id", data.eventId)
        .maybeSingle(),
    ]);
    if (epsError) throw epsError;
    if (eventError) throw eventError;

    const universalPaths = {
      thumb: event?.card_back_path_thumb ?? null,
      medium: event?.card_back_path_medium ?? null,
      large: event?.card_back_path ?? null,
    };
    const universalSet = await signSet(universalPaths);

    const rows = eps.filter((r) => r.card_path || r.card_back_path || universalPaths.large);
    if (rows.length === 0) return {};

    const extrasOf = signFrontExtras(rows.flatMap((r) => r.card_path ?? []));
    const out: Record<string, CardUrls> = {};
    await Promise.all(
      rows.map(async (r) => {
        const [front, ownBack] = await Promise.all([
          signSet({
            thumb: r.card_path_thumb,
            medium: r.card_path_medium,
            large: r.card_path,
          }),
          signSet({
            thumb: r.card_back_path_thumb,
            medium: r.card_back_path_medium,
            large: r.card_back_path,
          }),
        ]);
        if (r.card_path) Object.assign(front, (await extrasOf).get(r.card_path));
        out[r.id] = {
          front: front.large ? front : null,
          back: (ownBack.large ? ownBack : universalSet).large
            ? ownBack.large
              ? ownBack
              : universalSet
            : null,
        };
      }),
    );
    return out;
  });

export const getEventCardBack = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ eventId: zuuid() }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: event, error } = await supabaseAdmin
      .from("events")
      .select("card_back_path, card_back_path_thumb, card_back_path_medium")
      .eq("id", data.eventId)
      .maybeSingle();
    if (error) throw error;
    if (!event?.card_back_path) return { urls: { thumb: null, medium: null, large: null } };
    return {
      urls: await signSet({
        thumb: event.card_back_path_thumb,
        medium: event.card_back_path_medium,
        large: event.card_back_path,
      }),
    };
  });

export const uploadEventCardBack = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        eventId: zuuid(),
        dataUrls: z.object({
          thumb: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
          medium: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
          large: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
        }),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireAdmin(data.eventId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: prev } = await supabaseAdmin
      .from("events")
      .select("card_back_path, card_back_path_thumb, card_back_path_medium")
      .eq("id", data.eventId)
      .maybeSingle();

    const basePath = `cards/${data.eventId}/universal-back-${Date.now()}`;
    const paths = await uploadSized(supabaseAdmin, basePath, data.dataUrls);

    const { error: dbErr } = await supabaseAdmin
      .from("events")
      .update({
        card_back_path: paths.large,
        card_back_path_thumb: paths.thumb,
        card_back_path_medium: paths.medium,
      })
      .eq("id", data.eventId);
    if (dbErr) throw dbErr;

    await removePaths(supabaseAdmin, [
      prev?.card_back_path,
      prev?.card_back_path_thumb,
      prev?.card_back_path_medium,
    ]);

    return { ok: true, urls: await signSet(paths), paths };
  });

export const deleteEventCardBack = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ eventId: zuuid() }).parse(d))
  .handler(async ({ data }) => {
    await requireAdmin(data.eventId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: event } = await supabaseAdmin
      .from("events")
      .select("card_back_path, card_back_path_thumb, card_back_path_medium")
      .eq("id", data.eventId)
      .maybeSingle();

    // Update the database first and confirm it succeeded before removing storage.
    // A failed DB write after deleting files would leave rows pointing at ghosts.
    const { error: dbErr } = await supabaseAdmin
      .from("events")
      .update({
        card_back_path: null,
        card_back_path_thumb: null,
        card_back_path_medium: null,
      })
      .eq("id", data.eventId);
    if (dbErr) throw dbErr;

    await removePaths(supabaseAdmin, [
      event?.card_back_path,
      event?.card_back_path_thumb,
      event?.card_back_path_medium,
    ]);
    return { ok: true };
  });

export const uploadParticipantCard = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        eventId: zuuid(),
        eventParticipantId: zuuid(),
        side: cardSide.default("front"),
        dataUrls: z.object({
          thumb: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
          medium: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
          large: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
        }),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireAdmin(data.eventId);
    const res = await storeCard(data.eventId, data.eventParticipantId, data.side, data.dataUrls);
    return { ok: true, ...res };
  });

export const uploadParticipantCardsBulk = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        eventId: zuuid(),
        items: z
          .array(
            z.object({
              eventParticipantId: zuuid(),
              side: cardSide,
              dataUrls: z.object({
                thumb: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
                medium: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
                large: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
              }),
            }),
          )
          .min(1)
          .max(40),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireAdmin(data.eventId);
    const results: {
      eventParticipantId: string;
      side: CardSide;
      ok: boolean;
      error?: string;
    }[] = [];
    for (const item of data.items) {
      try {
        await storeCard(data.eventId, item.eventParticipantId, item.side, item.dataUrls);
        results.push({ eventParticipantId: item.eventParticipantId, side: item.side, ok: true });
      } catch (e) {
        results.push({
          eventParticipantId: item.eventParticipantId,
          side: item.side,
          ok: false,
          error: errorMessage(e, "Upload failed"),
        });
      }
    }
    return { ok: results.every((r) => r.ok), results };
  });

export const uploadCardLayers = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        eventId: zuuid(),
        eventParticipantId: zuuid(),
        maps: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
        backdrop: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireAdmin(data.eventId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const files = decodeCardLayers(data);

    // Scoped to the event for storeCard's reason. The path comes off the row rather
    // than the payload: it decides which two files get overwritten.
    const { data: row, error: lookupError } = await supabaseAdmin
      .from("event_participants")
      .select("card_path")
      .eq("id", data.eventParticipantId)
      .eq("event_id", data.eventId)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (!row) throw new Error("That athlete is not part of this event.");
    if (!row.card_path) throw new Error("Upload that athlete's card front before its layers.");

    await storeCardLayers(supabaseAdmin, row.card_path, files);
    return { ok: true };
  });

/** One introduction film a request: a batch of them would be tens of megabytes. */
export const uploadCardIntro = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        eventId: zuuid(),
        eventParticipantId: zuuid(),
        file: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireAdmin(data.eventId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const bytes = decodeIntro(data.file);

    // Scoped to the event, and the path taken off the row, as uploadCardLayers does.
    const { data: row, error: lookupError } = await supabaseAdmin
      .from("event_participants")
      .select("card_path")
      .eq("id", data.eventParticipantId)
      .eq("event_id", data.eventId)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (!row) throw new Error("That athlete is not part of this event.");
    if (!row.card_path)
      throw new Error("Upload that athlete's card front before the introduction.");

    await storeIntro(supabaseAdmin, row.card_path, bytes);

    // The same value written back. Open screens only sign their cards again when a
    // roster row changes, and nothing else here would tell them there is a film now.
    const { data: touched, error: touchError } = await supabaseAdmin
      .from("event_participants")
      .update({ card_path: row.card_path })
      .eq("id", data.eventParticipantId)
      .eq("event_id", data.eventId)
      .eq("card_path", row.card_path)
      .select("id");
    if (touchError) throw touchError;
    // A new front arrived meanwhile and its clean-up may already have run, so this file
    // is ours to take away: it was cut from a card that is gone.
    if (touched.length === 0) {
      await removePaths(supabaseAdmin, [cardIntroPath(row.card_path)]);
      throw new Error("That card changed while the introduction was going up. Send it again.");
    }
    return { ok: true };
  });

export const deleteParticipantCard = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        eventId: zuuid(),
        eventParticipantId: zuuid(),
        side: cardSide.default("front"),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireAdmin(data.eventId);
    const side: CardSide = data.side;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error: lookupError } = await supabaseAdmin
      .from("event_participants")
      .select(
        "card_path, card_path_thumb, card_path_medium, card_back_path, card_back_path_thumb, card_back_path_medium",
      )
      .eq("id", data.eventParticipantId)
      .eq("event_id", data.eventId)
      .maybeSingle();
    if (lookupError) throw lookupError;
    // requireAdmin only proves the caller holds a session for data.eventId, not
    // that data.eventParticipantId belongs to it — event_participants ids are
    // publicly enumerable, so an unscoped delete would destroy another event's
    // artwork. The storage remove below is permanent, so refuse here.
    if (!row) throw new Error("That athlete is not part of this event.");

    const existing = {
      large: side === "front" ? row.card_path : row.card_back_path,
      thumb: side === "front" ? row.card_path_thumb : row.card_back_path_thumb,
      medium: side === "front" ? row.card_path_medium : row.card_back_path_medium,
    };

    // Update the database first and confirm it succeeded before removing storage.
    // A failed DB write after deleting files would leave rows pointing at ghosts.
    const { error: dbErr } = await supabaseAdmin
      .from("event_participants")
      .update(cardPatch(side, null))
      .eq("id", data.eventParticipantId)
      .eq("event_id", data.eventId);
    if (dbErr) throw dbErr;

    await removePaths(
      supabaseAdmin,
      filesBehind(side === "front", [existing.large, existing.thumb, existing.medium]),
    );
    return { ok: true };
  });

export const uploadParticipantPhoto = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        eventId: zuuid(),
        eventParticipantId: zuuid(),
        dataUrls: z.object({
          thumb: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
          medium: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
          large: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
        }),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireAdmin(data.eventId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Scoped to the event, and refused before a byte is uploaded — the same
    // check storeCard makes, for the same reason. requireAdmin vouches for the
    // event id BESIDE this roster row's, not for the row, and
    // event_participants ids are publicly enumerable through getEventBundle. An
    // unscoped update repoints another combine's photo columns at files written
    // under this caller's own prefix.
    //
    // The photo columns come back with it, because the path below carries a
    // timestamp: a re-upload never overwrites anything, so the files it replaces
    // are only reclaimed if this handler deletes them — the other half of
    // storeCard's pattern.
    const { data: prev, error: lookupError } = await supabaseAdmin
      .from("event_participants")
      .select("photo_path, photo_path_thumb, photo_path_medium")
      .eq("id", data.eventParticipantId)
      .eq("event_id", data.eventId)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (!prev) throw new Error("That athlete is not part of this event.");

    const basePath = `${data.eventId}/${data.eventParticipantId}-${Date.now()}`;
    const paths = await uploadSized(supabaseAdmin, basePath, data.dataUrls);

    const { data: updated, error: dbErr } = await supabaseAdmin
      .from("event_participants")
      .update({
        photo_path: paths.large,
        photo_path_thumb: paths.thumb,
        photo_path_medium: paths.medium,
      })
      .eq("id", data.eventParticipantId)
      .eq("event_id", data.eventId)
      .select("id");
    if (dbErr) throw dbErr;
    // The filter alone would match nothing and still return ok, handing back
    // signed urls for art no row points at.
    if (updated.length === 0) {
      throw new Error("That athlete is not part of this event.");
    }

    // Only after the row points at the new files, as storeCard does.
    await removePaths(supabaseAdmin, [
      prev.photo_path,
      prev.photo_path_thumb,
      prev.photo_path_medium,
    ]);

    return { ok: true, urls: await signSet(paths), paths };
  });

export const getImagePathsNeedingVariants = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ eventId: zuuid() }).parse(d))
  .handler(async ({ data }) => {
    await requireAdmin(data.eventId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [{ data: eps }, { data: event }] = await Promise.all([
      supabaseAdmin
        .from("event_participants")
        .select(
          "id, photo_path, photo_path_thumb, card_path, card_path_thumb, card_back_path, card_back_path_thumb",
        )
        .eq("event_id", data.eventId),
      supabaseAdmin
        .from("events")
        .select("id, card_back_path, card_back_path_thumb")
        .eq("id", data.eventId)
        .maybeSingle(),
    ]);

    const needs: { id: string; kind: string; path: string }[] = [];
    for (const ep of eps ?? []) {
      if (ep.photo_path && !ep.photo_path_thumb) {
        needs.push({ id: ep.id, kind: "photo", path: ep.photo_path });
      }
      if (ep.card_path && !ep.card_path_thumb) {
        needs.push({ id: ep.id, kind: "card_front", path: ep.card_path });
      }
      if (ep.card_back_path && !ep.card_back_path_thumb) {
        needs.push({ id: ep.id, kind: "card_back", path: ep.card_back_path });
      }
    }
    if (event?.card_back_path && !event.card_back_path_thumb) {
      needs.push({ id: event.id, kind: "universal_back", path: event.card_back_path });
    }
    // Sign each original so the admin's browser can fetch, re-encode, and
    // send variant data URLs back through writeImageVariants.
    const signed = await Promise.all(
      needs.map(async (n) => ({ ...n, url: await signPath(n.path) })),
    );
    return { needs: signed.filter((n): n is (typeof signed)[number] & { url: string } => !!n.url) };
  });

/** The three columns each kind of roster art lives in, large first. */
const ART_COLUMNS = {
  photo: ["photo_path", "photo_path_thumb", "photo_path_medium"],
  card_front: ["card_path", "card_path_thumb", "card_path_medium"],
  card_back: ["card_back_path", "card_back_path_thumb", "card_back_path_medium"],
} as const satisfies Record<string, readonly [CardPathColumn, CardPathColumn, CardPathColumn]>;

export const writeImageVariants = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        eventId: zuuid(),
        updates: z
          .array(
            z.object({
              id: zuuid(),
              kind: z.enum(["photo", "card_front", "card_back", "universal_back"]),
              // The original these variants were encoded from — the `path`
              // getImagePathsNeedingVariants handed out. See the check below.
              source: z.string().min(1),
              dataUrls: z.object({
                thumb: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
                medium: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
                large: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
              }),
            }),
          )
          // Capped like uploadParticipantCardsBulk: three full-size data urls per
          // entry, uploaded in a loop that holds the request open the whole time.
          // The one caller sends them one at a time.
          .min(1)
          .max(40),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireAdmin(data.eventId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    for (const u of data.updates) {
      const cols = u.kind === "universal_back" ? null : ART_COLUMNS[u.kind];

      // Every id here comes off the payload, and the only thing requireAdmin
      // proved is that the caller holds a session for data.eventId. Checked
      // before the upload, the same way storeCard does it.
      //
      // `u.id` is polymorphic — an event_participants id for three kinds and an
      // events id for the fourth — so the universal back is the one case where
      // belonging to the event means BEING it. Unguarded it was the sharpest of
      // the three: it repointed another combine's card back at a file sitting in
      // this caller's own storage prefix.
      //
      // The lookup also reads the paths this entry is about to replace. The new
      // ones carry a timestamp, so nothing is overwritten, and a backfill that
      // does not delete what it replaced leaves every legacy original in the
      // bucket with no row pointing at it.
      let replaced: StoredSizes;
      if (!cols) {
        if (u.id !== data.eventId) throw new Error("That card back is not part of this event.");
        const { data: event, error: lookupError } = await supabaseAdmin
          .from("events")
          .select("card_back_path, card_back_path_thumb, card_back_path_medium")
          .eq("id", data.eventId)
          .maybeSingle();
        if (lookupError) throw lookupError;
        if (!event) throw new Error("Event not found");
        replaced = [event.card_back_path, event.card_back_path_thumb, event.card_back_path_medium];
      } else {
        const { data: row, error: lookupError } = await supabaseAdmin
          .from("event_participants")
          .select(
            "photo_path, photo_path_thumb, photo_path_medium, card_path, card_path_thumb, card_path_medium, card_back_path, card_back_path_thumb, card_back_path_medium",
          )
          .eq("id", u.id)
          .eq("event_id", data.eventId)
          .maybeSingle();
        if (lookupError) throw lookupError;
        if (!row) throw new Error("That athlete is not part of this event.");
        replaced = [row[cols[0]], row[cols[1]], row[cols[2]]];
      }

      // The scan and this write are minutes apart on a phone re-encoding one
      // image at a time, and an admin can upload new art in between. That upload
      // brought its own variants, so there is nothing left to do here — and
      // carrying on would put the OLD art back over it and then delete the new
      // files, since they are what the row now points at.
      if (replaced[0] !== u.source) continue;

      const basePath =
        u.kind === "universal_back"
          ? `cards/${data.eventId}/universal-back-backfill-${Date.now()}-${u.id}`
          : u.kind === "photo"
            ? `${data.eventId}/${u.id}-backfill-${Date.now()}`
            : `cards/${data.eventId}/${u.id}-${u.kind === "card_front" ? "front" : "back"}-backfill-${Date.now()}`;
      const paths = await uploadSized(supabaseAdmin, basePath, u.dataUrls);
      const patchPaths = {
        large: paths.large ?? "",
        medium: paths.medium ?? "",
        thumb: paths.thumb ?? "",
      };

      // Conditioned on the source as well, for the same race landing between
      // the check above and here. Nothing moving then means the art changed
      // under this write: the files just uploaded are the orphans, not the
      // ones the row points at.
      let moved: { id: string }[] | null;
      if (!cols) {
        const { data: updated, error } = await supabaseAdmin
          .from("events")
          .update({
            card_back_path: patchPaths.large,
            card_back_path_thumb: patchPaths.thumb,
            card_back_path_medium: patchPaths.medium,
          })
          .eq("id", data.eventId)
          .eq("card_back_path", u.source)
          .select("id");
        if (error) throw error;
        moved = updated;
      } else {
        const patch: Partial<Record<CardPathColumn, string | null>> = {};
        patch[cols[0]] = patchPaths.large;
        patch[cols[1]] = patchPaths.thumb;
        patch[cols[2]] = patchPaths.medium;
        const { data: updated, error } = await supabaseAdmin
          .from("event_participants")
          .update(patch)
          .eq("id", u.id)
          .eq("event_id", data.eventId)
          .eq(cols[0], u.source)
          .select("id");
        if (error) throw error;
        moved = updated;
      }
      if (moved.length === 0) {
        await removePaths(supabaseAdmin, [paths.large, paths.thumb, paths.medium]);
        throw new Error("That image changed while the backfill ran. Scan again.");
      }

      // Only after the row points at the new files, as storeCard does.
      await removePaths(supabaseAdmin, filesBehind(u.kind === "card_front", replaced));
    }
    return { ok: true };
  });

function slugify(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export const archiveEvent = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ eventId: zuuid() }).parse(d))
  .handler(async ({ data }) => {
    await requireAdmin(data.eventId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Splits and penalties belong to a run, and a run to this event: the join is
    // what keeps another combine's rows out of this one's snapshot. They are
    // also the tables that outgrow PostgREST's 1000-row cap first (a run carries
    // a split per station), so they are read a page at a time — a plain SELECT
    // would be cut off without a word and archived for good.
    const [event, eps, stations, runs, splits, penalties, drafts] = await Promise.all([
      supabaseAdmin.from("events").select("*").eq("id", data.eventId).maybeSingle(),
      supabaseAdmin
        .from("event_participants")
        .select("*, participant:participants(*)")
        .eq("event_id", data.eventId),
      supabaseAdmin.from("stations").select("*").eq("event_id", data.eventId),
      readAllRows((from, to) =>
        supabaseAdmin
          .from("runs")
          .select(
            "id, event_id, participant_id, attempt_number, started_at, finished_at, raw_time_ms, paused_duration_ms, penalty_ms, official_time_ms, status, is_official, created_at, updated_at",
          )
          .eq("event_id", data.eventId)
          .order("id")
          .range(from, to),
      ),
      readAllRows((from, to) =>
        supabaseAdmin
          .from("splits")
          .select(
            "id, run_id, station_id, recorded_at, cumulative_time_ms, segment_time_ms, entry_method, corrected, correction_reason, created_at, updated_at, run:runs!inner(event_id)",
          )
          .eq("run.event_id", data.eventId)
          .order("id")
          .range(from, to),
      ),
      readAllRows((from, to) =>
        supabaseAdmin
          .from("penalties")
          .select(
            "id, run_id, station_id, penalty_ms, reason, created_at, run:runs!inner(event_id)",
          )
          .eq("run.event_id", data.eventId)
          .order("id")
          .range(from, to),
      ),
      supabaseAdmin
        .from("draft_selections")
        .select("id, event_id, participant_id, selection_order, draft_position, selected_at")
        .eq("event_id", data.eventId),
    ]);
    // Every read throws on failure rather than coalescing to "none". The snapshot
    // goes into an append-only table the public reads, so one failed SELECT would
    // otherwise be archived for good as a combine with no runs, or no roster. The
    // paged reads throw for themselves; these are the single-shot ones.
    if (event.error) throw event.error;
    for (const read of [eps, stations, drafts]) {
      if (read.error) throw read.error;
    }
    if (!event.data) throw new Error("Event not found");
    // The join column is a filter, not part of the record the snapshot has always held.
    const withoutJoin = <T extends { run: unknown }>({ run: _run, ...row }: T) => row;
    const snapshot = {
      event: event.data,
      participants: eps.data ?? [],
      stations: stations.data ?? [],
      runs,
      splits: splits.map(withoutJoin),
      penalties: penalties.map(withoutJoin),
      drafts: drafts.data ?? [],
      archivedAt: new Date().toISOString(),
    };
    const base = slugify(`${event.data.name}-${event.data.year}`);
    let slug = base;
    for (let i = 2; i < 20; i++) {
      const { data: existing, error: slugError } = await supabaseAdmin
        .from("event_archive_snapshots")
        .select("id")
        .eq("slug", slug)
        .maybeSingle();
      // A failed lookup reads as "slug is free" and would skip the dedupe.
      if (slugError) throw slugError;
      if (!existing) break;
      slug = `${base}-${i}`;
    }
    const { error } = await supabaseAdmin.from("event_archive_snapshots").insert({
      event_id: data.eventId,
      slug,
      event_name: event.data.name,
      event_year: event.data.year,
      snapshot: snapshot as never,
    });
    if (error) throw error;
    return { ok: true, slug };
  });

export const listArchives = createServerFn({ method: "GET" }).handler(async () => {
  const sb = publicClient();
  const { data, error } = await sb
    .from("event_archive_snapshots")
    .select("id, slug, event_name, event_year, created_at")
    .order("created_at", { ascending: false });
  // Thrown, not coalesced to []: the Archive card reads an empty list as "this
  // combine has never been archived", and a failed read must not say that.
  if (error) throw error;
  return data;
});

export const getArchivedRecap = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ slug: z.string().min(1).max(80) }).parse(d))
  .handler(async ({ data }) => {
    const sb = publicClient();
    const { data: row, error } = await sb
      .from("event_archive_snapshots")
      .select("*")
      .eq("slug", data.slug)
      .maybeSingle();
    // Thrown, not returned as null: the recap loader turns null into "No recap
    // found.", and a failed read must reach its error screen instead.
    if (error) throw error;
    return row;
  });
