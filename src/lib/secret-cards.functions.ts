import { errorMessage } from "@/lib/errors";
import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { knownActor, type Actor } from "./require-auth.server";
import { keepArtPass, secretArtUrl, secretIntro, secretLayers } from "./secret-art.server";
import { requireLeagueAdmin } from "./league-admin.server";
import { artFile } from "./art-export";
import { isOut } from "./card-launch";
import {
  decodeCardLayers,
  decodeImageDataUrl,
  decodeIntro,
  removePaths,
  storeCardLayers,
  storeIntro,
} from "./media-store.server";
import { cardsWithExtras, extraPaths, signPath, startFrontExtras } from "./media-sign.server";
import { MAX_IMAGE_DATA_URL_LENGTH, VARIANT_WIDTHS, type CardLayers } from "./media";
import type { SecretCardRow, SecretCollectionRow, SecretPullRow } from "./secret-cards-rows";
import type { CollectionTrophy, CompletedCollection } from "./collection-trophies";
import type { SecretCardView } from "./secret-cards";
import {
  MAX_CARD_PEOPLE,
  MAX_CARD_PERSON,
  MAX_CARD_TEXT,
  SECRET_BORDER_FX_OPTIONS,
  SECRET_COLLECTION_ID_PATTERN,
  SECRET_FOIL_OPTIONS,
  SET_ACCENT_IDS,
} from "./secret-cards";
import { bestSecretTier, secretTierRank, toSecretTier, type SecretTier } from "./secret-rarity";
import { uuid as zuuid } from "./zod-uuid";
import { sqlNull } from "./rpc-null";
import { adminDb } from "./admin-db.server";
import { activeEventId } from "./active-event.server";
import { noStore } from "./no-store.server";
import { readAllRowsById } from "./paged-read.server";

/**
 * The daily secret card: a permanent league collection nobody can browse.
 *
 * INVARIANT: no member-facing handler in this file may ever accept a secret card
 * id. Every path that mints a secret's signed URL derives its id set server-side —
 * from the RPC's return value, or from this member's own ledger. That is why a
 * member cannot ask for a card they have not pulled: there is no parameter to
 * abuse. A filter is one refactor away from being dropped; a missing parameter is
 * not. If a future "share this card" feature needs an id, it needs a new threat
 * model first.
 *
 * A secret is dealt as a slot in the pack now — see pack.functions.ts and the
 * open_pack RPC. One pack per league day is enforced by the pack_opens row and a
 * row lock inside open_pack, not here. card-collection.ts deliberately lets a
 * device with IndexedDB blocked ask for a pack every load; the server answers
 * the same one back, and that is what closes it.
 */

/** Storage path for a card's art. Never the name, never a slug — see below. */
function artPath(cardId: string, ext: string, version: number) {
  // A signed URL carries its path in plaintext, so `secrets/07-the-dog.webp`
  // would hand anyone who pulled one card both the joke and the size of the set.
  // The bucket grants SELECT to service_role only, so it cannot be listed either.
  return `secrets/${cardId}/art-${version}.${ext}`;
}

function toView(
  row: SecretCardRow,
  artUrl: string | null,
  backUrl: string | null,
  tier: string,
): SecretCardView {
  return {
    id: row.id,
    name: row.name,
    flavour: row.flavour,
    foil: row.foil,
    borderFx: row.border_fx,
    collection: row.collection ?? null,
    artUrl,
    backUrl,
    // The level belongs to the copy, never to the card row — two people can hold
    // the same secret at two different levels, which is the whole point.
    tier: toSecretTier(tier),
  };
}

/**
 * A card row plus signed, resized urls for its two faces.
 *
 * Exported for pack.functions.ts, which signs every secret slot in a pack, and
 * for streaks.functions.ts, which pays a milestone out as a bonus secret — both
 * have to hand the reveal the same view this file builds, and duplicating the
 * signing would drift on VARIANT_WIDTHS the first time one of them changed.
 *
 * The INVARIANT at the top of this file still holds: both callers pass a row they
 * looked up from an id an RPC returned, never one that arrived in a request.
 *
 * `layers` is the card's depth, if the caller asked for it (see startCardLayers). Only
 * the full-size surfaces do: a promise, so it is signed alongside the art, and one the
 * caller makes, so a vault of cards is still a single request.
 *
 * The introduction has no way through here. It names and shows its card, so getMySecrets
 * puts it on afterwards and no other answer can.
 */
export async function signSecretCard(
  row: SecretCardRow,
  tier: string,
  /** Who the pictures are for. Null for somebody who may no longer see them: the card comes back with none. */
  viewer: Actor | null,
  layers?: Promise<CardLayers | undefined>,
): Promise<SecretCardView> {
  // Originals are multi-megabyte PNGs; the renderer hands back a WebP a fraction
  // of the size at the biggest width the card is ever shown at.
  const art = (path: string | null) =>
    viewer ? secretArtUrl(viewer, row.id, path, VARIANT_WIDTHS.large) : null;
  const view = toView(row, art(row.art_path), art(row.back_path), tier);
  const found = await layers;
  const depth = viewer ? secretLayers(viewer, row.id, row.art_path, found) : undefined;
  return depth ? { ...view, layers: depth } : view;
}

/**
 * The secrets whoever is asking has pulled, and only those.
 *
 * Deactivated cards are deliberately not filtered out: you pulled it, you keep
 * it. Retiring a card removes it from future pulls, never from somebody's vault.
 */
