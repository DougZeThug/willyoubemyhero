// A sale to the house on the terms somebody agreed to, with two phones on one collection: what was
// said to stay has to be there when the copy goes, or nothing goes.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { type Answer, cardIds, claim, closeDb, copy, count, createOffer, IDS, isDenied, one, rpc, secret, seedEvent, sql, together } from "./helpers"; // prettier-ignore
import { MILL_BY_EDITION, MILL_CLIENT_FLAT, SELL_BY_SECRET_TIER } from "../../src/lib/dust";

afterAll(closeDb);
beforeEach(async () => {
  await seedEvent();
  await sql("UPDATE public.events SET dust_enabled = true");
});

type Sale = Answer & { awarded?: number; balance?: number };
type Agreed = { finish: string; pays: number; keeps: string[] };
type Kind = "roster" | "secret";

const TEXT = "SELECT public.sell_copy_as_agreed($1, $2, $3, $4, $5, $6) AS r";
const call = (
  kind: Kind,
  id: string,
  { finish, pays, keeps }: Agreed,
  who = IDS.alice,
): [string, unknown[]] => [TEXT, [who, kind, id, finish, pays, keeps]];
const sell = (...args: Parameters<typeof call>) => one<Sale>(...call(...args));

/** A secret of Alice's with a copy at each of these levels, the first one the owning row. */
async function secrets(...tiers: string[]) {
  const cardId = await one<string>(
    "INSERT INTO public.secret_cards (name, art_path, active) VALUES ('Loose Change', 'secrets/x/art-1.webp', true) RETURNING id AS r",
  );
  const ids: string[] = [];
  for (const [i, tier] of tiers.entries()) {
    ids.push(
      await one<string>(
        `INSERT INTO public.secret_card_pulls
           (participant_id, secret_card_id, pulled_on, event_id, is_duplicate, granted, tier)
         VALUES ($1, $2, current_date, $3, $4, true, $5) RETURNING id AS r`,
        [IDS.alice, cardId, IDS.event, i > 0, tier],
      ),
    );
  }
  return ids;
}

/** Copies of one player's card, Alice's unless it says otherwise. */
async function copies(...editions: (string | [edition: string, assertedBy: string])[]) {
  const [cardId] = await cardIds();
  const ids: string[] = [];
  for (const each of editions) {
    const [edition, assertedBy] = typeof each === "string" ? [each, "server"] : each;
    ids.push(
      await one<string>(
        `INSERT INTO public.card_copies
           (participant_id, event_participant_id, edition, source, edition_asserted_by)
         VALUES ($1, $2, $3, 'grant', $4) RETURNING id AS r`,
        [IDS.alice, cardId, edition, assertedBy],
      ),
    );
  }
  await sql("SELECT public.resync_card_pull($1, $2)", [IDS.alice, cardId]);
  return ids;
}

const COMMON: Agreed = { finish: "common", pays: SELL_BY_SECRET_TIER.common, keeps: ["rare"] };
const RARE: Agreed = { finish: "rare", pays: SELL_BY_SECRET_TIER.rare, keeps: ["common"] };
const held = () => count("FROM public.secret_card_pulls WHERE participant_id = $1", [IDS.alice]);
const ledger = () => count("FROM public.dust_ledger");

describe("while nothing has changed", () => {
  it.each([
    ["the plainer copy, and keeps the better one", 0, COMMON, "rare"],
    ["the better copy, and keeps the plainer one", 1, RARE, "common"],
  ])("sells %s", async (_, which, agreed, stays) => {
    const ids = await secrets("common", "rare");
    expect(await sell("secret", ids[which]!, agreed)).toMatchObject({
      ok: true,
      awarded: agreed.pays,
      balance: agreed.pays,
    });
    expect(await sql("SELECT tier, is_duplicate FROM public.secret_card_pulls")).toEqual([
      { tier: stays, is_duplicate: false },
    ]);
  });

  it("sells the last copy to somebody who was told that it is", async () => {
    const [only] = await secrets("mythic");
    const agreed = { finish: "mythic", pays: SELL_BY_SECRET_TIER.mythic, keeps: [] };
    expect(await sell("secret", only!, agreed)).toMatchObject({ ok: true });
    expect(await held()).toBe(0);
  });

  it("does not mind the order the copies that stay were read in", async () => {
    const [common] = await secrets("common", "epic", "rare", "rare");
    const keeps = ["rare", "epic", "rare"];
    expect(await sell("secret", common!, { ...COMMON, keeps })).toMatchObject({ ok: true });
  });

  it("burns a player card, at the flat rate where a phone filed its finish", async () => {
    const [gold, forged] = await copies("gold", ["platinum", "client"], "standard");
    expect(
      await sell("roster", forged!, {
        finish: "platinum",
        pays: MILL_CLIENT_FLAT,
        keeps: ["gold", "standard"],
      }),
    ).toMatchObject({ ok: true, awarded: MILL_CLIENT_FLAT });
    expect(
      await sell("roster", gold!, {
        finish: "gold",
        pays: MILL_BY_EDITION.gold,
        keeps: ["standard"],
      }),
    ).toMatchObject({ ok: true, awarded: MILL_BY_EDITION.gold });
  });

  it("goes by the finish that is shown where nobody knows the one on file", async () => {
    const [odd, other] = await secrets("common", "rare");
    await sql("UPDATE public.secret_card_pulls SET tier = 'vibes' WHERE id = $1", [odd]);
    expect(await sell("secret", other!, RARE)).toMatchObject({ ok: true });
    expect(await sell("secret", odd!, { ...COMMON, keeps: [] })).toMatchObject({ ok: true });
  });
});

