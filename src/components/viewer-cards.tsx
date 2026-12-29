/* eslint-disable react-refresh/only-export-components -- builders, not components: what they hand back holds the card's back, which is why this is a .tsx */
import { CardBackPanel } from "@/components/card-back-panel";
import { stillHere, type ViewerCard } from "@/components/card-viewer";
import { LOCKED_EDITION } from "@/components/locked-card";
import { SecretBackPanel } from "@/components/secret-back-panel";
import { toEdition } from "@/lib/card-edition";
import { rarityStyle, type Rarity } from "@/lib/card-rarity";
import type { StatsBundle } from "@/lib/card-stats";
import type { CardUrls, ImageUrlSet } from "@/lib/media";
import { secretFoil, secretFront, type OwnedSecret } from "@/lib/secret-cards";
import type { StandSlot } from "@/lib/stand-view";
import { rosterFavouriteId, secretFavouriteId } from "@/lib/vault-favourites";

type HeldCopy = { count: number; edition?: string | null };

/**
 * A roster card as the viewer and the quiet stage draw it.
 *
 * `held` is the caller's own row for it, or null for a card nobody here has packed. That one
 * wears the event's back and no finish at all, so whoever draws it has nothing to give away.
 */
export function rosterViewerCard({
  ep,
  bundle,
  art,
  eventBack,
  rarity,
  held,
}: {
  ep: { id: string; participant: { name: string } } & React.ComponentProps<
    typeof CardBackPanel
  >["ep"];
  bundle: StatsBundle | null | undefined;
  art: CardUrls | undefined;
  eventBack: ImageUrlSet | null;
  rarity: Rarity;
  held: HeldCopy | null;
}): ViewerCard {
  const edition = toEdition(held?.edition);
  return {
    kind: "roster",
    id: ep.id,
    name: ep.participant.name,
    rarity,
    edition: held ? edition : LOCKED_EDITION,
    frontUrl: art?.front ?? null,
    backUrl: held ? (art?.back ?? null) : eventBack,
    back: <CardBackPanel ep={ep} bundle={bundle} rarity={rarity} edition={edition} />,
    locked: !held,
    copies: held?.count ?? 0,
    wearing: (finish, looks) => ({
      ...rosterViewerCard({
        ep,
        bundle,
        art,
        eventBack,
        rarity,
        held: { count: looks.length, edition: finish },
      }),
      looks,
    }),
  };
}

/**
 * A secret, the same way. It wears the deck's back like every other card, so the per-card
 * `back_path` is deliberately not read here.
 */
export function secretViewerCard(
  card: OwnedSecret,
  {
    eventBack,
    completed,
    pulledOn = null,
  }: {
    eventBack: ImageUrlSet | null;
    completed: boolean;
    /** Only where the pack it came out of is at hand to say so. */
    pulledOn?: string | null;
  },
): ViewerCard {
  const rarity = secretFoil(card.foil, card.borderFx, card.tier);
  return {
    kind: "secret",
    id: card.id,
    name: card.name,
    rarity,
    tier: card.tier,
    collection: card.collection,
    flavour: card.flavour,
    firstPulledOn: card.firstPulledOn,
    pulledOn,
    ownerCount: card.ownerCount,
    people: card.people,
    cardText: card.cardText,
    frontUrl: secretFront(card),
    backUrl: eventBack,
    back: (
      <SecretBackPanel
        card={card}
        rarity={rarity}
        pulledOn={pulledOn}
        completed={completed}
        size="large"
      />
    ),
    copies: card.count,
    looks: card.levels?.length === card.count ? card.levels : undefined,
    completed,
  };
}

/** Everything a display needs to know to draw the cards standing on it. */
export type CardShelf = {
  /** Face up here, and no others. */
  roster: readonly Parameters<typeof rosterViewerCard>[0]["ep"][];
  secrets: readonly OwnedSecret[];
  bundle: StatsBundle | null | undefined;
  art: Record<string, CardUrls | undefined> | undefined;
  eventBack: ImageUrlSet | null;
  rarities: ReadonlyMap<string, Rarity>;
  collected: Partial<Record<string, HeldCopy>>;
  /** The sets this person has finished, which is what a secret's back says. */
  completed: ReadonlySet<string>;
};