export const getMySecrets = createServerFn({ method: "GET" }).handler(async () => {
  noStore();
  // A device with no identity yet owns nothing — that is an empty vault, not an
  // error. This used to throw and blank the screen on the very first paint of the
  // vault. One whose identity was refused is another matter: see `knownActor`.
  const actor = await knownActor();
  if (!actor) return { cards: [], pulled: 0 };
  const db = await adminDb();

  const { data: pulls, error } = await db
    .from("secret_card_pulls")
    .select("secret_card_id, pulled_on, is_duplicate, tier, acquired_at")
    .eq(actor.kind === "member" ? "participant_id" : "guest_id", actor.id)
    .order("pulled_on", { ascending: false })
    .returns<
      Pick<
        SecretPullRow,
        "secret_card_id" | "pulled_on" | "is_duplicate" | "tier" | "acquired_at"
      >[]
    >();
  if (error) throw error;

  // Ownership comes from the non-duplicate rows; duplicates only bump the count.
  const owned = new Map<
    string,
    { firstPulledOn: string; acquiredAt: string; count: number; tier: string; levels: SecretTier[] }
  >();
  for (const p of pulls) {
    const seen = owned.get(p.secret_card_id);
    if (seen) {
      seen.count += 1;
      // Ordered newest first, so every later row is older than the one held.
      seen.firstPulledOn = p.pulled_on;
      // Its own order: the copy with the oldest history can be the one that was traded in today.
      if (Date.parse(p.acquired_at) < Date.parse(seen.acquiredAt)) seen.acquiredAt = p.acquired_at;
      // Best wins across every copy. Postgres hands ownership to the best copy
      // when one is added, but a better copy that arrived before 20261007120000
      // by trade or purchase can still sit as a duplicate under a worse owner,
      // and the vault should show the level actually held.
      seen.tier = bestSecretTier(seen.tier, p.tier);
      seen.levels.push(toSecretTier(p.tier));
    } else {
      owned.set(p.secret_card_id, {
        firstPulledOn: p.pulled_on,
        acquiredAt: p.acquired_at,
        count: 1,
        tier: toSecretTier(p.tier),
        levels: [toSecretTier(p.tier)],
      });
    }
  }
  if (owned.size === 0) return { cards: [], pulled: 0 };

  const ownedIds = [...owned.keys()];
  const [{ data: rows, error: rowsError }, owners] = await Promise.all([
    db.from("secret_cards").select("*").in("id", ownedIds).returns<SecretCardRow[]>(),
    // The `.in(...)` is load-bearing, not an optimisation. Without it this reads
    // the whole ledger and the size of the set is sitting in a local variable one
    // careless `return` away from the wire — the exact failure the INVARIANT at
    // the top of this file exists to prevent.
    //
    // secret_card_pulls_owned_once and its guest twin together make at most one
    // non-duplicate row per identity per card, guests among them, which is the point of
    // them having identities. At any one moment, that is: a better copy takes the mark
    // over, and between two pages both can turn up. So it is people that are counted.
    //
    // In pages: a league of collectors has more rows than one answer carries, and a
    // count off the first thousand says "only you" of cards half the league holds. By id,
    // because somebody opens a pack or trades while they are read, and an owner that slips
    // between two pages says "only you" as well.
    // And on its own: these are a line under a card, so without them the vault is
    // still the vault, and nothing is claimed about who else has what.
    readAllRowsById((after) =>
      db
        .from("secret_card_pulls")
        .select("id, secret_card_id, participant_id, guest_id")
        .in("secret_card_id", ownedIds)
        .eq("is_duplicate", false)
        .gt("id", after)
        .order("id"),
    ).then(
      (all) => {
        const people = new Map<string, Set<string | null>>();
        for (const p of all) {
          const having = people.get(p.secret_card_id) ?? new Set();
          people.set(p.secret_card_id, having.add(p.participant_id ?? p.guest_id));
        }
        return people;
      },
      (e: unknown) => {
        console.error("[vault] owner counts failed:", e);
        return null;
      },
    ),
  ]);
  // A vault missing a card reads as a card that is gone, and the display it was pinned to
  // would be saved without it. Every pull points at a card row, which cannot be deleted while
  // it does, so fewer rows than ids is a read that went wrong and not a smaller collection.
  if (rowsError) throw rowsError;
  const held = rows.flatMap((row) => {
    const mine = owned.get(row.id);
    return mine ? [{ row, mine }] : [];
  });
  if (held.length < owned.size) throw new Error("Could not read every card");
  // The one member answer that may carry a film, the names on a card or its words: everything in
  // it is a card they own.
  keepArtPass(actor);
  const extrasOf = startFrontExtras(held.map(({ row }) => row.art_path));
  const cards = await Promise.all(
    held.map(async ({ row, mine }) => {
      const extras = extrasOf(row.art_path);
      const card = await signSecretCard(
        row,
        mine.tier,
        actor,
        extras.then((found) => found?.layers),
      );
      const intro = secretIntro(actor, row.id, row.art_path, (await extras)?.intro);
      return {
        ...card,
        ...(intro && { intro }),
        ...(row.people?.length && { people: row.people }),
        ...(row.aliases?.length && { aliases: row.aliases }),
        ...(row.card_text && { cardText: row.card_text }),
        firstPulledOn: mine.firstPulledOn,
        acquiredAt: mine.acquiredAt,
        count: mine.count,
        // By level and not by day: which copy came first is no part of the answer.
        levels: mine.levels.sort((a, b) => secretTierRank(b) - secretTierRank(a)),
        // How many people have found this one. A count of 1 means you are the only
        // person who ever has — a statement about your card, which leaks nothing
        // about the cards you have not seen. Null when nobody could count: "only you"
        // is the one claim here that a missing answer must never make.
        ownerCount: owners?.get(row.id)?.size ?? null,
      };
    }),
  );
  // Newest pull first, so the card you just turned over is at the front.
  cards.sort((a, b) => b.firstPulledOn.localeCompare(a.firstPulledOn));
  // `pulled` is how many this member owns, and `ownerCount` is a count of people.
  // Neither is a set size: there is still no denominator over the SET anywhere in
  // this response, and adding one would give away how many secrets exist.
  return { cards, pulled: cards.length };
});

