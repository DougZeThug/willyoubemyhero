// Who may see which secret card. The one place a face is withheld: the Trading
// Post and the marketplace both render other people's secrets, and `secret_cards`
// is server-only because anything that hands out faces by id lets one GET per
// member walk the catalogue. Every ids-in, faces-out path goes through here.
import { adminDb } from "./admin-db.server";
import { VARIANT_WIDTHS } from "./media";
import { optionalMember, type Actor } from "./require-auth.server";
import { keepArtPass, secretArtUrl, viewableSecretIds } from "./secret-art.server";
import type { SecretCardRow, SecretPullRow } from "./secret-cards-rows";

/** What a card the viewer may not see is called, and what a retired one falls back to. */
export const SECRET_PLACEHOLDER_NAME = "Secret card";

/**
 * What a read that failed is worth. A shelf reads it as "not yours": a card stays face-down,
 * which is the safe way to be wrong, and somebody's own stall still opens. A trade can't: what
 * could not be read there is a card nobody has been shown, so it passes `strict`.
 */
type Strictness = { strict?: boolean };

/** Secret card ids the caller already holds a copy of. Their own rows only. */
export async function viewerSecretCardIds(
  me: string,
  { strict = false, cardIds }: Strictness & { cardIds?: string[] } = {},
): Promise<ReadonlySet<string>> {
  const sb = await adminDb();
  const query = sb.from("secret_card_pulls").select("secret_card_id").eq("participant_id", me);
  // A bounded receipt queries only its candidates. Duplicate copies must not
  // crowd a different owned card out of the first PostgREST page.
  if (cardIds) query.in("secret_card_id", cardIds).eq("is_duplicate", false);
  const { data, error } = await query.returns<Pick<SecretPullRow, "secret_card_id">[]>();
  if (strict && error) throw error;
  return new Set((data ?? []).map((r) => r.secret_card_id));
}

export type SecretFace = {
  name: string;
  /** Thumbnail link, null unless the card is shown and the viewer may download it. */
  artUrl: string | null;
  /** The set, null unless the card is shown: a pile of unknowns is a step towards counting them. */
  collection: string | null;
  /** Whether the card's row came back. Without it `name` is a stand-in and says nothing. */
  known: boolean;
};

/**
 * Faces for a set of secret cards, withholding what the viewer may not see.
 *
 * `shown` decides who gets art and set. A card that is not shown keeps its
 * name only when `nameUnshown` is on — an offer or a spares list is judged by
 * name ("Dragon, mythic" on a face-down tile), a marketplace shelf is not and
 * says nothing. Rows are fetched only for the cards whose name or art will be
 * used, and art is signed only for the ones shown.
 *
 * The ids come from rows the caller is already entitled to see, never from a
 * request: that is what keeps "no member-facing handler accepts a secret card
 * id" true.
 */
export async function secretFaces(
  cardIds: Iterable<string>,
  options: { shown: (cardId: string) => boolean; nameUnshown: boolean } & Strictness,
): Promise<Map<string, SecretFace>> {
  const ids = [...new Set(cardIds)];
  const out = new Map<string, SecretFace>();
  if (ids.length === 0) return out;

  const fetchIds = options.nameUnshown ? ids : ids.filter(options.shown);
  const sb = await adminDb();
  const { data: cards, error } = fetchIds.length
    ? await sb
        .from("secret_cards")
        .select("id, name, art_path, collection")
        .in("id", fetchIds)
        .returns<Pick<SecretCardRow, "id" | "name" | "art_path" | "collection">[]>()
    : { data: [] as Pick<SecretCardRow, "id" | "name" | "art_path" | "collection">[], error: null };
  if (options.strict && error) throw error;
  const byId = new Map((cards ?? []).map((c) => [c.id, c]));

  // Shown is not the same as still downloadable: a settled offer can name a card that has since
  // left the viewer's hands.
  const me = await optionalMember();
  const viewer: Actor | null = me ? { kind: "member", id: me } : null;
  let may: ReadonlySet<string> = new Set();
  if (viewer) {
    try {
      may = await viewableSecretIds(viewer, ids.filter(options.shown));
    } catch (cause) {
      if (options.strict) throw cause;
    }
    if (may.size > 0) keepArtPass(viewer);
  }

  await Promise.all(
    ids.map(async (id) => {
      const card = byId.get(id);
      const shown = options.shown(id);
      out.set(id, {
        // A retired card still trades and sells; it just has no row left to name it.
        name: shown || options.nameUnshown ? (card?.name ?? SECRET_PLACEHOLDER_NAME) : SECRET_PLACEHOLDER_NAME, // prettier-ignore
        // thumb rather than large: these are tiles in a picker or on a shelf, not the reveal.
        artUrl:
          shown && viewer && may.has(id)
            ? secretArtUrl(viewer, id, card?.art_path ?? null, VARIANT_WIDTHS.thumb)
            : null,
        collection: shown ? (card?.collection ?? null) : null,
        known: card !== undefined,
      });
    }),
  );
  return out;
}
