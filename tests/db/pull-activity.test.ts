import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  asRole,
  cardIds,
  claim,
  closeDb,
  copy,
  count,
  createOffer,
  IDS,
  isDenied,
  one,
  rpc,
  secret,
  seedEvent,
  sql,
  together,
  withSecretRoll,
} from "./helpers";
import type { PullSummary } from "@/lib/pull-activity";

const { alice, bob, carol, outsider, event } = IDS;
const guest = "00000000-0000-4000-8000-0000000000e1";
const today = "(now() AT TIME ZONE 'America/New_York')::date";
type History = {
  total: number;
  week: number;
  collectors: number;
  holders: number;
  moments: {
    key: string;
    name: string | null;
    count: number;
    day: string;
    seen: boolean;
    cards: unknown[];
  }[];
  next: string | null;
  best: unknown;
};
const history = (me = alice, cursor: string | null = null, head: string | null = null) =>
  rpc<History>("pull_history", [me, cursor, head, null]);
const summary = (me = alice) => rpc<PullSummary>("pull_summary", [me]);
const change = (me: string, action: string, value: boolean | null, keys: string[] = []) =>
  rpc<boolean>("pull_change", [me, action, value, keys]);
const open = (me: string) => rpc("open_pack", [me, null, event]);
const addCard = (collection: string | null = null) =>
  one<string>(
    "INSERT INTO public.secret_cards (name,art_path,people,aliases,collection) VALUES('Hidden name','test.webp','{Alice}','{Bob}',$1) RETURNING id AS r",
    [collection],
  );
const link = (card: string, ids: string[], expected: string[] = []) =>
  rpc("pull_link", [card, ids, expected, true]);
const levels = (card: string) =>
  one<string[]>("SELECT array_agg(generation) AS r FROM pull_activity.links WHERE card_id=$1", [
    card,
  ]);

async function friend() {
  await sql("UPDATE public.participants SET is_collector=true WHERE id=$1", [outsider]);
  await sql(
    "INSERT INTO public.account_identities(user_id,participant_id) VALUES(gen_random_uuid(),$1)",
    [outsider],
  );
}
async function setUpSpecial() {
  await sql(
    "INSERT INTO public.secret_collections(id,label,sort_order) VALUES ('featured','Featured',299) ON CONFLICT DO NOTHING",
  );
  const card = await addCard("featured");
  await sql(
    `INSERT INTO public.special_packs (day,card_count,promised_set,sets,title,line) VALUES (${today},4,'featured','{featured}','Special','Four')`,
  );
  return card;
}

beforeEach(async () => {
  await seedEvent();
  await sql("UPDATE pull_activity.rollout SET enabled=true,since='2000-01-01' WHERE singleton");
  for (const id of [alice, bob, carol]) await claim(id);
});
afterAll(async () => {
  await sql("UPDATE pull_activity.rollout SET enabled=false,since=NULL WHERE singleton");
  await closeDb();
});