/**
 * The whole catalogue, with how many people have found each card.
 *
 * Guarded, unlike the read-only handlers in media.functions.ts — this one returns
 * the set. The owner counts are the one thing that escapes the silence rule: the
 * admin authored these cards, and without the counts they cannot tell when the
 * league has exhausted the set and it is time to upload more.
 */
export const listSecretCards = createServerFn({ method: "GET" }).handler(async () => {
  await requireLeagueAdmin();
  noStore();
  const db = await adminDb();

  const [{ data: rows }, { data: pulls }, { data: claimedRows }] = await Promise.all([
    db
      .from("secret_cards")
      .select("*")
      .order("created_at", { ascending: true })
      .returns<SecretCardRow[]>(),
    db
      .from("secret_card_pulls")
      .select("secret_card_id, participant_id, is_duplicate")
      .eq("is_duplicate", false)
      .returns<Pick<SecretPullRow, "secret_card_id" | "participant_id">[]>(),
    // Claimed, not issued. Counting every code printed would include people who
    // never used one, and `exhausted` below is measured against this number.
    //
    // The ids rather than a `head: true` count, because `exhausted` needs both
    // ends of its comparison drawn from the SAME population, and a bare number
    // cannot say who is in it. See `memberOwners` below.
    db
      .from("member_codes")
      .select("participant_id")
      .not("claimed_at", "is", null)
      .returns<{ participant_id: string }[]>(),
  ]);

  const claimedIds = new Set((claimedRows ?? []).map((r) => r.participant_id));

  // Two counts, because they answer different questions. `owners` is how many
  // people hold a card — guests included, matching the number everyone else sees.
  // `memberOwners` is the one `exhausted` is measured with, because it is
  // compared against the claimed-member count: guests would push it over the line
  // while members still had cards to find, and the panel would go quiet early.
  //
  // Counted over the claimed roster rather than over anyone with an identity,
  // for the same reason and one the guest rule alone does not cover. Re-issuing
  // codes nulls `member_codes.claimed_at` and leaves the participant's pulls
  // standing, so between a rotation and everybody re-claiming their slip, a
  // rotated player's historical pulls were clearing the bar for members who are
  // genuinely still looking — and the panel went quiet on a drop that had not.
  const owners = new Map<string, number>();
  const memberOwners = new Map<string, number>();
  for (const p of pulls ?? []) {
    owners.set(p.secret_card_id, (owners.get(p.secret_card_id) ?? 0) + 1);
    if (p.participant_id && claimedIds.has(p.participant_id)) {
      memberOwners.set(p.secret_card_id, (memberOwners.get(p.secret_card_id) ?? 0) + 1);
    }
  }

  const claimed = claimedIds.size;
  const checking = cardsWithExtras((rows ?? []).flatMap((row) => row.art_path ?? []));
  const cards = await Promise.all(
    (rows ?? []).map(async (row) => {
      const artUrl = await signPath(row.art_path, VARIANT_WIDTHS.medium);
      const extras = await checking;
      const has = extras?.get(row.art_path ?? "");
      return {
        id: row.id,
        name: row.name,
        flavour: row.flavour,
        foil: row.foil,
        borderFx: row.border_fx,
        active: row.active,
        weight: row.weight,
        collection: row.collection ?? null,
        hasArt: !!row.art_path,
        artUrl,
        // Null when storage could not be asked, which is not the same as having none.
        hasDepth: extras && !!has?.depth,
        hasIntro: extras && !!has?.intro,
        // Null while the column is not there yet, and an empty list when nobody is named.
        people: row.people ?? null,
        aliases: row.aliases ?? null,
        cardText: row.card_text ?? null,
        // Uploaded for the next launch, and in no pack until then.
        waiting: !isOut(row.goes_live_at),
        ownerCount: owners.get(row.id) ?? 0,
      };
    }),
  );

  // Mirrors pull_secret_card's WHERE clause: weight 0 takes a card out of the
  // daily draw without retiring it, so it can never be "found" and must not
  // hold the set back from reading as exhausted.
  const pullable = cards.filter((c) => c.active && c.hasArt && c.weight > 0 && !c.waiting);

  // Roster for the grant control: id + display name only, sorted for the picker.
  // Kept on this response so the panel needs no second round trip; the admin
  // already sees the whole set here, so exposing the roster is not a new leak.
  const { data: rosterRows } = await db
    .from("participants")
    .select("id, name, nickname")
    .eq("active", true)
    .order("name", { ascending: true });
  const participants = (rosterRows ?? []).map((p) => ({
    id: p.id,
    // Both, where there are both: a first name alone can be two people, and a card is handed
    // over by it.
    name: p.nickname && p.nickname !== p.name ? `${p.name} (${p.nickname})` : p.name,
  }));

  // Every set, hidden ones included: this is the screen where they are managed.
  const { data: collectionRows } = await db
    .from("secret_collections")
    .select("id, label, accent, sort_order, active")
    .order("sort_order", { ascending: true })
    .order("label", { ascending: true })
    .returns<SecretCollectionRow[]>();
  const collections = (collectionRows ?? []).map((c) => ({
    id: c.id,
    label: c.label,
    accent: c.accent ?? null,
    sortOrder: c.sort_order,
    active: c.active,
  }));

  return {
    cards,
    collections,
    claimedMembers: claimed,
    // Everyone who could pull has pulled everything there is. The panel says so,
    // because otherwise the admin has no way to know the daily drop has gone
    // quiet and turned into nothing but duplicates.
    exhausted:
      claimed > 0 &&
      pullable.length > 0 &&
      pullable.every((c) => (memberOwners.get(c.id) ?? 0) >= claimed),
    participants,
  };
});

