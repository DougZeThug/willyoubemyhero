import { afterAll, beforeEach, expect, it } from "vitest";
import {
  claim,
  newClient,
  closeDb,
  IDS,
  isDenied,
  one,
  seedEvent,
  sql,
  together,
  cardIds,
} from "./helpers";
const { alice, bob, carol, outsider } = IDS;
const query =
  "select public.wishlist_request($1,(select created_at from public.member_codes where participant_id=$1),null,$2) as r";
type Choice = { key: string; label: string; version: string };
type State = { scope: string; items: Choice[]; choices: Choice[]; joined: boolean };
const call = <T = State>(me: string, q: object) => one<T>(query, [me, q]);
const read = (me: string) => call(me, { action: "read" });
const search = async (me: string, text = "", mode = "card") =>
  call(me, { action: "search", scope: (await read(me)).scope, text, mode });
const save = async (me: string, text: string, mode = "card") => {
  const { choices } = await search(me, text, mode);
  expect(choices).toHaveLength(1);
  return call(me, { action: "add", scope: (await read(me)).scope, key: choices[0].key });
};
const print = (name: string) =>
  one<string>(
    "insert into public.secret_cards(name,art_path,weight) values($1,'fixture',0) returning id r",
    [name],
  );
async function approve(ids: string[], label: string, effect = "search") {
  const key = await one<string>("select wishlist.preview($1,$2,$3) r", [ids, effect, label]);
  await sql("select wishlist.publish(array[$1::uuid],'PUBLISH REVIEWED LABELS')", [key]);
  return key;
}
beforeEach(async () => {
  await seedEvent();
  await sql("truncate wishlist.approval cascade");
  await sql("update wishlist.rollout set core=true,matching=true,notices=true,pilot=$1", [
    [alice, bob, carol, outsider],
  ]);
  for (const id of [alice, bob, carol, outsider]) await claim(id);
});
afterAll(async () => {
  await sql("update wishlist.rollout set core=false,matching=false,notices=false,pilot='{}'");
  await sql("delete from public.secret_collections where id='rehearsal'");
  await closeDb();
});
it("keeps the approved catalogue private even with no suppliers and a full roster", async () => {
  for (const role of ["anon", "authenticated"] as const) {
    expect(await isDenied(role, "select * from wishlist.wishes")).toBe(true);
    expect(await isDenied(role, query, [alice, { action: "read" }])).toBe(true);
  }
  const id = await print("Annie");
  await print("Hidden Annie");
  await approve([id], "Annie · Hero Art");
  await approve([id], "Hero Art", "set");
  for (const ep of await cardIds())
    await sql(
      "insert into public.card_copies(participant_id,event_participant_id,source,edition) values($1,$2,'backfill','gold')",
      [alice, ep],
    );
  const found = await search(alice, "Annie");
  expect(found.choices.map((x) => x.label)).toEqual(["Annie · Hero Art"]);
  expect(JSON.stringify(found)).not.toContain(id);
  expect(
    await call(bob, { action: "add", scope: (await read(bob)).scope, key: found.choices[0].key }),
  ).toBeNull();
  expect((await save(alice, "Annie")).joined).toBe(false);
  expect((await save(alice, "Hero", "set")).items).toHaveLength(2);
  expect((await read(bob)).items).toHaveLength(0);
  await sql(
    "insert into public.secret_card_pulls(participant_id,secret_card_id,granted,pulled_on) values($1,$2,true,current_date)",
    [alice, id],
  );
  await sql("delete from public.secret_card_pulls");
  expect((await read(alice)).items.map((x) => x.label)).toEqual(["Any Hero Art I’m missing"]);
});
it("serializes the shared cap and rejects stale and renamed handles", async () => {
  for (let i = 0; i < 10; i++) await approve([await print(`Test${i}`)], `Test ${i}`);
  const scope = (await read(alice)).scope;
  const { choices } = await search(alice, "Test");
  const add = (c: Choice): [string, unknown[]] => [
    query,
    [alice, { scope, action: "add", key: c.key }],
  ];
  await sql("update public.secret_cards set name='Replaced' where name='Test0'");
  expect(await one(...add(choices[0]))).toBeNull();
  const answers = await together(...choices.slice(1).map(add));
  expect(answers.filter(Boolean)).toHaveLength(8);
  const first = (await read(alice)).items[0];
  const remove = { scope, action: "remove", key: first.key, version: first.version };
  expect((await call(alice, remove)).items).toHaveLength(7);
  expect(await call(alice, remove)).toBeNull();
  await sql("update public.member_codes set code_hash='rotated' where participant_id=$1", [alice]);
  expect(await read(alice)).toBeNull();
});