describe("pull receipts", () => {
  it("credits a fresh roster deal once under concurrency, even after replay writes", async () => {
    const call: [string, unknown[]] = ["SELECT public.open_pack($1,null,$2) AS r", [bob, event]];
    const results = await together<{ fresh: boolean }>(call, call);
    expect(results.map((p) => p.fresh).sort()).toEqual([false, true]);
    await sql(
      "UPDATE public.pack_opens SET cards=cards,late_pull_ids=ARRAY[gen_random_uuid()] WHERE participant_id=$1",
      [bob],
    );
    await open(bob);
    expect(await history()).toMatchObject({
      total: 1,
      collectors: 1,
      holders: 1,
      week: 1,
      moments: [{ count: 1, name: null, cards: [] }],
    });
    expect(await history(bob)).toMatchObject({ total: 0, holders: 0 });
    expect(await summary()).toMatchObject({
      eligible: true,
      unread: true,
      showName: false,
      indicator: true,
    });
    expect(await summary(outsider)).toBeNull();
    await sql("UPDATE public.events SET active=false WHERE id=$1", [event]);
    expect(await history()).toMatchObject({ total: 1, holders: 1 });
  });
  it("allows a verified collector with no roster even out of season and ignores names in metadata", async () => {
    await friend();
    expect(await summary(outsider)).toMatchObject({ eligible: false, showName: false });
    expect(await change(outsider, "showName", true)).toBe(true);
    expect(await change(outsider, "indicator", false)).toBe(false);
    const card = await addCard();
    await addCard();
    await link(card, [outsider]);
    await sql("UPDATE public.events SET active=false WHERE id=$1", [event]);
    await rpc("open_pack", [bob, null, null]);
    expect(await history(outsider)).toMatchObject({ total: 1, holders: 1 });
    expect(await history()).toMatchObject({ total: 0, holders: 0 });
    await sql("DELETE FROM public.account_identities WHERE participant_id=$1", [outsider]);
    expect(await summary(outsider)).toBeNull();
    expect(await history(outsider)).toBeNull();
  });

  it("shows only the recipient's own roster edition and removes retired subjects", async () => {
    await open(bob);
    await open(alice);
    const [ep] = await cardIds();
    await sql(
      "UPDATE public.card_copies SET edition='bronze' WHERE participant_id=$1 AND event_participant_id=$2",
      [alice, ep],
    );
    await rpc("resync_card_pull", [alice, ep]);
    expect((await history()).moments[0].cards).toEqual([
      { kind: "roster", id: ep, eventId: event, edition: "bronze", count: 1 },
    ]);
    await sql("UPDATE public.participants SET active=false WHERE id=$1", [alice]);
    expect(await history()).toBeNull();
    expect(await summary()).toBeNull();
  });
  it("never backfills disabled or guest deals during adoption or refresh", async () => {
    await sql("UPDATE pull_activity.rollout SET enabled=false WHERE singleton");
    await open(bob);
    expect(await summary()).toBeNull();
    await sql("UPDATE pull_activity.rollout SET enabled=true WHERE singleton");
    await open(bob);
    await rpc("open_pack", [null, guest, event]);
    await rpc("merge_guest_into_collector", [carol, guest]);
    await open(carol);
    expect(await history()).toMatchObject({ total: 0, holders: 2 });
    expect(await count("FROM pull_activity.moments")).toBe(0);
  });
  it("uses stable keys, acknowledges only displayed receipts and keeps arrivals unread", async () => {
    await open(bob);
    const first = await history();
    const key = first.moments[0].key;
    await open(carol);
    await change(bob, "seen", null, [key]);
    expect((await history()).moments[1].seen).toBe(false);
    await change(alice, "seen", null, [key]);
    await change(alice, "seen", null, [key]);
    expect((await history()).moments.map((m) => m.seen)).toEqual([false, true]);
    expect((await history(alice, null, key)).moments.map((m) => m.key)).toEqual([key]);
    expect((await summary()).unread).toBe(true);
    await expect(history(bob, key)).rejects.toThrow(/Invalid pull receipt/);
    await change(alice, "indicator", false);
    expect((await summary()).unread).toBe(false);
    await change(alice, "indicator", true);
    expect((await summary()).unread).toBe(false);
    expect((await history()).moments[0].seen).toBe(false);
  });
  it("keeps opt-in prospective and revocation permanent even after re-enrollment", async () => {
    expect(await change(bob, "invite", null)).toBe(true);
    expect(await change(bob, "invite", null)).toBe(false);
    await open(bob);
    await change(bob, "showName", true);
    expect((await history()).moments[0].name).toBeNull();
    await sql("UPDATE public.pack_opens SET opened_on=opened_on-1 WHERE participant_id=$1", [bob]);
    await open(bob);
    expect((await history()).moments.map((m) => m.name)).toEqual(["Bob", null]);
    expect((await summary()).latest?.name).toBe("Bob");
    await change(alice, "indicator", false);
    expect((await summary()).latest?.name).toBeNull();
    expect((await history()).moments[0].name).toBe("Bob");
    await change(bob, "showName", false);
    await change(bob, "showName", true);
    expect((await history()).moments.map((m) => m.name)).toEqual([null, null]);
    await sql("UPDATE public.member_codes SET code_hash='rotated' WHERE participant_id=$1", [bob]);
    expect((await summary(bob)).showName).toBe(false);
  });
  it("groups special slots, counts a verified team member off the roster and revokes only the wrong generation", async () => {
    await friend();
    const card = await setUpSpecial();
    await link(card, [alice, alice, bob, outsider]);
    await withSecretRoll("epic", () => open(bob));
    const receipt = await history();
    expect(receipt).toMatchObject({
      total: 2,
      collectors: 1,
      holders: 1,
      best: null,
      moments: [{ count: 2, cards: [] }],
    });
    expect(JSON.stringify(receipt)).not.toContain(card);
    expect(await history(outsider)).toMatchObject({ total: 1, holders: 1 });
    expect(await history(bob)).toMatchObject({ total: 0 });
    expect(await history(carol)).toMatchObject({ total: 1 });
    const first = await levels(card);
    await link(card, [bob], first);
    await expect(link(card, [alice], first)).rejects.toThrow(/Links changed/);
    await link(card, [alice, bob, outsider], await levels(card));
    expect(await summary(outsider)).toMatchObject({ eligible: true, unread: false });
    expect(await history(outsider)).toMatchObject({ total: 0, holders: 1 });
    expect(await history()).toMatchObject({ total: 1, holders: 1 });
  });
  it("includes no information from restricted, retired, metadata-only or unverified cards", async () => {
    const card = await setUpSpecial();
    await expect(link(card, [outsider])).rejects.toThrow();
    await expect(rpc("pull_link", [card, [alice], [], false])).rejects.toThrow();
    await link(card, [alice]);
    await sql(
      "INSERT INTO public.party_sets(collection,code,closes_at) VALUES ('featured','TESTC0DE99',now()+interval '1 hour')",
    );
    await rpc("add_party_guest", ["featured", bob, null, true]);
    await open(bob);
    expect(await history()).toMatchObject({ total: 1, holders: 1 });
    await sql("DELETE FROM public.party_sets WHERE collection='featured'");
    await open(carol);
    expect((await history()).total).toBe(3);
    await sql("UPDATE public.secret_cards SET active=false WHERE id=$1", [card]);
    expect((await history()).total).toBe(2);
    await addCard();
    await rpc("pull_bonus_secret_card", [bob, null, event, null]);
    expect((await history()).total).toBe(2);
  });
  it("counts 3 pulls by 2 same-named people, then only holdings change in a valid spare trade", async () => {
    await claim(outsider);
    const card = await setUpSpecial();
    await link(card, [alice]);
    await sql("UPDATE public.participants SET name='Dan' WHERE id IN ($1,$2)", [bob, carol]);
    await withSecretRoll("epic", () => open(bob));
    await sql("DELETE FROM public.special_packs");
    await sql("UPDATE public.secret_cards SET weight=0 WHERE id=$1", [card]);
    await open(carol);
    expect(await history()).toMatchObject({ total: 3, collectors: 2, holders: 2 });
    const [ep] = await cardIds();
    const spare = await one<string>(
      "INSERT INTO public.card_copies(participant_id,event_participant_id,edition,source) VALUES ($1,$2,'silver','backfill') RETURNING id AS r",
      [bob, ep],
    );
    await rpc("resync_card_pull", [bob, ep]);
    const other = await addCard();
    const want = await one<string>(
      "INSERT INTO public.secret_card_pulls(participant_id,secret_card_id,pulled_on,event_id,granted,tier) VALUES ($1,$2,current_date,$3,true,'rare') RETURNING id AS r",
      [outsider, other, event],
    );
    const { offerId } = await createOffer(bob, outsider, [copy(spare)], [secret(want)]);
    expect(await rpc("accept_trade_offer", [offerId, outsider])).toMatchObject({ ok: true });
    expect(await history()).toMatchObject({ total: 3, collectors: 2, holders: 3 });
    await sql(
      "INSERT INTO public.secret_card_pulls(participant_id,secret_card_id,pulled_on,event_id,granted,tier) VALUES ($1,$2,current_date,$3,true,'rare')",
      [alice, card, event],
    );
    expect(await history()).toMatchObject({
      total: 3,
      collectors: 2,
      holders: 3,
      best: { id: card, tier: "epic" },
    });
  });
  it("collapses verified identities with no self-credit, inherited opt-in or duplicate team slots", async () => {
    await friend();
    const card = await setUpSpecial();
    await link(card, [outsider, alice]);
    await change(outsider, "showName", true);
    await open(bob);
    const existing = (await history()).moments[0];
    await open(outsider);
    expect((await history()).total).toBe(4);
    await sql("UPDATE public.participants SET active=false WHERE id=$1", [outsider]);
    await sql("SELECT pull_activity.consolidate($1,$2)", [outsider, alice]);
    expect(await history()).toMatchObject({
      total: 2,
      collectors: 1,
      moments: [{ key: existing.key, seen: false }],
    });
    expect((await history(carol)).moments.map((m) => m.name)).toEqual([null, null]);
    expect(await summary(outsider)).toBeNull();
    expect((await summary(alice)).showName).toBe(false);
  });
  it("preserves an approved slot when the destination was linked after the deal", async () => {
    await friend();
    const card = await setUpSpecial();
    await link(card, [outsider]);
    await open(bob);
    const roster = (await history()).moments[0];
    expect(roster.count).toBe(1);
    expect((await history(outsider)).total).toBe(1);

    // The original roster credit and the retiring collector's secret slot share a deal.
    await link(card, [outsider, alice], await levels(card));
    expect((await history()).total).toBe(1);
    await sql("UPDATE public.participants SET active=false WHERE id=$1", [outsider]);
    await sql("SELECT pull_activity.consolidate($1,$2)", [outsider, alice]);
    expect(await history()).toMatchObject({
      total: 2,
      moments: [{ key: roster.key, count: 2 }],
    });
    await link(card, [], await levels(card));
    expect((await history()).moments).toMatchObject([{ key: roster.key, count: 1 }]);
  });
  it("quiets imported subject history but preserves other recipients’ original read state", async () => {
    await friend();
    await change(outsider, "showName", true);
    await open(outsider);
    const unread = (await history(bob)).moments[0];
    const read = (await history(carol)).moments[0];
    expect(unread.name).toBeTruthy();
    await change(carol, "seen", null, [read.key]);

    // A secret-only pack gives the retiring collector a credit the player never had.
    const card = await addCard();
    await addCard();
    await link(card, [outsider]);
    await sql("UPDATE public.events SET active=false WHERE id=$1", [event]);
    await rpc("open_pack", [bob, null, null]);
    const imported = (await history(outsider)).moments[0];
    expect(imported.seen).toBe(false);
    await sql("UPDATE public.participants SET active=false WHERE id=$1", [outsider]);
    await sql("SELECT pull_activity.consolidate($1,$2)", [outsider, alice]);

    const merged = await history();
    expect(merged.moments).toMatchObject([{ seen: true }]);
    expect(merged.moments[0].key).not.toBe(imported.key);
    expect((await summary()).unread).toBe(false);
    expect((await history(bob)).moments).toMatchObject([
      { key: unread.key, name: null, seen: false },
    ]);
    expect((await history(carol)).moments).toMatchObject([
      { key: read.key, name: null, seen: true },
    ]);
  });
  it("aggregates beyond 1,000 slots, keeps separate anonymous pages and uses league dates across DST", async () => {
    const [ep] = await cardIds();
    await sql(
      `WITH deals AS (
      INSERT INTO pull_activity.moments (deal_id,subject_id,collector_id,happened_at)
      SELECT gen_random_uuid(),$1,$2,((${today}-d)::timestamp AT TIME ZONE 'America/New_York') FROM generate_series(0,1004) d
      RETURNING deal_id,subject_id)
      INSERT INTO pull_activity.slots(deal_id,subject_id,ordinal,roster_id) SELECT deal_id,subject_id,1,$3 FROM deals`,
      [alice, bob, ep],
    );
    const page = await history();
    expect(page).toMatchObject({ total: 1005, week: 7, collectors: 1 });
    expect(page.moments).toHaveLength(3);
    const more = await history(alice, page.next);
    expect(new Set([...page.moments, ...more.moments].map((m) => m.key)).size).toBe(6);
    await sql(
      "UPDATE pull_activity.moments SET happened_at='2025-03-10 03:59:59+00' WHERE receipt=$1",
      [page.moments[0].key],
    );
    expect(
      await one("SELECT day::text AS r FROM pull_activity.visible_slots WHERE receipt=$1", [
        page.moments[0].key,
      ]),
    ).toBe("2025-03-09");
  });
  it("does not abort the canonical deal if an activity insert fails", async () => {
    await sql(
      "ALTER TABLE pull_activity.moments ADD CONSTRAINT failed_write CHECK(false) NOT VALID",
    );
    try {
      expect(await open(bob)).toMatchObject({ fresh: true });
      expect(await count("FROM public.card_copies WHERE participant_id=$1", [bob])).toBe(3);
      expect((await history()).total).toBe(0);
    } finally {
      await sql("ALTER TABLE pull_activity.moments DROP CONSTRAINT failed_write");
    }
  });
  it("exposes only service RPCs, no direct schema access, publication or RLS exceptions", async () => {
    for (const role of ["anon", "authenticated", "service_role"] as const) {
      expect(await isDenied(role, "SELECT * FROM pull_activity.visible_slots")).toBe(true);
      if (role !== "service_role")
        expect(
          await count(
            "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('pull_summary','pull_history','pull_change','pull_subjects','pull_link','pull_dispatch','pull_device') AND has_function_privilege($1,p.oid,'execute')",
            [role],
          ),
        ).toBe(0);
    }
    expect(
      await asRole("service_role", "SELECT public.pull_summary($1) AS result", [alice]),
    ).toEqual([{ result: expect.objectContaining({ eligible: true }) }]);
    expect(
      await count(
        "FROM pg_class WHERE relnamespace='pull_activity'::regnamespace AND relkind='r' AND NOT relrowsecurity",
      ),
    ).toBe(0);
    expect(await count("FROM pg_publication_tables WHERE schemaname='pull_activity'")).toBe(0);
  });
});