const cardName = z.string().trim().min(1).max(60);
const cardFlavour = z.string().trim().max(240);
const cardPeople = z.array(z.string().trim().min(1).max(MAX_CARD_PERSON)).max(MAX_CARD_PEOPLE);
const cardText = z.string().trim().max(MAX_CARD_TEXT);
// The columns carry no CHECK, so these enums are the whole enforcement layer —
// derived from the same option lists the panel renders, so the two cannot drift.
const cardFoil = z.enum(SECRET_FOIL_OPTIONS.map((o) => o.id) as [string, ...string[]]);
const cardBorderFx = z.enum(SECRET_BORDER_FX_OPTIONS.map((o) => o.id) as [string, ...string[]]);
// Looser than decodeImageDataUrl, which has the last word at MAX_IMAGE_DATA_URL_LENGTH.
const cardArt = z.string().min(32).max(12_000_000);
// Sets are data now, so this validates the *shape* of an id and existence is
// checked against secret_collections by assertCollections below. Nullable rather
// than just optional wherever it appears: clearing a card back to unsorted is a
// real edit, and `undefined` already means "leave it alone" in updateSecretCard.
const cardCollection = z.string().trim().regex(SECRET_COLLECTION_ID_PATTERN);
const collectionLabel = z.string().trim().min(1).max(40);

/**
 * Reject set ids nobody authored.
 *
 * The column is unconstrained text, so without this a typo'd id would file a card
 * into a set that renders as its own slug and can never be found again.
 */
async function assertCollections(ids: readonly (string | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((i): i is string => !!i))];
  if (wanted.length === 0) return;
  const db = await adminDb();
  const { data, error } = await db
    .from("secret_collections")
    .select("id")
    .in("id", wanted)
    .returns<{ id: string }[]>();
  if (error) throw error;
  const known = new Set(data.map((r) => r.id));
  const missing = wanted.filter((id) => !known.has(id));
  if (missing.length) throw new Error(`Unknown card set: ${missing.join(", ")}`);
}

/** The sets, in the order the admin arranged them. Hidden ones are left out. */
export const getSecretCollections = createServerFn({ method: "GET" }).handler(async () => {
  const db = await adminDb();
  const { data, error } = await db
    .from("secret_collections")
    .select("id, label, accent, sort_order, active")
    .eq("active", true)
    .order("sort_order", { ascending: true })
    .order("label", { ascending: true })
    .returns<SecretCollectionRow[]>();
  if (error) throw error;
  // Names and colours of sets, never their sizes: a theme says nothing about
  // what is inside one, so the silence rule at the top of this file still holds.
  return {
    collections: data.map((c) => ({ id: c.id, label: c.label, accent: c.accent ?? null })),
  };
});

/**
 * Every finished set in the league, whose it is, and how big it was.
 *
 * Unguarded, like getSecretCollections above — and unlike it, this one DOES
 * return sizes. That is not a hole in the silence rule at the top of this file,
 * it is the rule's one designed exception: a size here only ever describes a set
 * somebody has already completed, and a set nobody has finished appears nowhere
 * in this response at all. Seeing that Gary finished Pets at nine is the trophy
 * working; there is no shape here that can leak the size of a set still in play.
 *
 * The whole league rather than one person, because the shelf, the badges and
 * other people's player pages all read from it and it is thirteen people's worth
 * of rows. The label is resolved server-side so a hidden or renamed set still
 * renders as something rather than as a raw slug.
 */
export const getCollectionTrophies = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data, error } = await db
    .from("collection_trophies")
    .select("participant_id, collection_id, size_at_completion, completed_on, via")
    .order("completed_on", { ascending: false })
    .returns<
      {
        participant_id: string;
        collection_id: string;
        size_at_completion: number;
        completed_on: string;
        via: string;
      }[]
    >();
  if (error) throw error;

  const ids = [...new Set(data.map((t) => t.collection_id))];
  const labels = new Map<string, string>();
  if (ids.length) {
    const { data: sets, error: setError } = await db
      .from("secret_collections")
      .select("id, label")
      .in("id", ids)
      .returns<Pick<SecretCollectionRow, "id" | "label">[]>();
    if (setError) throw setError;
    for (const set of sets) labels.set(set.id, set.label);
  }

  const trophies: CollectionTrophy[] = data.map((t) => ({
    participantId: t.participant_id,
    collection: t.collection_id,
    // An id whose set was hidden or renamed away still has a trophy pointing at
    // it, so it renders as itself rather than disappearing — the same fallback
    // secretCollectionLabel makes.
    label: labels.get(t.collection_id) ?? t.collection_id,
    size: t.size_at_completion,
    completedOn: t.completed_on,
    via: t.via,
  }));
  return { trophies };
});