type Prepared = {
  recipientId: string;
  give: { copy: string; grade: string; keep: string };
  want: { copy: string; grade: string };
};
type MatchPage = {
  leads: {
    key: string;
    name: string;
    get: string | null;
    give: string | null;
    notice: string | null;
  }[];
};
const action = async <T = State>(me: string, action: string, args: object = {}) =>
  call<T>(me, { scope: (await read(me)).scope, action, ...args });
const page = (me: string) => action<MatchPage>(me, "matches");
async function give(me: string, id: string, roster: boolean) {
  if (roster) {
    await sql(
      "insert into public.card_copies(participant_id,event_participant_id,source,edition) select $1,$2,'backfill',v from unnest(array['silver','platinum']) v",
      [me, id],
    );
    await sql("select public.resync_card_pull($1,$2)", [me, id]);
  } else {
    await sql(
      "insert into public.secret_card_pulls(participant_id,secret_card_id,pulled_on,granted,tier,is_duplicate) values($1,$2,current_date,true,'legendary',false),($1,$2,current_date,true,'rare',true)",
      [me, id],
    );
  }
}
async function pair(a = false, b = false) {
  const roster = await cardIds();
  const x = a ? roster[0] : await print("Sammi");
  const y = b ? roster[1] : await print("Annie");
  if (!a) await approve([x], "Sammi · Hero Art");
  if (!b) await approve([y], "Annie · Hero Art");
  await give(alice, x, a);
  await give(bob, y, b);
  await save(alice, b ? "Bob" : "Annie");
  await action(alice, "join");
  expect((await page(alice)).leads).toEqual([]);
  await action(bob, "join");
  expect((await page(alice)).leads[0].give).toBeNull();
  await save(bob, a ? "Alice" : "Sammi");
  const key = (await page(alice)).leads[0].key;
  const draft = await action<Prepared>(alice, "prepare", { key });
  const giveItem = a
    ? { kind: "roster", cardCopyId: draft.give.copy }
    : { kind: "secret", secretPullId: draft.give.copy };
  const wantItem = b
    ? { kind: "roster", cardCopyId: draft.want.copy }
    : { kind: "secret", secretPullId: draft.want.copy };
  const terms = {
    reviewed: [
      `proposer:${a ? "roster" : "secret"}:${draft.give.copy}:${draft.give.grade}`,
      `recipient:${b ? "roster" : "secret"}:${draft.want.copy}:${draft.want.grade}`,
    ],
    recipientId: bob,
    key,
    give: [giveItem],
    want: [wantItem],
  };
  return { draft, terms, x, y };
}
it.each([
  [true, true],
  [true, false],
  [false, true],
  [false, false],
])("stages exact copies, races retries and settles roster=%s ↔ roster=%s", async (a, b) => {
  const { draft, terms } = await pair(a, b);
  expect(draft.give.grade).toBe(a ? "silver" : "rare");
  expect(draft.give.keep).toBe(a ? "platinum" : "legendary");
  expect(draft.want.grade).toBe(b ? "silver" : "rare");
  expect(draft.want).not.toHaveProperty("keep");
  const request = { ...terms, scope: (await read(alice)).scope, action: "send" };
  const [first, second] = await together<{ offerId: string; retry: boolean }>(
    [query, [alice, request]],
    [query, [alice, request]],
  );
  expect(first.offerId).toBe(second.offerId);
  expect(first.retry).not.toBe(second.retry);
  expect(await action(alice, "outcome", { key: terms.key })).toEqual({ offerId: first.offerId });
  expect(await action(bob, "outcome", { key: terms.key })).toEqual({
    offerId: null,
    unknown: true,
  });
  expect((await page(alice)).leads).toHaveLength(0);
  await action(alice, "private");
  expect(
    await one("select public.accept_trade_offer($1,$2) r", [first.offerId, bob]),
  ).toMatchObject({ ok: true });
  expect((await read(alice)).items).toHaveLength(0);
  expect((await read(bob)).items).toHaveLength(0);
});
it("reviews last copies by concealed print even with a same-name matched keeper", async () => {
  const { terms } = await pair();
  const twin = await print("Annie");
  await give(bob, twin, false);
  const pulls = await one<string[]>(
    "select array_agg(id order by tier) r from public.secret_card_pulls where secret_card_id=$1",
    [twin],
  );
  const want = [...terms.want, ...pulls.map((secretPullId) => ({ kind: "secret", secretPullId }))];
  const edited = { key: terms.key, give: terms.give, want };
  const flags = await action<{ last: string[] }>(alice, "review", edited);
  expect(flags).toEqual({ last: [...pulls].sort() });
  await sql(
    "insert into public.market_listings(seller_id,kind,secret_pull_id,price) values($1,'secret',$2,1)",
    [bob, pulls[0]],
  );
  expect(await action(alice, "review", edited)).toEqual(flags);
  await sql("delete from public.market_listings where seller_id=$1", [bob]);
  const [roster] = await cardIds();
  const singleton = await one<string>(
    "insert into public.card_copies(participant_id,event_participant_id,source,edition) values($1,$2,'backfill','gold') returning id r",
    [bob, roster],
  );
  expect(
    await action(alice, "review", { ...edited, want: [{ kind: "roster", cardCopyId: singleton }] }),
  ).toBeNull();
  expect(
    await action(alice, "review", { ...edited, want: [{ kind: "secret", secretPullId: twin }] }),
  ).toBeNull();
  await expect(action(alice, "send", { ...terms, want })).rejects.toThrow();
  const reviewed = [
    ...terms.reviewed,
    ...pulls.map(
      (pull, index) => `recipient:secret:${pull}:${index === 0 ? "legendary" : "rare"}:last`,
    ),
  ].sort();
  expect(await action(alice, "send", { ...terms, want, reviewed })).toMatchObject({
    offerId: expect.any(String),
  });
});

