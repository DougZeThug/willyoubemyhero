// Exercise the trigger paths with real deals and settled offers. No fixture inserts a story.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  asRole,
  claim,
  closeDb,
  count,
  createOffer,
  IDS,
  isDenied,
  newClient,
  one,
  rpc,
  secret,
  seedEvent,
  sql,
  together,
  withSecretRoll,
} from "./helpers";
import { communityOutput, type Story, type CommunityOutput } from "@/lib/community";
import { leagueDay } from "@/lib/league-day";

const { alice, bob, carol, outsider, event } = IDS;
const request = "SELECT public.community_request($1, now(), $2::jsonb) AS r";
async function call<K extends keyof CommunityOutput>(
  member: string,
  data: { action: K; [key: string]: unknown },
) {
  const raw = await one<CommunityOutput[K]>(request, [member, data]);
  // Compare with the allowlist before the server can strip unexpected properties.
  if (raw !== null) expect(raw).toEqual(communityOutput[data.action].parse(raw));
  return raw;
}
const query = (member: string, data: object): [string, unknown[]] => [request, [member, data]];
const list = (member = bob, position: object = {}) => call(member, { action: "list", ...position });
const summary = (member = bob) => call(member, { action: "summary" });
const preview = (member = alice, day = leagueDay()) => call(member, { action: "preview", day });
const post = (token: string | null, member = alice) => call(member, { action: "post", token });
const react = (member: string, key: string, choice: string | null, version = 0) =>
  call(member, { action: "react", key, choice, version });
const remove = (member: string, key: string) => call(member, { action: "remove", key });
const sharing = (member: string) => call(member, { action: "sharing" });
const save = async (member: string, value: boolean) =>
  call(member, { action: "save", value, version: (await sharing(member)).version });
const storyCount = () => count("FROM community.stories");

const addCard = (collection: string | null = null) =>
  one<string>(
    "INSERT INTO public.secret_cards(name, art_path, collection) VALUES ('Private title', 'unlisted.webp', $1) RETURNING id AS r",
    [collection],
  );
const grant = (owner: string, card: string) =>
  one<string>(
    "INSERT INTO public.secret_card_pulls(participant_id,secret_card_id,pulled_on,granted,tier) VALUES ($1,$2,current_date,true,'common') RETURNING id AS r",
    [owner, card],
  );
const pack = (member = alice) =>
  rpc<{ fresh: boolean; cards: { id: string; pullId: string; duplicate: boolean }[] }>(
    "open_pack",
    [member, null, null],
  );
async function publish(member = alice) {
  await withSecretRoll("mythic", () => pack(member));
  return post((await preview(member)).token, member);
}
async function offer(from = alice, to = bob, collection: string | null = null) {
  const give = await grant(from, await addCard(collection));
  const want = await grant(to, await addCard());
  return (await createOffer(from, to, [secret(give)], [secret(want)])).offerId;
}
async function swap(from = alice, to = bob, collection: string | null = null) {
  const result = await rpc("accept_trade_offer", [await offer(from, to, collection), to]);
  expect(result.ok).toBe(true);
}
const party = () =>
  sql(`INSERT INTO public.party_sets(collection,code,closes_at)
  VALUES ('community-test','SYNTHETIC123',now()+interval '1 hour')`);

beforeAll(async () => {
  expect(await sql("SELECT enabled,since,trades,reactions FROM community.rollout")).toEqual([
    { enabled: false, since: null, trades: false, reactions: false },
  ]);
  expect(await count("FROM community.approvals")).toBe(0);
});

beforeEach(async () => {
  await seedEvent();
  await sql(`TRUNCATE community.stories, community.approvals, community.preferences CASCADE;
    UPDATE community.rollout SET enabled=true, since='2000-01-01', trades=true, reactions=true, pilot=null WHERE singleton;
    UPDATE pull_activity.rollout SET enabled=false,since=null WHERE singleton;
    INSERT INTO public.secret_collections(id,label) VALUES('community-test','Hero Art')
    ON CONFLICT(id) DO UPDATE SET active=true, label='Hero Art'`);
  for (const member of [alice, bob, carol]) await claim(member);
});

