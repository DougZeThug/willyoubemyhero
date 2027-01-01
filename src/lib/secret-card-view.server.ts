// What a member is sent about one secret card. Server-only: the .functions.ts files that use it
// ship to the browser, and the art links read the request.
import { VARIANT_WIDTHS, type CardLayers } from "./media";
import type { Actor } from "./require-auth.server";
import { secretArtUrl, secretLayers } from "./secret-art.server";
import type { SecretCardRow } from "./secret-cards-rows";
import type { SecretCardView } from "./secret-cards";
import { toSecretTier } from "./secret-rarity";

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
 * One builder for the vault, pack.functions.ts and streaks.functions.ts: all three
 * hand the reveal the same view, and duplicating it would drift on VARIANT_WIDTHS
 * the first time one of them changed.
 *
 * The INVARIANT at the top of secret-cards.functions.ts holds here too: callers
 * pass a row they looked up from an id an RPC returned, never one that arrived in
 * a request.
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