it("never treats a purged Send record as proof that no offer was sent", async () => {
  const { terms } = await pair();
  expect(await action(alice, "send", terms)).toMatchObject({ offerId: expect.any(String) });
  await sql("delete from wishlist.sent");
  await sql("delete from wishlist.handles");
  expect(await action(alice, "outcome", { key: terms.key })).toEqual({
    offerId: null,
    unknown: true,
  });
});

it("protects a promised keeper after consent withdrawal and on Undo", async () => {
  const { terms } = await pair();
  const { offerId } = await action<{ offerId: string }>(alice, "send", terms);
  await action(alice, "private");
  await sql("delete from public.secret_card_pulls where participant_id=$1 and tier='legendary'", [
    alice,
  ]);
  await sql("update public.trade_offers set status='declined',resolved_at=now() where id=$1", [
    offerId,
  ]);
  expect(await one("select public.reopen_trade_offer($1,$2,60) r", [offerId, bob])).toMatchObject({
    ok: false,
  });
  await sql("update public.trade_offers set status='pending',resolved_at=null where id=$1", [
    offerId,
  ]);
  expect(await one("select public.accept_trade_offer($1,$2) r", [offerId, bob])).toMatchObject({
    ok: false,
  });
});
it("merges overlap and waits for a promoted daily copy before exposing demand", async () => {
  const { x } = await pair();
  await approve([x], "Hero Art", "set");
  await save(bob, "Hero", "set");
  await save(carol, "Hero", "set");
  await action(outsider, "surprise");
  await action(outsider, "join");
  await action(carol, "join");
  await sql(
    "update public.secret_card_pulls set is_duplicate=true where participant_id=$1 and not is_duplicate",
    [alice],
  );
  await sql("delete from public.secret_card_pulls where participant_id=$1 and tier='legendary'", [
    alice,
  ]);
  const day = await one<string>(
    `with added as (insert into public.secret_card_pulls(participant_id,secret_card_id,event_id,pulled_on,tier)
 values($1,$2,$3,(now() at time zone 'America/New_York')::date,'legendary') returning *)
 insert into public.pack_opens(participant_id,opened_on,event_id,card_count,cards)
 select participant_id,pulled_on,event_id,1,jsonb_build_array(jsonb_build_object('kind','secret','id',secret_card_id,
 'pullId',id,'tier',tier,'duplicate',true,'tierBefore','rare')) from added returning opened_on::text r`,
    [alice, x, IDS.event],
  );
  expect((await page(carol)).leads).toHaveLength(0);
  const { key } = await action<Choice>(alice, "receipt", { day });
  expect(await action(alice, "receipt", { day, key })).toMatchObject({ count: 3, slot: 0 });
  expect((await page(alice)).leads[0].name).toBe("Bob");
  await sql("delete from wishlist.reveals");
  await sql("update wishlist.rollout set core=false");
  expect(await read(alice)).toMatchObject({ live: false, pending: true, items: [] });
  const paused = await action<Choice>(alice, "receipt", { day });
  expect(await action(alice, "receipt", { day, key: paused.key })).toEqual({ key: paused.key });
  const [item] = (await read(alice)).items;
  expect(await action(alice, "remove", { key: item.key, version: item.version })).toMatchObject({
    items: [],
  });
  await sql("update wishlist.rollout set core=true");
  await sql("update public.pack_opens set late_pull_ids=array[gen_random_uuid()]");
  expect(await action(alice, "receipt", { day, key })).toBeNull();
});
it("baselines, reconciles off-device and marks only the rendered episode", async () => {
  const x = await print("Pets");
  await approve([x], "Pets", "set");
  await action(alice, "join");
  await save(alice, "Pets", "set");
  await action(bob, "join");
  await give(bob, x, false);
  await sql("select wishlist.sweep()");
  expect(
    await one("select count(*)::int r from wishlist.availability where episode is not null"),
  ).toBe(1);
  expect(await read(alice)).toMatchObject({ fresh: true });
  const lead = (await page(alice)).leads[0];
  expect(lead.notice).toBeTruthy();
  expect(await read(alice)).toMatchObject({ fresh: true });
  await action(alice, "seen", { key: lead.notice });
  expect(await read(alice)).toMatchObject({ fresh: false });
  await action(carol, "join");
  await give(carol, x, false);
  expect(await read(alice)).toMatchObject({ fresh: false });
  await action(alice, "private");
  expect(await action(alice, "join")).toMatchObject({ fresh: false });
  expect(await one("select count(*)::int r from wishlist.outbox")).toBe(0);
});
it("serializes reverse sends and hides only for the requesting member", async () => {
  await pair();
  const k = (await page(alice)).leads[0].key;
  const hidden = await action<Choice>(alice, "hide", { key: k });
  expect((await page(alice)).leads).toHaveLength(0);
  expect((await page(bob)).leads).toHaveLength(1);
  await action(alice, "undo", { key: hidden.key });
  const propose = async (me: string): Promise<[string, unknown[]]> => {
    const key = (await page(me)).leads[0].key;
    const draft = await action<Prepared>(me, "prepare", { key });
    return [
      query,
      [
        me,
        {
          scope: (await read(me)).scope,
          action: "send",
          key,
          reviewed: [
            `proposer:secret:${draft.give.copy}:${draft.give.grade}`,
            `recipient:secret:${draft.want.copy}:${draft.want.grade}`,
          ],
          recipientId: draft.recipientId,
          give: [{ kind: "secret", secretPullId: draft.give.copy }],
          want: [{ kind: "secret", secretPullId: draft.want.copy }],
        },
      ],
    ];
  };
  const responses = await together(await propose(alice), await propose(bob));
  expect(responses).toContainEqual({ open: true });
  expect(await one("select count(*)::int r from public.trade_offers where status='pending'")).toBe(
    1,
  );
});
it("lets the recipient save a named offer before it disappears", async () => {
  const { terms } = await pair();
  const { offerId } = await action<{ offerId: string }>(alice, "send", terms);
  const old = (await read(bob)).items[0];
  await action(bob, "remove", { key: old.key, version: old.version });
  const source = { offer: offerId, pull: terms.give[0].secretPullId };
  expect(await action(carol, "source", source)).toBeNull();
  expect(await action(carol, "shortcuts", { targets: [source] })).toEqual([null]);
  const [handle] = await action<Choice[]>(bob, "shortcuts", { targets: [source] });
  expect(handle.label).toBe("Sammi");
  await action(bob, "add", { key: handle.key });
  expect(await action(bob, "shortcuts", { targets: [source] })).toEqual([
    { key: (await read(bob)).items[0].key, label: "Sammi", saved: true },
  ]);
  await sql("update public.trade_offers set status='cancelled',resolved_at=now()");
  expect((await read(bob)).items[0].label).toBe("Sammi · Saved from Trade");
  expect(await action(bob, "source", source)).toBeNull();
});
it("approves only the reviewed snapshot, revokes stale handles and honors hidden Trade", async () => {
  const x = await print("Blue");
  const series = await approve([x], "Reviewed", "set");
  const handle = (await search(alice, "Reviewed", "set")).choices[0];
  await sql("select wishlist.revoke_batch(array[$1::uuid])", [series]);
  expect(await action(alice, "add", { key: handle.key })).toBeNull();
  expect((await search(alice, "Rev", "set")).choices).toEqual([]);
  await action(alice, "surprise");
  await action(alice, "join");
  await sql("update public.events set nav_hidden=array['trade']");
  expect(await read(alice)).toMatchObject({ live: false, available: false });
  expect(await action(alice, "search", { mode: "card", text: "" })).toBeNull();
  const item = (await action(alice, "private")).items[0];
  expect(await action(alice, "remove", { key: item.key, version: item.version })).toMatchObject({
    items: [],
  });
  expect(await read(alice)).toBeNull();
});
it.each(["give", "want"] as const)(
  "excludes commitments on the %s tray and never substitutes a different copy",
  async (side) => {
    const { terms } = await pair();
    await sql(
      "insert into public.market_listings(seller_id,kind,secret_pull_id,price) values($1,'secret',$2,1)",
      [side === "give" ? alice : bob, terms[side][0].secretPullId],
    );
    expect(await action(alice, "prepare", { key: terms.key })).toBeNull();
    expect((await page(side === "give" ? bob : alice)).leads[0].get).toBeNull();
    expect(await action(alice, "send", terms)).toBeNull();
  },
);
it("matches a broad watch without publishing unindexed titles and expires roster consent", async () => {
  await action(alice, "surprise");
  await action(alice, "join");
  await action(bob, "join");
  const x = await print("Unindexed");
  await give(bob, x, false);
  const { leads } = await page(alice);
  expect(JSON.stringify(leads)).not.toMatch(/Unindexed|art_path|secretCardId/u);
  expect(await action(alice, "prepare", { key: leads[0].key })).toMatchObject({
    want: { label: "Unindexed" },
  });
  await save(alice, "Bob");
  await sql("update public.events set active=false");
  expect((await read(alice)).items).toHaveLength(1);
  await sql("update public.events set active=true");
  expect((await read(alice)).joined).toBe(false);
});
it("uses a complete set before the three-person page even above 1000 people", async () => {
  const x = await print("Sample");
  await give(alice, x, false);
  await sql(`insert into public.participants(name,active,is_collector)
 select 'Fixture '||n,true,true from generate_series(1,1001) n`);
  await sql(
    "insert into public.member_codes(participant_id,code_salt,code_hash,claimed_at) select id,'fixture',id::text,now() from public.participants where is_collector",
  );
  await sql("update wishlist.rollout set pilot=array(select id from public.participants)");
  await action(alice, "join");
  await sql(
    "insert into wishlist.accounts(actor,event_id,audience,consent) select p.id,$1,r.audience,gen_random_uuid() from public.participants p cross join wishlist.rollout r where p.is_collector",
    [IDS.event],
  );
  await sql(
    "insert into wishlist.wishes(actor,broad) select id,true from public.participants where is_collector",
  );
  const plan = await sql<{ "QUERY PLAN": string }>(
    "explain (analyze, costs off, timing off) select * from wishlist.edges($1)",
    [alice],
  );
  if (process.env.WISHLIST_PLAN === "1") console.info(plan);
  expect(plan[0]["QUERY PLAN"]).toContain("rows=1001");
  expect((await page(alice)).leads).toHaveLength(3);
});