afterAll(async () => {
  await seedEvent();
  await sql(`UPDATE community.rollout SET enabled=false, since=null,trades=false,reactions=false,pilot=null WHERE singleton;
    UPDATE pull_activity.rollout SET enabled=false,since=null WHERE singleton;
    TRUNCATE community.stories,community.approvals,community.preferences CASCADE;
    DELETE FROM public.party_sets WHERE collection='community-test';
    DELETE FROM public.secret_collections WHERE id='community-test'`);
  await closeDb();
});

describe("private deal evidence", () => {
  it.each([false, true])(
    "requires a preview regardless of private pull rollout (%s)",
    async (enabled) => {
      await sql("UPDATE pull_activity.rollout SET enabled=$1,since='2000-01-01' WHERE singleton", [
        enabled,
      ]);
      await sql("UPDATE public.events SET active=false");
      const card = await addCard();
      await grant(alice, card);
      const deal = await withSecretRoll("mythic", () => pack());
      expect(deal.cards).toMatchObject([{ duplicate: true }]);
      expect((await list()).stories).toEqual([]);
      expect(await preview(bob)).toBeNull();
      expect(await preview(alice, "2000-01-01")).toBeNull();
      const { token, headline } = await preview();
      expect(headline).toBe("Alice pulled a Mythic.");
      expect((await list()).stories).toEqual([]);
      expect(await post(token, bob)).toBeNull();
      const confirm = query(alice, { action: "post", token });
      const [first, second] = await together<Story>(confirm, confirm);
      expect(first).toEqual(second);
      expect(first).toMatchObject({ headline, mine: true });
      expect(await pack()).toMatchObject({ fresh: false });
      expect(await preview()).toMatchObject({ posted: first.key, token: null });
      // Trading, milling or selling the copy cannot change the roll in an already published sentence.
      await sql("DELETE FROM public.secret_card_pulls WHERE id=$1", [deal.cards[0].pullId]);
      const page = await list();
      expect(page.stories).toEqual([
        {
          key: first.key,
          kind: "mythic",
          headline,
          day: leagueDay(),
          mine: false,
          reaction: { choice: null, version: 0, cheer: 0, frame: 0, sign: 0 },
        },
      ]);
      for (const forbidden of [alice, card, deal.cards[0].pullId, "Private title", "unlisted.webp"])
        expect(JSON.stringify(page)).not.toContain(forbidden);
    },
  );

  it("gives a proven approved set priority over a Mythic and binds consent to the label", async () => {
    await addCard("community-test");
    await addCard();
    await sql(
      "INSERT INTO community.approvals(collection,label) VALUES ('community-test','Gallery')",
    );
    await withSecretRoll("mythic", () => pack());
    const original = await preview();
    expect(original).toMatchObject({ kind: "set", headline: "Alice completed the Gallery set." });
    await sql("UPDATE community.approvals SET label='Drawings'");
    expect(await post(original.token)).toBeNull();
    expect((await list()).stories).toEqual([]);
  });

  it("ties equal rolls by original ordinal and does not infer a set from a past trophy", async () => {
    await addCard("community-test");
    await addCard();
    await sql(`INSERT INTO community.approvals(collection,label) VALUES ('community-test','Gallery');
      INSERT INTO public.collection_trophies(participant_id,collection_id,completed_on,size_at_completion,via)
      SELECT id,'community-test',(now() AT TIME ZONE 'America/New_York')::date,1,'trade' FROM public.participants`);
    const deal = await withSecretRoll("legendary", () => pack());
    expect(await preview()).toMatchObject({
      kind: "legendary",
      headline: "Alice pulled a Legendary.",
    });
    expect(await one("SELECT pull_id AS r FROM community.stories")).toBe(deal.cards[0].pullId);
  });

  it("requires a stable mapping and original nonduplicate for Hero Art", async () => {
    const card = await addCard("community-test");
    await withSecretRoll("common", () => pack());
    expect(await preview()).toBeNull();
    await sql("INSERT INTO community.approvals(collection,hero) VALUES ('community-test',true)");
    await grant(bob, card);
    await withSecretRoll("common", () => pack(bob));
    expect(await preview(bob)).toBeNull();
    await withSecretRoll("common", () => pack(carol));
    expect(await preview(carol)).toMatchObject({
      kind: "hero",
      headline: "Carol found a Hero Art card.",
    });
    expect(await storyCount()).toBe(1);
  });

  it("skips roster finishes, adoption, grants, malformed slots and replay after enabling", async () => {
    await rpc("open_pack", [alice, null, event]);
    const card = await addCard();
    await grant(alice, card);
    await sql("UPDATE community.rollout SET enabled=false WHERE singleton");
    await withSecretRoll("mythic", () => pack(bob));
    await sql("UPDATE community.rollout SET enabled=true WHERE singleton");
    expect(await pack(bob)).toMatchObject({ fresh: false });
    const guest = crypto.randomUUID();
    await withSecretRoll("mythic", () => rpc("open_pack", [null, guest, null]));
    await rpc("merge_guest_into_collector", [carol, guest]);
    await pack(carol);
    await claim(outsider);
    await sql(
      "INSERT INTO public.pack_opens(participant_id,opened_on) VALUES($1,(now() AT TIME ZONE 'America/New_York')::date)",
      [outsider],
    );
    await sql(
      `UPDATE public.pack_opens SET cards='[null,{"kind":"secret","id":"unknown"}]' WHERE participant_id=$1`,
      [outsider],
    );
    expect(await storyCount()).toBe(0);
  });

  it("keeps the pack held until launch and takes no lock on the other players drawn", async () => {
    const card = await addCard("community-test");
    await sql("UPDATE public.secret_cards SET goes_live_at=now()+interval '1 day' WHERE id=$1", [
      card,
    ]);
    await sql(`INSERT INTO public.special_packs(day,card_count,promised_set,sets,title,line)
      VALUES ((now() AT TIME ZONE 'America/New_York')::date,4,'community-test','{community-test}','Launch','Four cards')`);
    const draw = () => rpc<{ cards: unknown[] }>("open_pack", [alice, null, event]);
    expect(await draw()).toBeNull();
    expect(await storyCount()).toBe(0);
    await sql("UPDATE public.secret_cards SET goes_live_at=now()-interval '1 minute' WHERE id=$1", [
      card,
    ]);
    const other = await newClient();
    try {
      await other.query("BEGIN");
      await other.query("SELECT FROM public.participants WHERE id=$1 FOR UPDATE", [bob]);
      await sql("SET lock_timeout='250ms'");
      expect((await withSecretRoll("mythic", draw)).cards).toHaveLength(4);
      expect(await storyCount()).toBe(1);
    } finally {
      await sql("RESET lock_timeout");
      await other.end();
    }
  });

  it("rejects a mixed pack containing a party slot even when another slot qualifies", async () => {
    await addCard();
    await addCard("community-test");
    await party();
    await sql(
      "INSERT INTO public.party_guests(collection,participant_id) VALUES ('community-test',$1)",
      [alice],
    );
    const deal = await withSecretRoll("mythic", () => pack());
    expect(deal.cards).toHaveLength(2);
    expect(await storyCount()).toBe(0);
  });

  it.each([
    "UPDATE public.pack_opens SET late_pull_ids=ARRAY[gen_random_uuid()]",
    "UPDATE public.pack_opens SET cards=cards || '[null]'::jsonb",
    "UPDATE public.secret_cards SET active=false",
    "UPDATE public.secret_collections SET active=false WHERE id='community-test'",
    "UPDATE public.secret_cards SET art_path=null",
    "UPDATE public.secret_cards SET art_path=chr(9)||chr(10); UPDATE public.secret_cards SET art_path='restored.webp'",
    "UPDATE public.secret_cards SET art_path='   '; UPDATE public.secret_cards SET art_path='restored.webp'",
    "UPDATE public.collection_trophies SET completed_on=completed_on-1",
    "UPDATE public.collection_trophies SET via='trade'; UPDATE public.collection_trophies SET via='pull'",
  ])("rechecks the deal at publication and on every read after %s", async (mutation) => {
    await addCard("community-test");
    await sql(
      "INSERT INTO community.approvals(collection,label) VALUES ('community-test','Gallery')",
    );
    const story = await publish();
    expect(story).toMatchObject({ kind: "set" });
    await withSecretRoll("mythic", () => pack(bob));
    const { token } = await preview(bob);
    await sql(mutation);
    expect(await post(token, bob)).toBeNull();
    expect((await list()).stories).toEqual([]);
    expect(await react(carol, story.key, "cheer")).toBeNull();
  });
});

