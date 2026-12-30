// Whose introduction a pack still owes to somebody who has the card already.
//
// A film plays the first time a card is pulled, and most of the league had most of the cards before
// any of them had a film. So for them "first" is counted from the day the film came out.
//
// Worked out from the packs and pulls that are on record rather than written down as seen: the
// answer is the same on every phone somebody has, and there is no table for production to be missing.
import { launchDb } from "./card-launch.server";
import { actorColumn, type Actor } from "./require-auth.server";
import type { OpenPackResult, SecretCardRow } from "./secret-cards-rows";

/** No card had a film before this, so a pull from before it showed nobody one. */
const FIRST_FILMS_AT = "2027-01-01T05:01:00Z";

/**
 * The ids in this pack of cards that were held before it, and that this person has not pulled since
 * their film came out. Whether there is a film is for whoever plays it: a secret's never comes with
 * a pack.
 *
 * It never fails the pack. Where a list cannot be read the film is owed, which at worst shows it to
 * somebody a second time.
 */
export async function filmsOwed(
  actor: Actor,
  pack: NonNullable<OpenPackResult>,
  secrets: ReadonlyMap<string, SecretCardRow>,
): Promise<Set<string>> {
  // A first copy has its film anyway. Null is a guest's player card: only their phone knows.
  const held = pack.cards.filter((s) => (s.kind === "secret" ? s.duplicate : s.heldBefore !== 0));
  if (held.length === 0 || Date.now() < Date.parse(FIRST_FILMS_AT)) return new Set();

  const db = await launchDb();
  const heldSecrets = held.flatMap((s) => (s.kind === "secret" ? [s] : []));
  const [films, players, packs, pulls] = await Promise.all([
    // The films that came with a launch, and when. One added since then replaces such a film and
    // takes it off this list, so the card falls back on the date above.
    db
      .from("launch_films")
      .select("art_path, goes_live_at")
      .lte("goes_live_at", new Date().toISOString())
      .returns<{ art_path: string; goes_live_at: string }[]>(),
    db
      .from("event_participants")
      .select("id, card_path")
      .in(
        "id",
        held.flatMap((s) => (s.kind === "roster" ? [s.id] : [])),
      )
      .returns<{ id: string; card_path: string | null }[]>(),
    // What was dealt and not what is held: a copy that was sold or traded was still pulled.
    db
      .from("pack_opens")
      .select("created_at, cards")
      .eq(actorColumn(actor), actor.id)
      .lt("opened_on", pack.day)
      .gte("created_at", FIRST_FILMS_AT)
      .returns<{ created_at: string; cards: { id: string }[] | null }[]>(),
    // The secrets that came another way: a streak's reward, a pull from the shop.
    db
      .from("secret_card_pulls")
      .select("id, secret_card_id, created_at, acquired_at")
      .eq(actorColumn(actor), actor.id)
      .in(
        "secret_card_id",
        heldSecrets.map((s) => s.id),
      )
      .gte("created_at", FIRST_FILMS_AT)
      .returns<{ id: string; secret_card_id: string; created_at: string; acquired_at: string }[]>(),
  ]);

  const outSince = new Map(films.data?.map((f) => [f.art_path, Date.parse(f.goes_live_at)]));
  const playerArt = new Map(players.data?.map((p) => [p.id, p.card_path]));
  /** When this person pulled each card, this pack left out. */
  const pulled = [
    ...(packs.data ?? []).flatMap((p) => (p.cards ?? []).map((c) => ({ id: c.id, at: p.created_at }))), // prettier-ignore
    ...heldSecrets.flatMap(({ id, pullId }) => {
      const mine = (pulls.data ?? []).filter((p) => p.secret_card_id === id);
      const now = mine.find((p) => p.id === pullId)?.created_at;
      // Handing a copy over restarts `acquired_at`: one where it differs is somebody else's pull.
      return mine
        .filter((p) => p.id !== pullId && p.acquired_at === p.created_at)
        .filter((p) => !now || Date.parse(p.created_at) < Date.parse(now))
        .map((p) => ({ id, at: p.created_at }));
    }),
  ];

  const owed = held.filter(({ kind, id }) => {
    // Without its date a film that came later would pass for one from the first day, and be missed.
    if (films.error || (kind === "roster" && players.error)) return true;
    const art = kind === "secret" ? secrets.get(id)?.art_path : playerArt.get(id);
    const since = Math.max(Date.parse(FIRST_FILMS_AT), outSince.get(art ?? "") ?? 0);
    return !pulled.some((p) => p.id === id && Date.parse(p.at) >= since);
  });
  return new Set(owed.map((s) => s.id));
}