/** Create a set. The id is derived from the name once, then never changes. */
export const createSecretCollection = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ label: collectionLabel }).parse(d))
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    const { toSecretCollectionId } = await import("./secret-cards");
    const id = toSecretCollectionId(data.label);
    if (!SECRET_COLLECTION_ID_PATTERN.test(id)) {
      return { ok: false as const, reason: "bad_name" as const };
    }
    const db = await adminDb();
    const { data: existing } = await db
      .from("secret_collections")
      .select("id")
      .eq("id", id)
      .maybeSingle<{ id: string }>();
    if (existing) return { ok: false as const, reason: "exists" as const };

    // Land at the bottom of the list; reordering is a separate, explicit edit.
    const { data: last } = await db
      .from("secret_collections")
      .select("sort_order")
      .order("sort_order", { ascending: false })
      .limit(1)
      .maybeSingle<{ sort_order: number }>();

    const { error } = await db
      .from("secret_collections")
      .insert({ id, label: data.label, sort_order: (last?.sort_order ?? 0) + 10 });
    if (error) throw error;
    return { ok: true as const, id, label: data.label };
  });

/** Rename, recolour, reorder or hide a set. The id is never touched — rows point at it. */
export const updateSecretCollection = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        id: cardCollection,
        label: collectionLabel.optional(),
        sortOrder: z.number().int().min(0).max(100_000).optional(),
        active: z.boolean().optional(),
        // Null clears the theme; anything outside the preset list is rejected
        // rather than stored, so the column can only ever hold a colour the app
        // knows how to render.
        accent: z.union([z.enum(SET_ACCENT_IDS as [string, ...string[]]), z.null()]).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    const patch: {
      label?: string;
      sort_order?: number;
      active?: boolean;
      accent?: string | null;
    } = {};
    if (data.label !== undefined) patch.label = data.label;
    if (data.sortOrder !== undefined) patch.sort_order = data.sortOrder;
    if (data.active !== undefined) patch.active = data.active;
    if (data.accent !== undefined) patch.accent = data.accent;
    if (Object.keys(patch).length === 0) return { ok: true as const };

    const db = await adminDb();
    const { data: row, error } = await db
      .from("secret_collections")
      .update(patch)
      .eq("id", data.id)
      .select("id")
      .maybeSingle<{ id: string }>();
    if (error) throw error;
    if (!row) return { ok: false as const, reason: "not_found" as const };
    return { ok: true as const };
  });

/**
 * Remove a set, but only an empty one.
 *
 * Deleting a set with cards in it would leave those rows pointing at an id with
 * no label — they would render as a raw slug and lose their shelf. Hiding is the
 * answer for a set that has served its purpose.
 */
export const deleteSecretCollection = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ id: cardCollection }).parse(d))
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    const db = await adminDb();
    const { count } = await db
      .from("secret_cards")
      .select("id", { count: "exact", head: true })
      .eq("collection", data.id);
    if ((count ?? 0) > 0) return { ok: false as const, reason: "in_use" as const, cards: count };

    // A set with no cards left can still have been finished by somebody, and
    // collection_trophies references it ON DELETE RESTRICT precisely so that
    // history cannot be deleted out from under them. Checked here as well so it
    // arrives as a sentence rather than a raw foreign-key violation.
    const { count: trophies } = await db
      .from("collection_trophies")
      .select("participant_id", { count: "exact", head: true })
      .eq("collection_id", data.id);
    if ((trophies ?? 0) > 0) {
      return { ok: false as const, reason: "has_trophies" as const, trophies };
    }

    const { error } = await db.from("secret_collections").delete().eq("id", data.id);
    // Neither of the two above, so the one other table that names a set: a day whose pack
    // promises everybody a card of it.
    if (error?.code === "23503") return { ok: false as const, reason: "promised" as const };
    if (error) throw error;
    return { ok: true as const };
  });

const newCard = z.object({
  /**
   * The card's id, chosen by the phone, so that sending the same card twice cannot make two of it.
   * A phone that lost the answer to its first try has no other way to know.
   */
  id: zuuid().optional(),
  name: cardName,
  flavour: cardFlavour.optional(),
  collection: cardCollection.optional(),
  dataUrl: cardArt.optional(),
});

type AddedCard =
  | {
      name: string;
      ok: true;
      id: string;
      hasArt: boolean;
      /** Which art the card has, for what goes with it. Null when that is not the art just sent. */
      version: string | null;
      /** It was in the set before, and nothing about it was changed. */
      already: boolean;
    }
  | { name: string; ok: false; error: string };

/**
 * The version of the art a card is added with: the moment of its row. Art that replaces it is
 * named after its own moment, so this alone says whether a card still has the art it came with.
 */
const firstVersion = (row: SecretCardRow) => Date.parse(row.created_at);

/** The answer for a card that is in the set with art, sent again. */
function alreadyThere(row: SecretCardRow & { art_path: string }): AddedCard {
  const { version } = artFile(row.art_path);
  const original = Number(version) === firstVersion(row);
  return {
    name: row.name,
    ok: true,
    id: row.id,
    hasArt: true,
    version: original ? version : null,
    already: true,
  };
}