describe("verified members and revocation", () => {
  it("keeps all private relations off Realtime with RLS and restricts the request to service_role", async () => {
    expect(await count("FROM pg_publication_tables WHERE schemaname='community'")).toBe(0);
    expect(
      await count(
        "FROM pg_class WHERE relnamespace='community'::regnamespace AND relkind='r' AND NOT relrowsecurity",
      ),
    ).toBe(0);
    for (const role of ["anon", "authenticated", "service_role"] as const) {
      expect(await isDenied(role, "SELECT * FROM community.stories")).toBe(true);
      expect(await isDenied(role, "SELECT community.hide(gen_random_uuid(),'safety')")).toBe(true);
      if (role !== "service_role")
        expect(await isDenied(role, request, [alice, { action: "list" }])).toBe(true);
    }
    expect(await asRole("service_role", request, [alice, { action: "list" }])).toMatchObject([
      { r: { stories: [] } },
    ]);
  });

  it("rejects a verified account paired with another player's signed pass", async () => {
    const user = await one<string>(
      "INSERT INTO public.account_identities(user_id,participant_id) VALUES(gen_random_uuid(),$1) RETURNING user_id AS r",
      [alice],
    );
    await addCard();
    const { key } = await publish();
    const asAccount = (member: string, data: object) =>
      one("SELECT public.community_request($1,now(),$2,$3) AS r", [member, data, user]);
    expect(await asAccount(alice, { action: "list" })).toMatchObject({
      stories: [{ key, mine: true }],
    });
    expect(await asAccount(bob, { action: "list" })).toBeNull();
    expect(await asAccount(bob, { action: "react", key, choice: "sign", version: 0 })).toBeNull();
    expect(await count("FROM community.reactions")).toBe(0);
  });

  it("admits a standalone collector without cards and retires history on identity loss", async () => {
    expect(await list(outsider)).toBeNull();
    const collector = await one<string>(
      "INSERT INTO public.participants(name,is_collector) VALUES('Alice',true) RETURNING id AS r",
    );
    const link = () =>
      one<string>(
        "INSERT INTO public.account_identities(user_id,participant_id) VALUES (gen_random_uuid(),$1) RETURNING user_id AS r",
        [collector],
      );
    const first = await link();
    await addCard();
    const story = await publish();
    expect((await list(collector)).stories).toMatchObject([{ mine: false }]);
    await react(collector, story.key, "sign");
    await publish(collector);
    expect((await list()).stories).toHaveLength(2);
    const issued = await one<string>("SELECT now()::text AS r");
    await sql("DELETE FROM public.account_identities WHERE participant_id=$1", [collector]);
    const second = await link();
    expect(
      await rpc("community_request", [collector, issued, { action: "list" }, first]),
    ).toBeNull();
    expect(await list(collector)).toBeNull();
    expect(
      await one("SELECT public.community_request($1,now(),$2,$3) AS r", [
        collector,
        { action: "list" },
        second,
      ]),
    ).toMatchObject({ stories: [{ key: story.key, reaction: { sign: 0 } }] });
  });

  it("cannot republish after retirement or replacement, even for the same name", async () => {
    await addCard();
    await publish();
    await publish(bob);
    await sql("UPDATE public.participants SET active=false WHERE id=$1", [alice]);
    expect(await list(alice)).toBeNull();
    await sql("UPDATE public.participants SET active=true WHERE id=$1", [alice]);
    const issued = await one<string>("SELECT now()::text AS r");
    await sql(
      "UPDATE public.member_codes SET code_hash='new',created_at=now() WHERE participant_id=$1",
      [bob],
    );
    expect(await rpc("community_request", [bob, issued, { action: "list" }])).toBeNull();
    expect((await list()).stories).toEqual([]);
    expect(await preview(bob)).toBeNull();
  });

  it("rejects a changed name after preview and after posting", async () => {
    await addCard();
    await withSecretRoll("mythic", () => pack());
    const { token } = await preview();
    await sql("UPDATE public.participants SET name='New name' WHERE id=$1", [alice]);
    expect(await post(token)).toBeNull();
    const story = await publish(bob);
    await sql("UPDATE public.participants SET name='Different' WHERE id=$1", [bob]);
    expect((await list()).stories).toEqual([]);
    expect(await react(carol, story.key, "cheer")).toBeNull();
  });

  it("excludes nonpilot actors and never carries pilot stories or trade consent to a wider audience", async () => {
    await sql("UPDATE community.rollout SET pilot=ARRAY[$1,$2]::uuid[] WHERE singleton", [
      alice,
      bob,
    ]);
    await addCard();
    await withSecretRoll("mythic", () => pack(carol));
    expect(await storyCount()).toBe(0);
    expect(await list(carol)).toBeNull();
    await save(alice, true);
    await publish();
    expect((await list()).stories).toHaveLength(1);
    await sql("UPDATE community.rollout SET pilot=null WHERE singleton");
    expect((await list(carol)).stories).toEqual([]);
    expect((await sharing(alice)).optedIn).toBe(false);
    expect(await preview(carol)).toBeNull();
  });

  it("keeps withdrawal available during a pause without exposing the feed", async () => {
    await addCard();
    const story = await publish();
    await react(carol, story.key, "cheer");
    await sql("UPDATE community.rollout SET enabled=false WHERE singleton");
    expect(await list()).toBeNull();
    expect(await react(bob, story.key, "sign")).toBeNull();
    expect(await summary(alice)).toMatchObject({ enabled: false, privacy: true });
    expect(await call(alice, { action: "withdraw" })).toEqual({ ok: true });
    expect(await count("FROM community.reactions")).toBe(0);
    await sql("UPDATE community.rollout SET enabled=true WHERE singleton");
    expect((await list()).stories).toEqual([]);
    expect(await preview()).toBeNull();
  });
});