it("rotates the approved audience and ends consent on pilot changes", async () => {
  const x = await print("Private");
  await approve([x], "Private");
  await action(alice, "join");
  await sql("update wishlist.rollout set pilot=array_remove(pilot,$1)", [carol]);
  expect((await read(alice)).joined).toBe(false);
  expect((await search(alice, "Private")).choices).toEqual([]);
});
it("lets the owner check another exact wish from the same holder", async () => {
  for (const name of ["First", "Second"]) {
    const x = await print(name);
    await approve([x], name);
    await save(alice, name);
    await give(bob, x, false);
  }
  await action(alice, "join");
  await action(bob, "join");
  const wish = (await read(alice)).items[1].key;
  const filtered = await call<MatchPage>(alice, {
    action: "matches",
    scope: (await read(alice)).scope,
    wish,
  });
  expect(filtered.leads[0].get).toBe("Second");
  expect(await action(bob, "matches", { wish })).toBeNull();
});

it("retires an unsent handle when status wins a race with a delayed Send", async () => {
  const { terms } = await pair();
  const status = await action<{ replacement: string }>(alice, "outcome", { key: terms.key });
  expect(status).toEqual({ offerId: null, replacement: expect.any(String) });
  expect(await action(alice, "outcome", { key: terms.key })).toEqual(status);
  expect(await action(alice, "send", terms)).toBeNull();
  expect(await one("select count(*)::int r from public.trade_offers")).toBe(0);
  expect(await action(bob, "prepare", { key: status.replacement })).toBeNull();
  expect(await action(alice, "prepare", { key: status.replacement })).toMatchObject({
    recipientId: bob,
  });
  expect(await action(alice, "send", { ...terms, key: status.replacement })).toMatchObject({
    offerId: expect.any(String),
  });
});

