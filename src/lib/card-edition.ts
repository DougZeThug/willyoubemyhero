// The finish on a copy of a card, rolled when you pull it.
//
// The second axis, and the deliberate opposite of card-rarity.ts: a TIER is
// earned on the course and is the same on every phone in the garden, while an
// EDITION is luck and belongs to one person's copy. Two people can hold the same
// champion and one of them holds a better print of it.
//
// That distinction is the whole justification for putting randomness in an app
// whose rarity module opens "Nothing here is random", so the code keeps it
// structural rather than trusting anyone to remember it:
//
//   - the edition is stored in `card_pulls`, a row about a person's copy, and
//     never in `event_participants`, a row about a player;
//   - the tier keeps the outer bezel, the foil texture, the ribbon, the reason
//     line and the chime. The edition gets an inner frame and its own chip, and
//     the two labels are never merged;
//   - the vault sorts on tier first and only tie-breaks on edition, so a
//     platinum DNF can never outrank a base champion.
//
// A secret card never carries an edition, the reciprocal of the rule in
// secret-cards.ts that no earned tier carries the prism edge.

/**
 * The low rung is `standard`, NOT `base`.
 *
 * `base` is already a RarityTier, and the two axes meet constantly in stringly
 * typed places the compiler cannot police — `CollectedCard.tier` is a `string`,
 * `mergeCollection` writes the literal `"base"`, and `playReveal` takes a
 * `string` and would answer an edition with the base chime instead of throwing.
 * Same reasoning that keeps FoilPattern and BorderFx separate vocabularies.
 */
export type Edition = "standard" | "bronze" | "silver" | "gold" | "platinum";

/**
 * Rarest first. This ordering is the algorithm twice over: `rollEdition` walks it
 * to turn a draw into a finish, and the index into it IS the rank. It exists in
 * one other place — the array inside `card_edition_rank()` in the migration —
 * because SQL has to apply the same "best wins" rule on conflict, and a test
 * pins the two against each other.
 */
export const EDITION_ORDER = ["platinum", "gold", "silver", "bronze", "standard"] as const;

/**
 * Pull rates, in ten-thousandths.
 *
 * Basis points rather than percent because gold is 3.5%, which is not an integer
 * percent — and a float table cannot be asserted to sum exactly, which is the one
 * property that makes the cumulative walk below provably total.
 */
const WEIGHT_BP: Record<Edition, number> = {
  platinum: 50, // 0.5%
  gold: 350, // 3.5%
  silver: 800, // 8%
  bronze: 1800, // 18%
  standard: 7000, // 70%
};

const BP_TOTAL = 10_000;

export type EditionStyle = {
  edition: Edition;
  /**
   * Just the metal. It used to carry "Parallel" so it could sit beside a tier
   * label without a gold-finish podium card reading "Gold · Gold" — the two are
   * no longer side by side. A finish now *takes* the headline (see `cardBadge`)
   * and the tier drops to the line underneath, so the collision cannot happen.
   */
  label: string;
  /** Metal gradient endpoints, fed straight into CSS custom properties. */
  metalA: string;
  metalB: string;
  /**
   * The near-white middle stop. No tier gradient has one, and that is what makes
   * a gold frame read as polished metal rather than as a warmer podium — the two
   * hues are genuinely close (0.84/0.14/82 against podium's 0.85/0.14/95).
   */
  specular: string;
  /** Opaque colour for chips, glow and confetti. Never `metalB`, which goes dark. */
  accent: string;
  /**
   * How much the finish lifts the room and the card's outer bloom, 0..1.
   *
   * Its own scale rather than a function of rank, for the same reason
   * reveal-ambience.ts keeps GLOW separate from `rank`: the gap between bronze
   * and silver should be barely felt and the gap between gold and platinum
   * should stop the garden.
   */
  lift: number;
  /**
   * Whether a tile in this finish blooms in its metal.
   *
   * `lift` is a scale and every metal has some of it, which meant a bronze tile
   * glowed too and the grid had no top. This is the top of the ladder only —
   * the same rule Rarity.glow states for tiers. Hero-sized cards are exempt;
   * see the gate in holo-card.tsx.
   */
  glow: boolean;
};