async function addCard(input: z.infer<typeof newCard>, waits: boolean): Promise<AddedCard> {
  const db = await adminDb();
  const { name } = input;
  const inserted = await db
    .from("secret_cards")
    .insert({
      ...(input.id && { id: input.id }),
      name,
      flavour: input.flavour ?? null,
      collection: input.collection ?? null,
    })
    .select("*")
    .single<SecretCardRow>();
  let row = inserted.data;
  if (inserted.error) {
    // 23505: the id is taken, so this card came through on an earlier try.
    if (!input.id || inserted.error.code !== "23505") {
      return { name, ok: false, error: inserted.error.message };
    }
    const found = await db
      .from("secret_cards")
      .select("*")
      .eq("id", input.id)
      .maybeSingle<SecretCardRow>();
    row = found.data;
    // Without art, the earlier try broke off halfway and this one finishes it.
    if (row?.art_path) return alreadyThere({ ...row, art_path: row.art_path });
  }
  if (!row) return { name, ok: false, error: "That card could not be read back." };
  const { id } = row;

  // Before the art, because the art is what puts a card in packs, and a card somebody has pulled
  // cannot be taken back. The screen said it would wait; a database without the launch in it, or
  // one whose time has just come, would have dealt it.
  if (waits && isOut(row.goes_live_at)) {
    await db.from("secret_cards").delete().eq("id", id);
    return { name, ok: false, error: "Not added: it would have gone into packs right away." };
  }
  if (!input.dataUrl) return { name, ok: true, id, hasArt: false, version: null, already: false };
  try {
    return await storeFirstArt(row, input.dataUrl);
  } catch (e) {
    // The row survives without art. It is invisible to the pull until the
    // admin retries the upload, which is the safe direction to fail.
    return { name, ok: false, error: errorMessage(e, "upload failed") };
  }
}

/**
 * Add cards to the set. Bulk, because the alternative is twelve rounds of pick-
 * file-type-name-tap-save on a phone the night before, which does not happen.
 *
 * Each card is inserted before its art is uploaded, so a failed upload leaves a
 * row with no art_path. pull_secret_card skips those: an artless card must never
 * be pullable or it burns somebody's once-a-day pull on a blank.
 */
export const createSecretCards = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        cards: z.array(newCard).min(1).max(40),
        /** The screen promised that these wait for the launch. */
        waits: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    await assertCollections(data.cards.map((c) => c.collection));
    const results: AddedCard[] = [];
    for (const input of data.cards) results.push(await addCard(input, data.waits ?? false));
    return { ok: true as const, results };
  });

async function uploadArt(cardId: string, dataUrl: string, version: number) {
  const { contentType, ext, bytes } = decodeImageDataUrl(dataUrl);
  const path = artPath(cardId, ext, version);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.storage
    .from("participant-photos")
    .upload(path, bytes, { contentType, upsert: true });
  if (error) throw error;
  return path;
}

/**
 * The art a new card comes with, for as long as it has none.
 *
 * A try that seemed lost can still be running when the next one is made. Whichever comes second
 * leaves the card alone, or it would take the depth and the film away with the art it replaced.
 */
async function storeFirstArt(row: SecretCardRow, dataUrl: string): Promise<AddedCard> {
  const { id, name } = row;
  const path = await uploadArt(id, dataUrl, firstVersion(row));
  const db = await adminDb();
  const { data: updated, error } = await db
    .from("secret_cards")
    .update({ art_path: path })
    .eq("id", id)
    .is("art_path", null)
    .select("id");
  if (error) throw error;
  if (updated.length > 0) {
    return { name, ok: true, id, hasArt: true, version: artFile(path).version, already: false };
  }
  const now = await cameTooLate(db, id, path);
  if (!now?.art_path) throw new Error("That card was removed meanwhile.");
  return alreadyThere({ ...now, art_path: now.art_path });
}

/** What a card has after all, when `path` was uploaded for it and something else got there first. */
async function cameTooLate(
  db: SupabaseClient,
  id: string,
  path: string,
): Promise<SecretCardRow | null> {
  const { data: now, error } = await db
    .from("secret_cards")
    .select("*")
    .eq("id", id)
    .maybeSingle<SecretCardRow>();
  // Not knowing is no reason to delete: the same file sent twice has the same path.
  if (error) throw error;
  if (now?.art_path !== path) await removePaths(db, [path]);
  return now;
}

/**
 * Whether a card's art is already what is being sent under the same version.
 *
 * A corrected picture that kept the number of the download would otherwise be taken for the old
 * one, and its depth and film would go beside a picture they were not made from.
 */
async function refuseOtherArt(db: SupabaseClient, path: string, dataUrl: string) {
  const { data, error } = await db.storage.from("participant-photos").download(path);
  if (error) throw error;
  const there = new Uint8Array(await data.arrayBuffer());
  const { bytes } = decodeImageDataUrl(dataUrl);
  if (there.length === bytes.length && there.every((byte, i) => byte === bytes[i])) return;
  throw new Error(
    "This card has a different picture with the same number in its name. Make the number one higher in the names of all four files and add them again.",
  );
}

/**
 * Give a card other art: upload the bytes, then point the row at them.
 *
 * `version` is for art that comes with its depth and film, which carry it in their names. Sent a
 * second time it is already there, so a batch that broke off is simply dropped again.
 */
