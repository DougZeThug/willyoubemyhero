// A returning collector's Vault, in the shape of a real one: 119 different prints, 18 of them
// players, four spare copies among the 101 secrets, and six sets that are complete. Every name in
// it is made up.
//
// The lists that read a Vault were drawn for nine cards and tested with nine. Pass a bigger number
// for the same Vault some months on.
import type { CollectionTrophy } from "@/lib/collection-trophies";
import type { OwnedSecret } from "@/lib/secret-cards";
import type { SecretTier } from "@/lib/secret-rarity";
import type { RosterSpare, SecretSpare, TradeSpares } from "@/lib/trades";

const FIRST = ["Bean", "Dana", "Kit", "Moss", "Opal", "Pip", "Quill", "Remy", "Sable", "Tansy", "Umber", "Vale", "Wren"]; // prettier-ignore
const LAST = ["Ashby", "Brook", "Cobble", "Dell", "Ember", "Fable", "Gorse", "Hollis", "Iver"];
export const BIG_SETS = [
  { id: "sunday-club", slug: "sunday-club", label: "Sunday Club", size: null, accent: null },
  { id: "loose-change", slug: "loose-change", label: "Loose Change", size: null, accent: null },
  { id: "founders", slug: "founders", label: "Founders Cookout Commemorative Collection", size: null, accent: null }, // prettier-ignore
  { id: "back-row", slug: "back-row", label: "Back Row", size: null, accent: null },
  { id: "lake-house", slug: "lake-house", label: "Lake House", size: null, accent: null },
  { id: "sofa-dogs", slug: "sofa-dogs", label: "Sofa Dogs", size: null, accent: null },
];
/** Which of them are held twice, by their place in the list, with the two levels. */
export const PAIRS: Record<number, [SecretTier, SecretTier]> = {
  38: ["rare", "mythic"],
  66: ["common", "rare"],
  69: ["epic", "epic"],
  97: ["common", "legendary"],
};
const TIERS: SecretTier[] = ["common", "rare", "common", "epic", "common"];
const PLAYERS = 18;

const uuid = (kind: number, n: number) =>
  `00000000-0000-4000-8${String(kind).padStart(3, "0")}-${String(n).padStart(12, "0")}`;

export type BigCollection = {
  secrets: OwnedSecret[];
  spares: TradeSpares;
  /** How many different prints that is, players and secrets together. */
  prints: number;
  /** Every one of the sets, finished. */
  trophies: CollectionTrophy[];
};

export function bigCollection(prints = 119, participantId = uuid(9, 1)): BigCollection {
  const secrets: OwnedSecret[] = [];
  const copies: SecretSpare[] = [];
  for (let i = 0; i < prints - PLAYERS; i++) {
    const id = uuid(1, i);
    const name = `${FIRST[i % FIRST.length]} ${LAST[i % LAST.length]}`;
    const set = BIG_SETS[i % BIG_SETS.length]!.id;
    const levels: SecretTier[] = PAIRS[i] ?? [TIERS[i % TIERS.length]!];
    const best = levels.at(-1)!;
    secrets.push({
      id,
      name,
      flavour: null,
      artUrl: null,
      foil: "rosette",
      borderFx: "spin",
      backUrl: null,
      collection: set,
      tier: best,
      firstPulledOn: `2026-09-${String((i % 28) + 1).padStart(2, "0")}`,
      count: levels.length,
      levels,
      ownerCount: 1 + (i % 5),
      people: [FIRST[(i + 3) % FIRST.length]!],
      aliases: i % 9 === 0 ? ["Salt & Pepper"] : [],
    });
    levels.forEach((tier, n) =>
      copies.push({
        pullId: uuid(2 + n, i),
        cardId: id,
        name,
        artUrl: null,
        tier,
        lastCopy: levels.length === 1,
        collection: set,
        viewerOwns: true,
      }),
    );
  }
  const ownedRoster: RosterSpare[] = Array.from({ length: PLAYERS }, (_, i) => ({
    copyId: uuid(5, i),
    eventParticipantId: uuid(6, i),
    edition: i % 4 === 0 ? "gold" : "standard",
    viewerOwns: true,
    assertedBy: "server",
  }));
  return {
    secrets,
    prints: secrets.length + PLAYERS,
    trophies: BIG_SETS.map(({ id, label }, i) => ({
      participantId,
      collection: id,
      label,
      size: secrets.filter((card) => card.collection === id).length,
      completedOn: `2026-10-0${i + 1}`,
      via: "pull",
    })),
    spares: {
      participantId,
      roster: [],
      secrets: copies,
      ownedRoster,
      blocked: ownedRoster.map((r) => ({
        item: { kind: "roster", copyId: r.copyId, eventParticipantId: r.eventParticipantId, edition: r.edition }, // prettier-ignore
        reason: "only-copy",
      })),
    },
  };
}