it("keeps a replacement bound to the original consent even across an opt-out and rejoin", async () => {
  const { terms } = await pair();
  const { replacement } = await action<{ replacement: string }>(alice, "outcome", {
    key: terms.key,
  });
  expect(replacement).toEqual(expect.any(String));
  expect(await action(bob, "private")).toMatchObject({ joined: false });
  expect(await action(bob, "join")).toMatchObject({ joined: true });
  expect(await action(alice, "prepare", { key: replacement })).toBeNull();
  expect(await action(alice, "send", { ...terms, key: replacement })).toBeNull();
});

it("serializes a concurrent status check against Send", async () => {
  const { terms } = await pair();
  const scope = (await read(alice)).scope;
  const [outcome, send] = await together<{ offerId: string | null } | null>(
    [query, [alice, { action: "outcome", scope, key: terms.key }]],
    [query, [alice, { action: "send", scope, ...terms }]],
  );
  expect(outcome).toEqual(
    send ? { offerId: send.offerId } : { offerId: null, replacement: expect.any(String) },
  );
  expect(await one("select count(*)::int r from public.trade_offers")).toBe(send ? 1 : 0);
});

it("allows a non-attendee to acquire a released party print without joining the party", async () => {
  await sql(
    "insert into public.secret_collections(id,label,sort_order) values ('rehearsal','Private party label',990)",
  );
  await sql(
    "insert into public.party_sets(collection,code,closes_at) values('rehearsal','TESTC0DE99',now()+interval '1 day')",
  );
  const party = await print("After hours");
  const spare = await print("Return");
  await sql("update public.secret_cards set collection='rehearsal' where id=$1", [party]);
  await approve([party], "After hours");
  await approve([spare], "Return");
  await give(alice, spare, false);
  await give(bob, party, false);
  await save(alice, "After hours");
  await save(bob, "Return");
  await action(alice, "join");
  await action(bob, "join");
  const lead = (await page(alice)).leads[0];
  const draft = await action<Prepared>(alice, "prepare", { key: lead.key });
  expect(JSON.stringify([lead, draft])).not.toMatch(/TESTC0DE99|Private party label|rehearsal/u);
  const sent = await action<{ offerId: string }>(alice, "send", {
    key: lead.key,
    recipientId: bob,
    reviewed: [
      `proposer:secret:${draft.give.copy}:rare`,
      `recipient:secret:${draft.want.copy}:rare`,
    ],
    give: [{ kind: "secret", secretPullId: draft.give.copy }],
    want: [{ kind: "secret", secretPullId: draft.want.copy }],
  });
  expect(await one("select public.accept_trade_offer($1,$2) r", [sent.offerId, bob])).toMatchObject(
    { ok: true },
  );
  expect(
    await one(
      "select count(*)::int r from public.secret_card_pulls where participant_id=$1 and secret_card_id=$2",
      [alice, party],
    ),
  ).toBe(1);
  expect(
    await one("select count(*)::int r from public.party_guests where participant_id=$1", [alice]),
  ).toBe(0);
});