async function storeArt(cardId: string, dataUrl: string, version?: string) {
  const db = await adminDb();

  const { data: prev, error: readErr } = await db
    .from("secret_cards")
    .select("art_path")
    .eq("id", cardId)
    .maybeSingle<Pick<SecretCardRow, "art_path">>();
  // Unread, a newer picture would look like no picture at all.
  if (readErr) throw readErr;
  const before = prev?.art_path ?? null;

  if (version && before) {
    const now = artFile(before).version;
    if (now === version) {
      await refuseOtherArt(db, before, dataUrl);
      return before;
    }
    // An old package found again must not undo a newer picture.
    if (Number(now) > Number(version)) throw new Error("This card has newer art already.");
  }

  const path = await uploadArt(cardId, dataUrl, version ? Number(version) : Date.now());

  // Only over the art looked at above: a newer one can have come in during the upload.
  const row = db.from("secret_cards").update({ art_path: path }).eq("id", cardId);
  const { data: updated, error: dbErr } = await (
    before ? row.eq("art_path", before) : row.is("art_path", null)
  ).select("id");
  if (dbErr) throw dbErr;
  if (updated.length === 0) {
    const now = await cameTooLate(db, cardId, path);
    if (now?.art_path === path) return path;
    throw new Error("This card's art changed meanwhile. Add it again.");
  }

  // Only bin the old file once the new one is safely referenced — the same
  // ordering uploadEventCardBack uses, so a failure never leaves a card pointing
  // at bytes that are gone.
  if (before && before !== path) await removePaths(db, filesBesideArt(before));
  return path;
}

/** One piece of art and everything stored beside it. Nothing else points at those files. */
function filesBesideArt(artPath: string): string[] {
  return [artPath, ...extraPaths(artPath)];
}

export const uploadSecretCardArt = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        id: zuuid(),
        dataUrl: cardArt,
        // A moment in milliseconds, like every version this app gives.
        version: z
          .string()
          .regex(/^\d{13}$/)
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    const path = await storeArt(data.id, data.dataUrl, data.version);
    return { ok: true as const, url: await signPath(path) };
  });

/**
 * Where a card's art is, for files that were made from `version` of it.
 *
 * Depth cut for the old picture would tear the new one, and a film of it would end on a
 * card nobody has. Nothing about the files themselves gives that away.
 */
async function artMadeFrom(cardId: string, version: string): Promise<string> {
  const db = await adminDb();
  const { data: row, error } = await db
    .from("secret_cards")
    .select("art_path")
    .eq("id", cardId)
    .maybeSingle<Pick<SecretCardRow, "art_path">>();
  if (error) throw error;
  if (!row) throw new Error("That card is not in the set any more.");
  if (!row.art_path) throw new Error("Add that card's art first.");
  if (artFile(row.art_path).version !== version) {
    throw new Error("This card's art has changed since. Download it again.");
  }
  return row.art_path;
}

/** Give a card depth: the two files somebody made from its art. */
export const uploadSecretCardLayers = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        id: zuuid(),
        version: z.string().min(1).max(200),
        maps: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
        backdrop: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    const files = decodeCardLayers(data);
    const artPath = await artMadeFrom(data.id, data.version);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await storeCardLayers(supabaseAdmin, artPath, files);
    return { ok: true as const };
  });

/** Give a card its introduction: the film somebody made from its art. */
export const uploadSecretCardIntro = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        id: zuuid(),
        version: z.string().min(1).max(200),
        file: z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    const bytes = decodeIntro(data.file);
    const artPath = await artMadeFrom(data.id, data.version);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await storeIntro(supabaseAdmin, artPath, bytes);
    return { ok: true as const };
  });

/** Long enough for a phone to fetch the whole set. These urls open the full catalogue. */
const ART_DOWNLOAD_TTL_S = 60 * 60;

/**
 * Every card's art as it is stored, for the commissioner to download in one go.
 *
 * Signed here and not through signPath, whose cache is shared with what players are
 * served. A url storage would not sign comes back null, so the screen can name the card.
 */
export const getSecretArtFiles = createServerFn({ method: "GET" }).handler(async () => {
  await requireLeagueAdmin();
  noStore();
  const db = await adminDb();
  const { data: rows, error } = await db
    .from("secret_cards")
    .select("id, name, art_path")
    .not("art_path", "is", null)
    .order("created_at", { ascending: true })
    .returns<{ id: string; name: string; art_path: string }[]>();
  if (error) throw error;
  if (rows.length === 0) return [];

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: signed, error: signError } = await supabaseAdmin.storage
    .from("participant-photos")
    .createSignedUrls(
      rows.map((row) => row.art_path),
      ART_DOWNLOAD_TTL_S,
    );
  if (signError) throw signError;
  const urls = new Map(signed.map((file) => [file.path, file.signedUrl]));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    ...artFile(row.art_path),
    url: urls.get(row.art_path) || null,
  }));
});