describe("one current reaction", () => {
  it("counts a late response privately, handles expiry and removes the whole post once", async () => {
    const card = await addCard();
    const { key } = await publish();
    expect(await react(alice, key, "cheer")).toBeNull();
    expect(await react(bob, crypto.randomUUID(), "cheer")).toBeNull();
    expect(await react(bob, key, "boo")).toBeNull();
    expect(await react(bob, key, "frame")).toMatchObject({
      reaction: { choice: "frame", frame: 1, version: 1 },
    });
    await react(carol, key, "cheer");
    expect(await summary(alice)).toMatchObject({ key, detail: "2 reactions to your pull" });
    expect(await summary(bob)).toMatchObject({ key, detail: "Alice pulled a Mythic." });
    expect(await react(bob, key, "sign", 1)).toMatchObject({
      reaction: { choice: "sign", frame: 0, sign: 1, cheer: 1, version: 2 },
    });
    expect(await react(bob, key, null, 2)).toMatchObject({
      reaction: { choice: null, sign: 0, cheer: 1, version: 3 },
    });
    await sql("UPDATE community.reactions SET changed_at=now()-interval '25 hours'");
    expect((await summary(alice)).detail).toBeNull();
    expect(await remove(carol, key)).toBeNull();
    expect(await remove(alice, key)).toEqual({ ok: true });
    expect(await react(carol, key, "sign", 1)).toBeNull();
    expect(await count("FROM community.reactions")).toBe(0);
    expect(await preview()).toBeNull();
    expect(await count("FROM public.secret_card_pulls WHERE secret_card_id=$1", [card])).toBe(1);
  });

  it("serializes absent-row double taps and stale changes across two phones", async () => {
    await addCard();
    const { key } = await publish();
    const apply = (choice: string | null, version: number) =>
      query(bob, { action: "react", key, choice, version });
    const results = await together<Story>(apply("frame", 0), apply("frame", 0));
    expect(results[0]).toEqual(results[1]);
    expect(results[0].reaction).toMatchObject({ choice: "frame", frame: 1, version: 1 });
    const [a, b] = await together<Story>(apply(null, 1), apply("sign", 1));
    expect(a).toEqual(b);
    expect(a.reaction?.version).toBe(2);
    if (a.reaction?.choice) await react(bob, key, null, 2);
    expect(await react(bob, key, "frame", 0)).toMatchObject({
      reaction: { choice: null, frame: 0, sign: 0 },
    });
    expect(await count("FROM community.reactions WHERE choice IS NOT NULL")).toBe(0);
  });

  it("keeps a removal that arrives before the first create on a slow connection", async () => {
    await addCard();
    const { key } = await publish();
    const empty = await react(bob, key, null, 0);
    expect(empty.reaction).toMatchObject({ choice: null, version: 1 });
    expect(await react(bob, key, "frame", 0)).toEqual(empty);
    expect(await react(bob, key, null, 0)).toEqual(empty);
    expect(await react(bob, key, "sign", 1)).toMatchObject({
      reaction: { choice: "sign", sign: 1, frame: 0, version: 2 },
    });
  });

  it("enforces the server write budget per member while leaving reads available", async () => {
    await addCard();
    const { key } = await publish();
    await sql("INSERT INTO community.limits(actor,began,attempts) VALUES($1,now(),45)", [bob]);
    await expect(react(bob, key, "sign")).rejects.toThrow("Wait before trying again");
    await react(carol, key, "frame");
    expect((await list()).stories).toMatchObject([
      { key, reaction: { frame: 1, sign: 0, choice: null } },
    ]);
  });

  it("hides totals and cues independently and lets an operator remove a post", async () => {
    await addCard();
    const { key } = await publish();
    await react(bob, key, "sign");
    await sql("UPDATE community.rollout SET reactions=false WHERE singleton");
    expect((await list()).stories).toMatchObject([{ key, reaction: null }]);
    expect((await summary(alice)).detail).toBeNull();
    expect(await react(bob, key, null, 1)).toBeNull();
    await sql("SELECT community.hide($1,'safety')", [key]);
    expect((await list()).stories).toEqual([]);
    expect(await count("FROM community.reactions")).toBe(0);
    expect(await preview()).toBeNull();
  });
});