it("rearms only after a confirmed absence and cancels expired delivery leases", async () => {
  const x = await print("Clock");
  await approve([x], "Clock");
  await save(alice, "Clock");
  await action(alice, "join");
  await action(bob, "join");
  await give(bob, x, false);
  expect(await read(alice)).toMatchObject({ fresh: true });
  const key = (await page(alice)).leads[0].notice;
  await action(alice, "seen", { key });
  await action(bob, "private");
  await read(alice);
  await action(bob, "join");
  expect(await read(alice)).not.toMatchObject({ fresh: true });
  await action(bob, "private");
  await read(alice);
  await sql("update wishlist.availability set absent=now()-interval '31 minutes' where actor=$1", [
    alice,
  ]);
  await action(bob, "join");
  expect(await read(alice)).toMatchObject({ fresh: true });
  await action(alice, "seen", { key });
  expect(await read(alice)).toMatchObject({ fresh: true });
  await sql(
    "insert into wishlist.installations select gen_random_uuid(),actor,consent,gen_random_uuid(),'fixture',now()-interval '1 hour',now()+interval '1 hour' from wishlist.accounts where actor=$1",
    [alice],
  );
  await sql(
    "insert into wishlist.outbox(actor,consent,installation,session_id,project,episode,league_day,expires,lease,until_at,status) select i.actor,i.consent,i.installation,i.session_id,i.project,a.episode,(now() at time zone 'America/New_York')::date,now()+interval '1 hour',gen_random_uuid(),now()-interval '1 second','claimed' from wishlist.installations i join wishlist.availability a using(actor,consent)",
  );
  // Exercise the real lease checks independently of the switch and wall clock.
  // Simulate local noon in the disposable test database for both workers.
  // The adapter tests cover the New York quiet hours and DST boundaries.
  const worker = await newClient();
  try {
    await worker.query("begin");
    await worker.query("update wishlist.rollout set delivery=true");
    await worker.query(`select set_config('TimeZone',name,true) from pg_timezone_names
      where extract(hour from now() at time zone name)=12 limit 1`);
    await worker.query("alter function wishlist.consume(uuid,uuid) set timezone from current");
    await worker.query("update wishlist.outbox set league_day=current_date");
    const consume = async () => {
      const { rows } = await worker.query<{ ok: boolean }>(
        "select wishlist.consume(id,lease) ok from wishlist.outbox",
      );
      expect(rows).toHaveLength(1);
      return rows[0].ok;
    };
    expect(await consume()).toBe(false);
    await worker.query("update wishlist.outbox set until_at=now()+interval '2 minutes'");
    await worker.query("commit");
    const attempt = "select wishlist.consume(id,lease) r from wishlist.outbox";
    const results = await together<boolean>([attempt, []], [attempt, []]);
    expect(results.sort()).toEqual([false, true]);
    expect(await one("select status r from wishlist.outbox")).toBe("unknown");
    expect(await consume()).toBe(false);
  } finally {
    await worker.end();
    await sql("update wishlist.rollout set delivery=false");
    await sql("alter function wishlist.consume(uuid,uuid) set timezone='America/New_York'");
  }
  expect(await one("select delivery r from wishlist.rollout")).toBe(false);
  await action(alice, "private");
  expect(await one("select count(*)::int r from wishlist.outbox")).toBe(0);
});