export const updateSecretCard = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        id: zuuid(),
        name: cardName.optional(),
        flavour: cardFlavour.nullable().optional(),
        active: z.boolean().optional(),
        // Same bounds as the CHECK constraint on secret_cards.weight.
        weight: z.number().int().min(0).max(10_000).optional(),
        foil: cardFoil.optional(),
        borderFx: cardBorderFx.optional(),
        collection: cardCollection.nullable().optional(),
        people: cardPeople.optional(),
        aliases: cardPeople.optional(),
        cardText: cardText.nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    await assertCollections([data.collection]);
    const db = await adminDb();
    // Built as a literal rather than spread from `data`: supabase-js rejects an
    // index-signature object in .update(), and a spread would let a caller set id.
    const patch: {
      name?: string;
      flavour?: string | null;
      active?: boolean;
      weight?: number;
      foil?: string;
      border_fx?: string;
      collection?: string | null;
      people?: string[];
      aliases?: string[];
      card_text?: string | null;
    } = {};
    if (data.name !== undefined) patch.name = data.name;
    if (data.flavour !== undefined) patch.flavour = data.flavour;
    if (data.active !== undefined) patch.active = data.active;
    if (data.weight !== undefined) patch.weight = data.weight;
    if (data.foil !== undefined) patch.foil = data.foil;
    if (data.borderFx !== undefined) patch.border_fx = data.borderFx;
    if (data.collection !== undefined) patch.collection = data.collection;
    if (data.people !== undefined) patch.people = data.people;
    if (data.aliases !== undefined) patch.aliases = data.aliases;
    if (data.cardText !== undefined) patch.card_text = data.cardText || null;
    if (Object.keys(patch).length === 0) return { ok: true as const };

    // .select() after the update so a nonexistent id reports failure rather than
    // succeeding silently against zero rows.
    const { data: row, error } = await db
      .from("secret_cards")
      // The generated types have not met the three newest columns.
      .update(patch as Omit<typeof patch, "people" | "aliases" | "card_text">)
      .eq("id", data.id)
      .select("id")
      .maybeSingle<{ id: string }>();
    if (error) throw error;
    if (!row) return { ok: false as const, reason: "not_found" as const };
    return { ok: true as const };
  });

/**
 * Apply one foil and/or border to a whole set in a single write.
 *
 * Twelve WAGs used to mean twelve taps and twelve round trips; a set is the unit
 * an admin actually thinks in. `collection: null` targets the unsorted pile,
 * which is why the filter branches on `is` rather than `eq` — Postgres never
 * matches NULL with `=`.
 */
export const updateSecretCollectionLook = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        collection: cardCollection.nullable(),
        foil: cardFoil.optional(),
        borderFx: cardBorderFx.optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    await assertCollections([data.collection]);
    const patch: { foil?: string; border_fx?: string } = {};
    if (data.foil !== undefined) patch.foil = data.foil;
    if (data.borderFx !== undefined) patch.border_fx = data.borderFx;
    if (Object.keys(patch).length === 0) return { ok: true as const, updated: 0 };

    const db = await adminDb();
    const query = db.from("secret_cards").update(patch);
    const { data: rows, error } =
      data.collection === null
        ? await query.is("collection", null).select("id").returns<{ id: string }[]>()
        : await query.eq("collection", data.collection).select("id").returns<{ id: string }[]>();
    if (error) throw error;
    return { ok: true as const, updated: rows.length };
  });

/**
 * Remove a card from the set.
 *
 * If anyone has pulled it, it is deactivated instead of deleted — the ledger is
 * the permanent record of what somebody actually found, and the ON DELETE
 * RESTRICT on secret_card_pulls enforces that whatever this code does. This
 * branch exists to turn a foreign-key error into an answer the panel can explain.
 */
export const deleteSecretCard = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ id: zuuid() }).parse(d))
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    const db = await adminDb();

    const { count } = await db
      .from("secret_card_pulls")
      .select("id", { count: "exact", head: true })
      .eq("secret_card_id", data.id);

    if ((count ?? 0) > 0) {
      const { error } = await db.from("secret_cards").update({ active: false }).eq("id", data.id);
      if (error) throw error;
      return { ok: false as const, reason: "has_pulls" as const, deactivated: true };
    }

    const { data: row } = await db
      .from("secret_cards")
      .select("art_path")
      .eq("id", data.id)
      .maybeSingle<Pick<SecretCardRow, "art_path">>();

    const { error } = await db.from("secret_cards").delete().eq("id", data.id);
    if (error) throw error;

    if (row?.art_path) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await removePaths(supabaseAdmin, filesBesideArt(row.art_path));
    }
    return { ok: true as const };
  });

/**
 * Hand a specific secret card to a participant.
 *
 * Ledger entry is marked `granted = true`, so it neither collides with today's
 * daily pull nor spends it. If the participant already owns the card this
 * records a duplicate (their vault still shows count +1); if not, they now own
 * it. Uses grant_secret_card so the check runs inside the same transaction as
 * the insert.
 */
export const grantSecretCard = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        participantId: zuuid(),
        cardId: zuuid(),
        /** See grantCard: one key per grant the commissioner meant to make. */
        grantKey: z.string().min(8).max(64),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    const db = await adminDb();

    const eventId = await activeEventId();

    const { data: result, error } = await db.rpc("grant_secret_card_once", {
      _grant_key: data.grantKey,
      _participant_id: data.participantId,
      _secret_card_id: data.cardId,
      _event_id: sqlNull(eventId),
    });
    if (error) throw new Error(error.message);
    const row = result as {
      duplicate: boolean;
      completedCollection: CompletedCollection | null;
      repeat?: boolean;
    } | null;
    // For the commissioner's toast. The recipient is somewhere else in the garden
    // and cannot be told from here — collection_trophies is published to realtime
    // so their own phone finds out.
    return {
      ok: true as const,
      duplicate: row?.duplicate ?? false,
      completedCollection: row?.completedCollection ?? null,
      /** This key had already been granted; nothing new was dealt. */
      repeat: !!row?.repeat,
    };
  });