describe("completed swaps", () => {
  it("requires two prior opt-ins and removes the reactions without altering Trade", async () => {
    expect((await sharing(alice)).optedIn).toBe(false);
    await save(alice, true);
    await swap();
    await save(bob, true);
    expect(await storyCount()).toBe(0);
    const id = await offer();
    expect((await list(carol)).stories).toEqual([]);
    await rpc("accept_trade_offer", [id, bob]);
    const [{ key }] = (await list(carol)).stories;
    for (const member of [alice, bob]) {
      expect((await sharing(member)).stories).toMatchObject([
        { key, mine: true, headline: "Alice and Bob traded cards." },
      ]);
      expect(await react(member, key, "cheer")).toBeNull();
    }
    await react(carol, key, "cheer");
    const { version } = await sharing(bob);
    await save(bob, false);
    expect((await list(carol)).stories).toEqual([]);
    expect(await count("FROM community.reactions")).toBe(0);
    await call(bob, { action: "save", value: true, version });
    expect((await sharing(bob)).optedIn).toBe(false);
    await save(bob, true);
    expect((await list(carol)).stories).toEqual([]);
    expect(await count("FROM public.trades")).toBe(2);
  });

  it("caps simultaneous reverse pairs even after the partner withdraws", async () => {
    await save(alice, true);
    await save(bob, true);
    const offers = await together(
      ["SELECT public.accept_trade_offer($1,$2) AS r", [await offer(), bob]],
      ["SELECT public.accept_trade_offer($1,$2) AS r", [await offer(bob, alice), alice]],
    );
    expect(offers.map((o) => o.ok)).toEqual([true, true]);
    expect((await list()).stories).toHaveLength(1);
    const [{ key }] = (await list()).stories;
    expect(await remove(bob, key)).toEqual({ ok: true });
    await swap();
    expect((await list()).stories).toEqual([]);
    expect((await sharing(bob)).optedIn).toBe(true);
    expect(await count("FROM public.trades")).toBe(3);
  });

  it.each(["party", "hidden", "unknown", "off", "null event"])(
    "never publishes a %s swap",
    async (restriction) => {
      await save(alice, true);
      await save(bob, true);
      if (restriction === "party") await party();
      if (restriction === "hidden")
        await sql("UPDATE public.secret_collections SET active=false WHERE id='community-test'");
      if (restriction === "off")
        await sql("UPDATE community.rollout SET trades=false WHERE singleton");
      const id = await offer(
        alice,
        bob,
        restriction === "unknown" ? "missing-mapping" : "community-test",
      );
      if (restriction === "null event")
        await sql("UPDATE public.trade_offers SET event_id=null WHERE id=$1", [id]);
      expect(await rpc("accept_trade_offer", [id, bob])).toMatchObject({ ok: true });
      expect(await count("FROM public.trades")).toBe(1);
      expect(await storyCount()).toBe(0);
    },
  );

  it.each([
    "UPDATE public.events SET active=false",
    "UPDATE public.events SET nav_hidden='{trade}'",
    "UPDATE public.events SET status='archived'",
    "UPDATE public.participants SET active=false WHERE name='Alice'",
    "UPDATE public.secret_cards SET active=false",
  ])("rechecks swaps on read and write after %s", async (mutation) => {
    await save(alice, true);
    await save(bob, true);
    await swap();
    const [{ key }] = (await list(carol)).stories;
    await sql(mutation);
    expect((await list(carol)).stories).toEqual([]);
    expect(await react(carol, key, "frame")).toBeNull();
  });

  it("lets a real trade settle without posting during a concurrent rollout pause", async () => {
    await save(alice, true);
    await save(bob, true);
    const id = await offer();
    const operator = await newClient();
    try {
      await operator.query("BEGIN");
      await operator.query("UPDATE community.rollout SET trades=false WHERE singleton");
      // Bound a regression that waits for the operator instead of skipping capture.
      await sql("SET statement_timeout='5s'");
      expect(await rpc("accept_trade_offer", [id, bob])).toMatchObject({ ok: true });
      expect(await storyCount()).toBe(0);
      await operator.query("COMMIT");
    } finally {
      await sql("RESET statement_timeout");
      await operator.end();
    }
    await sql("UPDATE community.rollout SET trades=true WHERE singleton");
    expect((await list(carol)).stories).toEqual([]);
    expect(await count("FROM public.trades")).toBe(1);
  });

  it("rolls the story back with the trade if the transaction aborts", async () => {
    await save(alice, true);
    await save(bob, true);
    const id = await offer();
    await sql("BEGIN");
    try {
      expect(await rpc("accept_trade_offer", [id, bob])).toMatchObject({ ok: true });
      expect(await storyCount()).toBe(1);
    } finally {
      await sql("ROLLBACK");
    }
    expect(await storyCount()).toBe(0);
    expect(await count("FROM public.trades")).toBe(0);
  });

  it("keeps a settlement and a deal intact if private capture fails", async () => {
    await save(alice, true);
    await save(bob, true);
    await addCard();
    await sql(`CREATE FUNCTION community.reject_test() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN RAISE EXCEPTION 'Synthetic projection failure'; END $$;
       CREATE TRIGGER reject_test BEFORE INSERT ON community.stories FOR EACH ROW EXECUTE FUNCTION community.reject_test()`);
    try {
      const deal = await withSecretRoll("mythic", () => pack());
      expect(deal.cards).toHaveLength(1);
      expect(await pack()).toMatchObject({ fresh: false, cards: deal.cards });
      await swap();
      expect(await count("FROM public.trades")).toBe(1);
      expect(await count("FROM public.secret_card_pulls")).toBe(3);
      expect(await storyCount()).toBe(0);
    } finally {
      await sql(
        "DROP TRIGGER reject_test ON community.stories; DROP FUNCTION community.reject_test()",
      );
    }
  });
});