const EDITIONS: Record<Edition, Omit<EditionStyle, "edition">> = {
  // Renders no frame at all, so the three metal stops here are never read. They
  // are present because a partial style object would push a null check into every
  // render site to save nothing.
  standard: {
    label: "Standard",
    metalA: "oklch(0.82 0.14 210)",
    metalB: "oklch(0.75 0.13 195)",
    specular: "oklch(0.98 0.01 210)",
    // The house cyan, matching `base`'s accent: a standard finish is the app's
    // default look, not a downgrade.
    accent: "oklch(0.82 0.14 210)",
    lift: 0,
    glow: false,
  },
  bronze: {
    metalA: "oklch(0.7 0.1 55)",
    metalB: "oklch(0.48 0.07 42)",
    specular: "oklch(0.88 0.07 62)",
    label: "Bronze",
    accent: "oklch(0.72 0.1 55)",
    // Darker and far less chromatic than penaltyBox's amber, which is the only
    // thing keeping the two apart at a glance.
    lift: 0.05,
    glow: false,
  },
  silver: {
    label: "Silver",
    metalA: "oklch(0.88 0.012 250)",
    metalB: "oklch(0.64 0.015 255)",
    specular: "oklch(0.98 0.004 250)",
    accent: "oklch(0.86 0.012 250)",
    lift: 0.12,
    glow: false,
  },
  gold: {
    label: "Gold",
    metalA: "oklch(0.84 0.14 82)",
    metalB: "oklch(0.62 0.11 68)",
    specular: "oklch(0.99 0.05 92)",
    accent: "oklch(0.84 0.14 82)",
    lift: 0.26,
    glow: true,
  },
  platinum: {
    label: "Platinum",
    metalA: "oklch(0.94 0.02 205)",
    // A cool violet foot rather than another neutral. Rendered side by side,
    // the first attempt at platinum read as a slightly brighter silver — which
    // is a bad trade for the rarest thing in the app, and worse in the vault
    // grid, where the sheen is gated off and the frame is most of what is left
    // to tell them apart. Chroma, not lightness, is what separates them.
    metalB: "oklch(0.72 0.11 278)",
    specular: "oklch(0.99 0.01 210)",
    accent: "oklch(0.93 0.03 210)",
    // Large enough that a platinum on the dimmest tier still clears the second
    // core threshold in reveal-ambience. A 0.5% pull has to land in the room.
    lift: 0.5,
    glow: true,
  },
};

/**
 * A map rather than `card-edition-${id}` so every class name exists verbatim in
 * source — grep finds them, and an Edition that gains no CSS shows up here as a
 * hole instead of silently rendering an unstyled class. Same contract as
 * BORDER_FX_CLASS.
 */
export const EDITION_CLASS: Record<Edition, string | undefined> = {
  standard: undefined,
  bronze: "card-edition-bronze",
  silver: "card-edition-silver",
  gold: "card-edition-gold",
  platinum: "card-edition-platinum",
};

/**
 * The animated rung. Split out rather than folded into EDITION_CLASS because the
 * card only wears it at hero size — a vault grid of thirty permanently animating
 * compositor layers is the cost holo-card.tsx gates .holo-idle to avoid.
 */
export const EDITION_ANIM_CLASS: Record<Edition, string | undefined> = {
  standard: undefined,
  bronze: undefined,
  silver: undefined,
  gold: undefined,
  platinum: "is-sheening",
};

/**
 * hasOwn, not a truthiness check: an edition arrives from IndexedDB and from
 * Postgres, neither of which constrains the string, so a stored `"__proto__"`
 * would otherwise resolve to an inherited property and dodge the fallback.
 * Same guard secretFoil uses, for the same reason.
 */
export function isEdition(value: unknown): value is Edition {
  return typeof value === "string" && Object.hasOwn(EDITIONS, value);
}

export function editionStyle(edition: Edition): EditionStyle {
  return { edition, ...EDITIONS[edition] };
}

/**
 * Narrow a stored string to the ladder, falling back to standard.
 *
 * Every finish that reaches a render site has come out of IndexedDB or Postgres
 * as a bare `string`, and neither constrains it. Named rather than left to each
 * caller so the fallback is one decision rather than a dozen, and so nobody
 * reaches for `as Edition`.
 */
export function toEdition(value: string | null | undefined): Edition {
  return isEdition(value) ? value : "standard";
}

/**
 * Best-to-worst, 0 is platinum. Mirrors Rarity.rank, and derived from
 * EDITION_ORDER rather than stored beside the palette so the ladder cannot be
 * ordered one way for sorting and another way for the roll.
 *
 * An unrecognised value sorts last, which is what lets `bestEdition` upgrade a
 * corrupt stored string rather than preserving it forever.
 */
export function editionRank(edition: string | null | undefined): number {
  const i = isEdition(edition) ? EDITION_ORDER.indexOf(edition) : -1;
  return i === -1 ? EDITION_ORDER.length : i;
}

