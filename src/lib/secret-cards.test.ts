import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { rarityStyle, type BorderFx, type FoilPattern, type RarityTier } from "./card-rarity";
import {
  groupBySecretCollection,
  SECRET_BORDER_FX_OPTIONS,
  SECRET_COLLECTION_ID_PATTERN,
  SECRET_COLLECTIONS,
  SECRET_FOIL_OPTIONS,
  SECRET_RARITY,
  secretFoil,
  SECRET_REASON,
  secretCollectionLabel,
  UNSORTED_COLLECTION_LABEL,
} from "./secret-cards";

const RARITY_TIERS: RarityTier[] = [
  "champion",
  "podium",
  "stationKing",
  "penaltyBox",
  "dnf",
  "base",
];

// Every admin-pickable foil, resolved through the same function the app uses.
const FOILS = SECRET_FOIL_OPTIONS.map((o) => ({ id: o.id, rarity: secretFoil(o.id) }));

describe("what a set is called", () => {
  it.each([
    ["pets", "Pets"],
    // Nobody has a name for these any more, or not yet. Their own words, then, and never the id.
    ["cornhole-team-combo-cards", "Cornhole Team Combo Cards"],
    ["legacyPets", "Legacy Pets"],
    ["backyard_2026", "Backyard 2026"],
    [null, UNSORTED_COLLECTION_LABEL],
  ])("%s is %s", (id, label) => {
    expect(secretCollectionLabel(id)).toBe(label);
  });
});