describe("while one phone reads the terms and another one is quicker", () => {
  /** Alice reads "Sell the Common, keep the Rare" on one phone, and this is what the other does. */
  const quicker: [string, (common: string, rare: string) => Promise<unknown>][] = [
    ["sells the copy that was to stay", (_, rare) => rpc("sell_secret_card", [IDS.alice, rare])],
    [
      "trades it away",
      async (_, rare) => {
        await claim(IDS.alice);
        await claim(IDS.bob);
        const theirs = await one<string>(
          `WITH c AS (INSERT INTO public.secret_cards (name, art_path, active)
             VALUES ('Porch Lights', 'secrets/y/art-1.webp', true) RETURNING id)
           INSERT INTO public.secret_card_pulls
             (participant_id, secret_card_id, pulled_on, event_id, is_duplicate, granted, tier)
           SELECT $1, c.id, current_date, $2, false, true, 'common' FROM c RETURNING id AS r`,
          [IDS.bob, IDS.event],
        );
        const { offerId } = await createOffer(IDS.alice, IDS.bob, [secret(rare)], [secret(theirs)]);
        expect(await rpc("accept_trade_offer", [offerId, IDS.bob])).toMatchObject({ ok: true });
      },
    ],
    [
      "puts it up for sale",
      (_, rare) => rpc("list_card_for_dust", [IDS.alice, "secret", null, rare, 90]),
    ],
  ];

  it.each(quicker)("sells nothing when that one %s", async (_, act) => {
    const [common, rare] = await secrets("common", "rare");
    await act(common!, rare!);
    const [before, paid] = [await held(), await ledger()];

    expect(await sell("secret", common!, COMMON)).toEqual({ ok: false, reason: "changed" });
    expect(await held()).toBe(before);
    expect(await ledger()).toBe(paid);
    expect(await count("FROM public.secret_card_pulls WHERE id = $1", [common])).toBe(1);
  });

  it("is what the sale without the terms does not notice", async () => {
    // Why this exists: the call the app made until now, after the very same thing.
    const [common, rare] = await secrets("common", "rare");
    await rpc("sell_secret_card", [IDS.alice, rare]);
    expect(await rpc("sell_secret_card", [IDS.alice, common])).toMatchObject({ ok: true });
    expect(await held()).toBe(0);
  });

  it("sells once the new terms were read, as the last copy or beside a promised one", async () => {
    const [common, rare] = await secrets("common", "rare");
    await rpc("list_card_for_dust", [IDS.alice, "secret", null, rare, 90]);
    expect(await sell("secret", common!, { ...COMMON, keeps: ["rare:market"] })).toMatchObject({
      ok: true,
    });
  });

  it("does not sell a copy as the last one when another has come in", async () => {
    const [common] = await secrets("common", "rare");
    expect(await sell("secret", common!, { ...COMMON, keeps: [] })).toMatchObject({
      reason: "changed",
    });
  });

  it("lets only one of two sales go when each was to keep the other's copy", async () => {
    // The race itself, on two connections. Whoever is second waits for the first, and then finds
    // that what they were promised has gone.
    const [common, rare] = await secrets("common", "rare");
    const both = await together<Sale>(call("secret", common!, COMMON), call("secret", rare!, RARE));
    expect(both.map(({ ok, reason }) => (ok ? "sold" : reason)).sort()).toEqual([
      "changed",
      "sold",
    ]);
    expect(await held()).toBe(1);
    expect(await ledger()).toBe(1);
  });

  it("pays once for one copy asked for twice at the same moment", async () => {
    const [common] = await secrets("common", "rare");
    const both = await together<Sale>(
      call("secret", common!, COMMON),
      call("secret", common!, COMMON),
    );
    expect(both.map(({ ok, reason }) => (ok ? "sold" : reason)).sort()).toEqual([
      "not_yours",
      "sold",
    ]);
    expect(await ledger()).toBe(1);
  });
});