describe("a finite week", () => {
  it("paginates ties across removed anchors and cursor rows without leaking another viewer’s position", async () => {
    await addCard();
    const actors = await sql<{ id: string }>(`INSERT INTO public.participants(name)
        SELECT 'Reader '||n FROM generate_series(1,30) n RETURNING id`);
    const keys: string[] = [];
    for (const { id } of actors) {
      await claim(id);
      keys.push((await publish(id)).key);
    }
    // A tied timestamp across every page makes the UUID order observable.
    await sql("UPDATE community.stories SET published_at=now()");
    const author = new Map(keys.map((key, i) => [key, actors[i].id]));
    keys.sort().reverse();
    const page = await list();
    expect(page.stories.map((s) => s.key)).toEqual(keys.slice(0, 12));
    const position = { head: page.head, cursor: page.next };
    expect(await list(carol, position)).toBeNull();
    await sql(
      "UPDATE community.positions SET expires_at=now()+interval '1 minute' WHERE token=$1",
      [page.head],
    );
    await sql("DELETE FROM community.stories WHERE id=ANY($1)", [[keys[0], keys[11]]]);
    await sql("SELECT community.hide($1,'safety')", [keys[13]]);
    const newer = await publish();
    const earlier = await list(bob, position);
    expect(earlier.newer).toBe(true);
    expect(
      await one<boolean>(
        "SELECT expires_at>now()+interval '59 minutes' AS r FROM community.positions WHERE token=$1",
        [page.head],
      ),
    ).toBe(true);
    expect(earlier.stories).toHaveLength(12);
    const last = await list(bob, { head: page.head, cursor: earlier.next });
    expect(last.next).toBeNull();
    expect([...earlier.stories, ...last.stories].map((s) => s.key)).toEqual(
      keys.slice(12).filter((k) => k !== keys[13]),
    );
    expect((await list()).stories[0].key).toBe(newer.key);
    const oldestAuthor = author.get(keys[29]);
    if (!oldestAuthor) throw new Error("Missing author for the last test story");
    await react(bob, keys[29], "cheer");
    expect((await summary(oldestAuthor)).detail).not.toMatch(/to your/u);
    expect((await sharing(oldestAuthor)).stories).toMatchObject([{ key: keys[29] }]);
  });

  it("uses calendar midnights across both DST transitions and purges expired evidence in bounded batches", async () => {
    const hours = (day: string) =>
      one<number>(
        "SELECT (extract(epoch FROM (community.midnight($1::date+7)-community.midnight($1::date)))/3600)::int AS r",
        [day],
      );
    expect(await hours("2026-03-06")).toBe(167);
    expect(await hours("2026-10-30")).toBe(169);
    await addCard();
    const { key } = await publish();
    await react(carol, key, "frame");
    await withSecretRoll("mythic", () => pack(bob));
    const { token } = await preview(bob);
    expect(
      await count(
        "FROM community.stories WHERE expires_at=community.midnight(day+CASE WHEN published_at IS NULL THEN 1 ELSE 7 END)",
      ),
    ).toBe(2);
    await sql("UPDATE community.stories SET expires_at=now()-interval '1 second'");
    expect((await list()).stories).toEqual([]);
    expect(await post(token, bob)).toBeNull();
    expect(await react(carol, key, "sign", 1)).toBeNull();
    await sql("SELECT community.purge(1)");
    expect(await storyCount()).toBe(1);
    await sql("SELECT community.purge(100)");
    await sql("SELECT community.purge(100)");
    expect(await storyCount()).toBe(0);
    expect(await count("FROM community.reactions")).toBe(0);
  });
});