/**
 * The cards behind a list of favourite ids, in that order.
 *
 * One nobody here holds is left out rather than drawn face down: a display is a thing you
 * turn round to show somebody, and a card back is not a thing anybody turns round.
 */
export function displayCards(ids: readonly string[], shelf: CardShelf): ViewerCard[] {
  const roster = new Map(shelf.roster.map((ep) => [rosterFavouriteId(ep.id), ep]));
  const secrets = new Map(shelf.secrets.map((card) => [secretFavouriteId(card.id), card]));
  return ids.flatMap((id) => {
    const secret = secrets.get(id);
    if (secret) {
      const completed = !!secret.collection && shelf.completed.has(secret.collection);
      return secretViewerCard(secret, { eventBack: shelf.eventBack, completed });
    }
    const ep = roster.get(id);
    const held = ep && shelf.collected[ep.id];
    if (!ep || !held) return [];
    return rosterViewerCard({
      ep,
      bundle: shelf.bundle,
      art: shelf.art?.[ep.id],
      eventBack: shelf.eventBack,
      rarity: shelf.rarities.get(ep.id) ?? rarityStyle("base"),
      held,
    });
  });
}

/**
 * What a slot's sleeve is filed under, or null for one that cannot be held up: a roster card
 * whose player has left the roster since has no name to show and no page to go to.
 */
export function pulledIdOf({ slot, ep, place }: StandSlot): string | null {
  return slot.kind === "secret" || ep?.participant?.name ? place : null;
}

/**
 * Copies of it held today. The deal's own count is that for a guest, whose cards are on this
 * phone, and for nobody else: nought is a number that is not known, and is not said anywhere.
 */
const copiesNow = ({ held, copies }: StandSlot) => (held === undefined ? (copies ?? 1) : held) ?? 0;

/**
 * What a secret says and who is on it, off the collector's own copy of the print.
 *
 * A pack is signed without either: it is dealt face down, and both give a card away. They come
 * from the list of what somebody owns, so only for a print that is on it, and only while the very
 * copy that was dealt is theirs by the rule everything else in the details goes by. The words and
 * nothing more: that list knows the best copy of a print, and this one may be the plainest.
 */
function readableLines(cardId: string, now: ViewerCard["now"], mine: readonly OwnedSecret[]) {
  const print = stillHere({ now }) ? mine.find((one) => one.id === cardId) : undefined;
  return { people: print?.people, cardText: print?.cardText };
}

/**
 * A pack's cards as they came out of it, to be held up one at a time.
 *
 * The copy that was pulled and not the best one in the vault: a standard print of a card
 * somebody has in gold is still what this pack held, and still is when that copy has left since.
 * Where it is now goes with it (`now`), for whoever offers something to do with it. `turned` is
 * the caller's promise that every one of them is face up.
 */
export function pulledCards(
  turned: readonly StandSlot[],
  {
    bundle,
    art,
    eventBack,
    day,
    mine,
  }: Pick<CardShelf, "bundle" | "art" | "eventBack"> & {
    /** The league day the pack was dealt on. */
    day: string;
    /** The secrets they hold, or nothing until the server has said. */
    mine: readonly OwnedSecret[];
  },
): ViewerCard[] {
  return turned.flatMap((stand) => {
    const { slot, ep, rarity, edition, place, now } = stand;
    const count = copiesNow(stand);
    if (slot.kind === "secret") {
      const print = secretViewerCard(
        { ...slot.card, firstPulledOn: day, count, ownerCount: null },
        { eventBack, completed: !!slot.completedCollection, pulledOn: day },
      );
      return { ...print, ...readableLines(slot.id, now, mine), place, now };
    }
    const name = ep?.participant?.name;
    if (!name) return [];
    const print = rosterViewerCard({
      ep: { ...ep, participant: { ...ep.participant, name } },
      bundle,
      art: art?.[slot.id],
      eventBack,
      rarity,
      held: { count, edition },
    });
    return { ...print, pulledOn: day, place, now };
  });
}

/** The vault's name for a card in the viewer: what its sleeve and its star are filed under. */
export function favouriteIdOf(card: ViewerCard): string {
  return card.kind === "secret" ? secretFavouriteId(card.id) : rosterFavouriteId(card.id);
}

/** Which card of a line-up it is: its place in the pack, or else the print, which is there once. */
export const standIdOf = (card: ViewerCard): string => card.place ?? favouriteIdOf(card);