describe("a player card", () => {
  const SILVER: Agreed = { finish: "silver", pays: MILL_BY_EDITION.silver, keeps: ["gold"] };

  it("is not burned when it was re-rolled after it was read", async () => {
    // A Silver was agreed to. It would have gone as the Platinum it has become.
    const [silver] = await copies("silver", "gold");
    await sql("UPDATE public.card_copies SET edition = 'platinum' WHERE id = $1", [silver]);
    expect(await sell("roster", silver!, SILVER)).toEqual({ ok: false, reason: "changed" });
    expect(await count("FROM public.card_copies")).toBe(2);
  });

  it("is not burned at another price than the one that was said", async () => {
    const [silver] = await copies("silver", "gold");
    expect(await sell("roster", silver!, { ...SILVER, pays: 99 })).toMatchObject({
      reason: "changed",
    });
  });

  it("notices that a friend has asked for the copy that stays", async () => {
    const [silver, gold] = await copies("silver", "gold", "gold");
    const [, bobs] = await cardIds();
    const theirs = await Promise.all(
      [1, 2].map(() =>
        one<string>(
          `INSERT INTO public.card_copies (participant_id, event_participant_id, edition, source)
           VALUES ($1, $2, 'standard', 'grant') RETURNING id AS r`,
          [IDS.bob, bobs],
        ),
      ),
    );
    await claim(IDS.alice);
    await claim(IDS.bob);
    await createOffer(IDS.bob, IDS.alice, [copy(theirs[0]!)], [copy(gold!)]);
    expect(await sell("roster", silver!, { ...SILVER, keeps: ["gold", "gold"] })).toMatchObject({
      reason: "changed",
    });
    expect(
      await sell("roster", silver!, { ...SILVER, keeps: ["gold", "gold:offer"] }),
    ).toMatchObject({ ok: true });
  });

  it("says of a copy that is in an offer and up for sale that it is up for sale", async () => {
    // As the phone does. Told apart, every sale beside such a copy would be refused for good.
    const [silver, gold] = await copies("silver", "gold", "gold", "gold");
    const [, bobs] = await cardIds();
    const theirs = await one<string[]>(
      `WITH c AS (INSERT INTO public.card_copies (participant_id, event_participant_id, edition, source)
         SELECT $1, $2, 'standard', 'grant' FROM generate_series(1, 2) RETURNING id)
       SELECT array_agg(id) AS r FROM c`,
      [IDS.bob, bobs],
    );
    await claim(IDS.alice);
    await claim(IDS.bob);
    await createOffer(IDS.alice, IDS.bob, [copy(gold!)], [copy(theirs[0]!)]);
    expect(await rpc("list_card_for_dust", [IDS.alice, "roster", gold, null, 90])).toMatchObject({
      ok: true,
    });
    const keeps = ["gold", "gold", "gold:market"];
    expect(await sell("roster", silver!, { ...SILVER, keeps })).toMatchObject({ ok: true });
  });
});

describe("what the sale itself still refuses", () => {
  it.each([
    [
      "the last copy of a player card",
      "last_copy",
      async () => {
        const [only] = await copies("gold");
        return call("roster", only!, { finish: "gold", pays: MILL_BY_EDITION.gold, keeps: [] });
      },
    ],
    [
      "a copy that is up for sale",
      "staked",
      async () => {
        const [common] = await secrets("common", "rare");
        await rpc("list_card_for_dust", [IDS.alice, "secret", null, common, 20]);
        return call("secret", common!, COMMON);
      },
    ],
    [
      "somebody else's copy",
      "not_yours",
      async () => call("secret", (await secrets("common", "rare"))[0]!, COMMON, IDS.bob),
    ],
    [
      "a copy of the other kind",
      "not_yours",
      async () => call("roster", (await secrets("common", "rare"))[0]!, COMMON),
    ],
    [
      "anything at all with the dust switched off",
      "disabled",
      async () => {
        const [common] = await secrets("common", "rare");
        await sql("UPDATE public.events SET dust_enabled = false");
        return call("secret", common!, COMMON);
      },
    ],
  ] satisfies [string, string, () => Promise<[string, unknown[]]>][])(
    "refuses %s in its own words",
    async (_, reason, setup) => {
      expect(await one<Sale>(...(await setup()))).toMatchObject({ ok: false, reason });
      expect(await ledger()).toBe(0);
    },
  );

  it.each(["anon", "authenticated"] as const)("is out of reach for %s", async (role) => {
    const [common] = await secrets("common", "rare");
    expect(await isDenied(role, ...call("secret", common!, COMMON))).toBe(true);
  });
});