describe("every secret foil", () => {
  it.each(FOILS)("$id keeps its accent opaque, like every real tier does", ({ rarity }) => {
    // The same invariant card-rarity.test.ts pins for the six tiers: `accent`
    // paints text and glows, and a translucent white there is invisible.
    expect(rarity.accent).not.toMatch(/\/\s*\d+%/);
  });

  it.each(FOILS)("$id stays inside the 0..1 range the holo engine scales by", ({ rarity }) => {
    expect(rarity.strength).toBeGreaterThan(0);
    expect(rarity.strength).toBeLessThanOrEqual(1);
    expect(rarity.sparkle).toBeGreaterThanOrEqual(0);
    expect(rarity.sparkle).toBeLessThanOrEqual(1);
  });

  it.each(FOILS)("$id uses oklch everywhere, like the rest of the palette", ({ rarity }) => {
    for (const colour of [rarity.holoA, rarity.holoB, rarity.border, rarity.accent]) {
      expect(colour).toMatch(/^oklch\(/);
    }
  });

  it.each(FOILS)("$id sits outside the tier ladder", ({ rarity }) => {
    const ranks = RARITY_TIERS.map((t) => rarityStyle(t).rank);
    expect(ranks).not.toContain(rarity.rank);
  });

  it.each(FOILS)("$id wears a prism edge — the tell no earned tier may carry", ({ rarity }) => {
    // Since foils became admin-picked, the green is only the default look; the
    // prism edge is the invariant that marks a secret across every foil.
    expect(rarity.prismEdge).toBe(true);
  });

  it.each(FOILS)("$id still says Secret, never the look's own name", ({ rarity }) => {
    // SecretBackPanel prints rarity.label. "Aurora" on the card back would leak
    // authoring vocabulary onto a player's screen.
    expect(rarity.label).toBe("Secret");
  });

  it.each(FOILS)("$id wears a pattern the holo engine has a rule for", ({ rarity }) => {
    const patterns: FoilPattern[] = [
      "refractor",
      "prismatic",
      "scanline",
      "hazard",
      "matte",
      "rosette",
    ];
    expect(patterns).toContain(rarity.pattern);
  });
});

describe("SECRET_RARITY", () => {
  it("wears a pattern no earned tier can have", () => {
    // Only the *default* foil holds this — the variants deliberately reuse tier
    // textures, because the prism edge (above) took over as the universal tell.
    const tierPatterns = RARITY_TIERS.map((t) => rarityStyle(t).pattern);
    expect(tierPatterns).not.toContain(SECRET_RARITY.pattern);
  });

  it("is the only kind of thing in the app with a prism edge", () => {
    for (const tier of RARITY_TIERS) {
      expect(rarityStyle(tier).prismEdge).toBeUndefined();
    }
  });

  it("does not print a tier reason on the back", () => {
    // SECRET_RARITY's "base" tier only satisfies the type; looking up its reason would say "Combine
    // athlete".
    expect(SECRET_REASON).toBe("Not on the roster");
  });
});

describe("secretFoil", () => {
  it("falls back for a value nobody has written a treatment for", () => {
    // secret_cards.foil has no CHECK behind it, so this is the same
    // unknown-string-falls-back contract rarityMap has for card_rarity.
    expect(secretFoil("nonsense")).toBe(SECRET_RARITY);
    expect(secretFoil(null)).toBe(SECRET_RARITY);
    expect(secretFoil(undefined)).toBe(SECRET_RARITY);
  });

  it.each(["__proto__", "constructor", "toString", "hasOwnProperty"])(
    "falls back for %s rather than resolving an inherited property",
    (id) => {
      // Without an own-key check, stored names like these would return Object.prototype as the
      // Rarity.
      expect(secretFoil(id)).toBe(SECRET_RARITY);
      expect(secretFoil(id, "pulse").holoA).toBe(SECRET_RARITY.holoA);
    },
  );

  it("resolves the treatment the migration defaults to", () => {
    expect(secretFoil("rosette")).toBe(SECRET_RARITY);
  });

  it.each(SECRET_FOIL_OPTIONS.filter((o) => o.id !== "rosette"))(
    "has a treatment registered for $id, not just a label",
    ({ id }) => {
      // An option missing from the registry falls back silently; this names it, unlike the
      // distinctness check.
      expect(secretFoil(id)).not.toBe(SECRET_RARITY);
    },
  );

  it("resolves every foil an admin can pick to its own look", () => {
    const seen = new Set(FOILS.map(({ rarity }) => `${rarity.holoA}|${rarity.holoB}`));
    // Distinct gradients, or two options in the picker are secretly the same.
    expect(seen.size).toBe(SECRET_FOIL_OPTIONS.length);
  });

  it("carries the chosen border animation on the resolved rarity", () => {
    expect(secretFoil("rosette", "pulse").borderFx).toBe("pulse");
    expect(secretFoil("aurora", "shimmer").borderFx).toBe("shimmer");
    expect(secretFoil("aurora", "steady").borderFx).toBe("steady");
  });

  it("treats spin, the column default, as the base object unchanged", () => {
    // holo-card reads `borderFx ?? "spin"`, so an explicit spin needs no variant.
    expect(secretFoil("rosette", "spin")).toBe(SECRET_RARITY);
    expect(secretFoil("rosette", "spin").borderFx).toBeUndefined();
  });

  it("falls back for a border animation nobody has written", () => {
    expect(secretFoil("rosette", "wobble")).toBe(SECRET_RARITY);
    expect(secretFoil("rosette", null)).toBe(SECRET_RARITY);
  });

  it("forces the shimmer on a mythic, over whatever the admin picked", () => {
    // The rarest pull gets the loudest ring, not the author's call; holo-card applies it at hero
    // size only.
    expect(secretFoil("rosette", "pulse", "mythic").borderFx).toBe("shimmer");
    expect(secretFoil("aurora", "steady", "mythic").borderFx).toBe("shimmer");
    expect(secretFoil("rosette", null, "mythic").borderFx).toBe("shimmer");
  });

  it("leaves every level below mythic wearing the card's own ring", () => {
    expect(secretFoil("rosette", "pulse", "legendary").borderFx).toBe("pulse");
    expect(secretFoil("rosette", "steady", "common").borderFx).toBe("steady");
  });

  it("glows for legendary and mythic, and for nothing under them", () => {
    expect(secretFoil("rosette", null, "mythic").glow).toBe(true);
    expect(secretFoil("rosette", null, "legendary").glow).toBe(true);
    for (const tier of ["epic", "rare", "common"]) {
      expect(secretFoil("rosette", null, tier).glow).toBeFalsy();
    }
    // The admin set editor previews a card nobody has pulled, so there is no
    // level to read and the card's own look comes back untouched.
    expect(secretFoil("rosette", null)).toBe(SECRET_RARITY);
  });

  it("tells every rung from rare up apart, and never another card's look", () => {
    const rungs = ["rare", "epic", "legendary", "mythic"];
    const looks = rungs.map((tier) => secretFoil("onyx", "steady", tier));
    expect(looks.map((r) => r.level)).toEqual(rungs);
    expect(new Set(looks).size).toBe(rungs.length);
    // The level adds to what the admin picked; it never repaints it.
    const { holoA, holoB, border, accent, pattern, strength, sparkle } = secretFoil("onyx");
    for (const look of looks) {
      expect(look).toMatchObject({ holoA, holoB, border, accent, pattern, strength, sparkle });
    }
  });

  it("leaves a common wearing exactly the look picked for the card", () => {
    expect(secretFoil("onyx", null, "common")).toBe(secretFoil("onyx"));
    expect(secretFoil("onyx", "pulse", "common")).toBe(secretFoil("onyx", "pulse"));
  });

  it("sends a corrupt level to the bottom rung rather than glowing it", () => {
    for (const tier of ["__proto__", "gold"]) {
      expect(secretFoil("rosette", null, tier).glow).toBeFalsy();
      expect(secretFoil("rosette", null, tier).level).toBeUndefined();
    }
  });

  it("returns referentially stable objects across calls", () => {
    // Render sites call this every render; a fresh spread each time would make
    // the rarity prop churn and defeat holo-card's memo.
    expect(secretFoil("aurora", "pulse")).toBe(secretFoil("aurora", "pulse"));
    // Including the level, which is part of the memo key now.
    expect(secretFoil("aurora", "pulse", "mythic")).toBe(secretFoil("aurora", "pulse", "mythic"));
    expect(secretFoil("aurora", "pulse", "mythic")).not.toBe(secretFoil("aurora", "pulse"));
    expect(secretFoil("ember")).toBe(secretFoil("ember"));
  });
});

describe("every foil pattern has a rule to render it", () => {
  // Classes are built from `rarity.pattern` at runtime, so a missing rule hides until pulled, and
  // an unused one is invisible. Resolved from cwd, since import.meta.url is http under jsdom.
  const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
  const declared = [...css.matchAll(/\.holo-pattern-([a-z-]+)\s*\{/g)].map((m) => m[1]).sort();
  const used: FoilPattern[] = ["refractor", "prismatic", "scanline", "hazard", "matte", "rosette"];

  it("declares a rule for every pattern in the union", () => {
    // `refractor` is the shared chassis in holo-foil and deliberately has no
    // override of its own — it is the geometry every other rule departs from.
    for (const pattern of used.filter((p) => p !== "refractor")) {
      expect(declared).toContain(pattern);
    }
  });

  it("declares no rule for a pattern nothing can ask for", () => {
    for (const pattern of declared) {
      expect(used).toContain(pattern as FoilPattern);
    }
  });

  it("keeps the prism edge and the dupe shimmer as plain rules", () => {
    // Both are toggled from JS, so an @utility would be dropped by the Tailwind
    // class scanner exactly the way the note above .holo-pattern-* explains.
    expect(css).toMatch(/^\.holo-prism-edge\s*\{/m);
    expect(css).toMatch(/^\.secret-dupe-shimmer::after\s*\{/m);
  });
});

describe("every border animation has a rule to render it", () => {
  // BorderFx ids become is-* classes at runtime; one with no rule is a picker option that does
  // nothing.
  const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
  const animated: Exclude<BorderFx, "steady">[] = ["spin", "pulse", "shimmer"];
  const CLASS: Record<Exclude<BorderFx, "steady">, string> = {
    spin: "is-spinning",
    pulse: "is-pulsing",
    shimmer: "is-shimmering",
  };

  it("offers exactly the ids the picker offers", () => {
    expect(SECRET_BORDER_FX_OPTIONS.map((o) => o.id).sort()).toEqual(
      [...animated, "steady"].sort(),
    );
  });

  it.each(animated)("declares a plain animating rule for %s", (fx) => {
    const rule = new RegExp(
      String.raw`^\.holo-prism-edge\.${CLASS[fx]}\s*\{[^}]*animation:[^}]*holo-prism-`,
      "m",
    );
    expect(css).toMatch(rule);
  });

  it.each(animated)("still turns %s off under reduced motion", (fx) => {
    // Matches the grouped selector list inside the reduced-motion block: no `}`
    // may sit between the class and the `animation: none` that silences it.
    const silenced = new RegExp(
      String.raw`\.holo-prism-edge\.${CLASS[fx]}[^}]*\{[^}]*animation:\s*none`,
    );
    expect(css).toMatch(silenced);
  });

  it("declares no is-* rule nothing can ask for", () => {
    const declared = [...css.matchAll(/\.holo-prism-edge\.(is-[a-z-]+)/g)].map((m) => m[1]);
    for (const cls of declared) {
      expect(Object.values(CLASS)).toContain(cls);
    }
  });
});

describe("groupBySecretCollection", () => {
  const card = (collection: string | null, name: string) => ({ collection, name });

  it("reads the sets in the order the league prints them", () => {
    // The array is the running order for the admin panel and the vault alike, so
    // this is the one place it is asserted rather than assumed.
    expect(SECRET_COLLECTIONS.map((c) => c.id)).toEqual(["cornhole", "wags", "pets", "legacyPets"]);
  });

  it("accepts the original camel-cased Legacy Pets id at edit boundaries", () => {
    expect(SECRET_COLLECTION_ID_PATTERN.test("legacyPets")).toBe(true);
  });

  it("groups into that order whatever order the cards arrive in", () => {
    const groups = groupBySecretCollection([
      card("legacyPets", "Rufus"),
      card("cornhole", "The Board"),
      card("pets", "Bandit"),
      card("wags", "Steph"),
    ]);
    expect(groups.map((g) => g.id)).toEqual(["cornhole", "wags", "pets", "legacyPets"]);
  });

  it("says nothing about a set the holder owns none of", () => {
    // An empty "Pets" heading announces that Pets exists, which is the shape of
    // the set the whole feature withholds.
    const groups = groupBySecretCollection([card("cornhole", "The Board")]);
    expect(groups.map((g) => g.label)).toEqual(["Cornhole Collection"]);
  });

  it("files an empty-string collection with the unsorted pile, not beside it", () => {
    // "" and NULL made two Unsorted shelves sharing one section id, so the second pile vanished.
    const groups = groupBySecretCollection([
      card("", "Blank"),
      card(null, "Unfiled"),
      card("cornhole", "The Board"),
    ]);
    expect(groups.map((g) => g.label)).toEqual(["Cornhole Collection", UNSORTED_COLLECTION_LABEL]);
    const unsorted = groups.find((g) => g.label === UNSORTED_COLLECTION_LABEL)!;
    expect(unsorted.id).toBeNull();
    expect(unsorted.items.map((c) => c.name)).toEqual(["Blank", "Unfiled"]);
  });

  it("keeps a retired id visible, ahead of the unsorted pile", () => {
    // Ids are add-only, but a set dropped from the list still has rows pointing
    // at it. Those cards render under their own id, in words, rather than vanishing.
    const groups = groupBySecretCollection([
      card(null, "Unfiled"),
      card("gazebos", "The Gazebo"),
      card("cornhole", "The Board"),
    ]);
    expect(groups.map((g) => g.label)).toEqual([
      "Cornhole Collection",
      "Gazebos",
      UNSORTED_COLLECTION_LABEL,
    ]);
  });

  it("names a shipped set an admin has hidden, rather than printing its id", () => {
    // Hiding a set dropped it from the live list and the heading fell back wrongly; it now degrades
    // like SetChip.
    const live = [
      { id: "cornhole", label: "Cornhole Collection" },
      { id: "wags", label: "WAGs" },
    ];
    const groups = groupBySecretCollection(
      [card("legacyPets", "Rufus"), card("cornhole", "The Board")],
      live,
    );
    expect(groups.map((g) => g.label)).toEqual(["Cornhole Collection", "Legacy Pets"]);
  });

  it("still renders an id no list has ever named as itself", () => {
    // The downgrade must not become a silence. A genuinely retired id is not in
    // the live list OR the shipped one, and those cards keep showing something.
    const groups = groupBySecretCollection(
      [card("gazebos", "The Gazebo")],
      [{ id: "cornhole", label: "Cornhole Collection" }],
    );
    expect(groups.map((g) => g.label)).toEqual(["Gazebos"]);
  });

  it("prefers a live rename over the shipped label for a set still on the list", () => {
    // The whole reason the vault passes the live list: an admin renaming a set
    // has to reach the shelf. The downgrade above must not cost that.
    const groups = groupBySecretCollection(
      [card("pets", "Bandit")],
      [{ id: "pets", label: "Companions" }],
    );
    expect(groups.map((g) => g.label)).toEqual(["Companions"]);
  });
});