/*
 * There is no client-side roll here any more.
 *
 * `editionSeed` and `rollEdition` used to live at this spot and decide a finish
 * on the phone from the pack seed. Postgres decides it now — see
 * `roll_card_edition` in 20260826120000_server_rolled_editions.sql — because a
 * finish stopped being a private stat once dust started paying out by edition.
 * They are gone rather than merely unused: a roller sitting here is the thing a
 * later change re-wires by accident, and the whole point of R4a is that this
 * module renders finishes and never chooses one.
 *
 * WEIGHT_BP below stays. It is what `editionOddsLabel` prints on the card back and
 * `editionBaseChance` in a card's Print details, and it is the TypeScript side of the mirror a db test pins the SQL ladder
 * against.
 */

/**
 * Best wins.
 *
 * A worse finish of a card you already hold is a duplicate, not a downgrade, so
 * the value only ever moves up the ladder. The same rule runs in Postgres in
 * `resync_card_pull`, which derives `card_pulls.edition` as the best across the
 * copies you hold — so the local collection and the server row agree about which
 * copy you own.
 */
export function bestEdition(a: string | null | undefined, b: string | null | undefined): Edition {
  const winner = editionRank(a) <= editionRank(b) ? a : b;
  return isEdition(winner) ? winner : "standard";
}

/**
 * Null for a standard finish — 70% of pulls have no badge, and a chip reading
 * "Standard" on seven cards in ten is noise that makes the other three quieter.
 * Same shape as heldByLabel.
 */
export function editionLabel(edition: string | null | undefined): string | null {
  if (!isEdition(edition) || edition === "standard") return null;
  return EDITIONS[edition].label;
}

/**
 * "0.5% pull", for the card back.
 *
 * Derived from the odds table rather than written out, so the copy on the back of
 * a card cannot drift from the rate that actually produced it.
 */
export function editionOddsLabel(edition: string | null | undefined): string | null {
  if (!isEdition(edition) || edition === "standard") return null;
  return `${WEIGHT_BP[edition] / 100}% pull`;
}

/** "0.5%", for the one line that says what it is a chance of: see print-details.tsx. */
export function editionBaseChance(edition: Edition): string {
  return `${WEIGHT_BP[edition] / 100}%`;
}

/**
 * What the badge on a card says, and in which colour.
 *
 * One helper rather than the same conditional in seven render sites, because
 * the rule is a judgement call and the sites would drift: a special finish is
 * the rarest fact about *your copy*, so it takes the headline in its own metal
 * and it is the ONLY word printed — the tier is true of every copy of that card
 * and repeating it under the metal just made a two-line caption say one thing
 * twice. A standard finish is 70% of pulls and shows nothing extra, so the tier
 * keeps the headline exactly as it always did.
 */
export function cardBadge(
  tier: { label: string; reason: string; accent: string },
  edition: string | null | undefined,
): { headline: string; color: string; sub: string; isEdition: boolean } {
  const finish = editionLabel(edition);
  if (!finish) {
    return { headline: tier.label, color: tier.accent, sub: tier.reason, isEdition: false };
  }
  return {
    headline: finish,
    color: editionStyle(toEdition(edition)).accent,
    // Empty on purpose, so every render site drops the demoted tier at once.
    // The card back substitutes the pull odds here, which is the one fact about
    // a finish that is worth a second line.
    sub: "",
    isEdition: true,
  };
}

/**
 * Whether the finish alone earns the confetti cannon, whatever the tier did.
 *
 * The point of the ladder: a base card can stop the garden if the roll was good
 * enough. Gold and up, so roughly one pack in ten fires on the edition.
 */
export function editionCelebrates(edition: string | null | undefined): boolean {
  return editionRank(edition) <= editionRank("gold");
}

/**
 * Whether the finish alone earns the reveal's second beat.
 *
 * One rung below `editionCelebrates`, deliberately. Confetti is a party and one
 * pack in ten is right for it; a quarter-second of held light costs nothing and
 * is worth spending on a finish that would otherwise only ever be a word in a
 * caption. Named beside its neighbour rather than written out at the stand for
 * the same reason that one is: two copies of "which finishes are a big deal"
 * drift, and the one that drifts is always the quieter one.
 */
export function editionEarnsTheBeat(edition: string | null | undefined): boolean {
  return editionRank(edition) <= editionRank("silver");
}

/** Exported for the test that pins the table against the advertised rates. */
export const EDITION_WEIGHTS_BP: Readonly<Record<Edition, number>> = WEIGHT_BP;
export const EDITION_BP_TOTAL = BP_TOTAL;
