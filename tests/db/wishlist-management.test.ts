import { afterAll, beforeEach, expect, it } from "vitest";
import { IDS, asRole, claim, closeDb, isDenied, one, seedEvent, sql, together } from "./helpers";

const admin = "00000000-0000-4000-8000-000000000aaa";
const query = "select public.manage_wishlist($1,$2,$3) r";
const run = (input: object) => one(query, [admin, IDS.event, input]);
type Settings = {
  revision: string;
  core: boolean;
  matching: boolean;
  notices: boolean;
  delivery: boolean;
  members: { id: string; name: string }[];
  pilot: string[];
  labels: { id: string; label: string; prints: string[] }[];
  prints: { id: string; name: string; collection: string | null; setName: string | null }[];
};
const read = () => one<Settings>(query, [admin, IDS.event, { action: "read" }]);
const edit = async (command: object) => run({ ...command, revision: (await read()).revision });
const toggle = (feature: string, enabled = true) => edit({ action: "switch", feature, enabled });
const choose = async () => edit({ action: "pilot", members: (await read()).members });
const off = { core: false, matching: false, notices: false, delivery: false };
beforeEach(async () => {
  await seedEvent();
  await sql("insert into auth.users(id) values ($1) on conflict do nothing", [admin]);
  await sql("insert into public.admin_accounts(user_id) values ($1) on conflict do nothing", [
    admin,
  ]);
  await sql("truncate wishlist.approval cascade");
  await sql(
    "update wishlist.rollout set core=false, matching=false, notices=false, delivery=false,pilot='{}' where singleton",
  );
  await claim(IDS.alice);
  await claim(IDS.outsider);
});
afterAll(async () => {
  await sql("delete from public.admin_accounts where user_id=$1", [admin]);
  await sql("delete from auth.users where id=$1", [admin]);
  await sql("truncate wishlist.approval cascade");
  await sql(
    "update wishlist.rollout set core=false,matching=false,notices=false,delivery=false,pilot='{}' where singleton",
  );
  await closeDb();
});

it("only the service role with a current named admin and active event can manage features", async () => {
  const args = [admin, IDS.event, { action: "read" }];
  for (const role of ["anon", "authenticated"] as const)
    expect(await isDenied(role, query, args)).toBe(true);
  expect(await isDenied("service_role", "select wishlist.management_state()")).toBe(true);
  const [{ r }] = await asRole<{ r: Settings }>("service_role", query, args);
  expect(r).toMatchObject({ ...off, pilot: [], installed: true, trade: true });
  expect(r.members.map((m) => m.id)).toEqual([IDS.alice, IDS.outsider]);
  expect(await one(query, [admin, IDS.bob, { action: "read" }])).toBeNull();
  await sql("delete from public.admin_accounts where user_id=$1", [admin]);
  expect(await run({ action: "stop" })).toBeNull();
  expect(await run({ action: "read" })).toBeNull();
});

it("blocks empty pilot, hidden Trade and delivery, serializes enables, cascades disabling", async () => {
  expect(await toggle("core")).toEqual({ error: "blocked" });
  expect(await edit({ action: "pilot", members: [{ id: IDS.bob, name: "Bob" }] })).toEqual({
    error: "stale",
  });
  expect(await choose()).toEqual({ ok: true });
  expect(await toggle("matching")).toEqual({ error: "blocked" });
  await sql("update public.events set nav_hidden=array['trade'] where active");
  expect(await toggle("core")).toEqual({ error: "blocked" });
  await sql("update public.events set nav_hidden='{}' where active");
  const args = [
    admin,
    IDS.event,
    { action: "switch", feature: "core", enabled: true, revision: (await read()).revision },
  ];
  const results = await together([query, args], [query, args]);
  expect(results).toContainEqual({ ok: true });
  expect(results).toContainEqual({ error: "stale" });
  expect(await toggle("notices")).toEqual({ error: "blocked" });
  expect(await toggle("matching")).toEqual({ ok: true });
  expect(await toggle("notices")).toEqual({ ok: true });
  expect(await toggle("delivery")).toEqual({ error: "blocked" });
  expect(await edit({ action: "pilot", members: [] })).toEqual({ error: "blocked" });
  await toggle("matching", false);
  expect(await read()).toMatchObject({ ...off, core: true });
  await toggle("core", false);
  expect(await read()).toMatchObject(off);
});

it("always stops even from stale tabs, cancels queued alerts and invalidates older confirmations", async () => {
  await choose();
  const stale = await read();
  await toggle("core");
  await toggle("matching");
  await toggle("notices");
  await sql("update wishlist.rollout set delivery=true where singleton");
  await sql(
    `with installs as (insert into wishlist.installations(installation,actor,consent,session_id,project,expires)
    select gen_random_uuid(),$1,gen_random_uuid(),gen_random_uuid(),'fake',now()+interval '1 hour' from generate_series(1,3) returning *)
    insert into wishlist.outbox(actor,consent,installation,session_id,project,episode,league_day,expires,status)
    select actor,consent,installation,session_id,project,gen_random_uuid(),current_date,expires,
      (array['ready','claimed','sent'])[row_number() over ()] from installs`,
    [IDS.alice],
  );
  expect(await run({ action: "stop", revision: stale.revision })).toEqual({ ok: true });
  expect(await one("select array_agg(status order by status) r from wishlist.outbox")).toEqual([
    "cancelled",
    "cancelled",
    "sent",
  ]);
  const stopped = await read();
  expect(stopped).toMatchObject(off);
  await run({ action: "stop" });
  expect(
    await run({ action: "switch", feature: "core", enabled: true, revision: stopped.revision }),
  ).toEqual({ error: "stale" });
});

it("publishes only reviewed print snapshots, distinguishes sets and search, and scopes revocation", async () => {
  await choose();
  await sql(`insert into public.secret_cards(name,art_path,weight) values ('Twin','test',0),('Twin','test',0);
    insert into public.secret_cards(name,art_path,goes_live_at) values ('Later','test',now()+interval '1 day')`);
  const prints = (await read()).prints;
  expect(prints.map((p) => p.name)).toEqual(["Twin", "Twin"]);
  const publish = { action: "publish", effect: "set", label: "Hero Art", prints };
  expect(await edit(publish)).toEqual({ ok: true });
  expect(
    await edit({
      ...publish,
      effect: "search",
      prints: prints.map((p) => ({ ...p, label: "Twin" })),
    }),
  ).toEqual({ error: "duplicate" });
  expect((await read()).labels).toHaveLength(1);
  const search = {
    action: "publish",
    effect: "search",
    prints: [{ ...prints[0], label: "Twin · First" }],
  };
  expect(await edit(search)).toEqual({ ok: true });
  const { labels, members, revision } = await read();
  expect(labels.map((l) => l.label)).toEqual(["Twin · First", "Hero Art"]);
  await edit({ action: "pilot", members: [...members].reverse() });
  expect((await read()).revision).toBe(revision);
  expect(await edit({ action: "revoke", id: labels[0].id })).toEqual({ ok: true });
  await sql("update public.secret_cards set name='New' where id=$1", [prints[0].id]);
  expect(await edit(search)).toEqual({ error: "stale" });
  await edit({ action: "pilot", members: members.slice(0, 1) });
  expect((await read()).labels).toEqual([]);
  expect(await edit({ action: "revoke", id: labels[1].id })).toEqual({ error: "stale" });
});

it("blocks activation when protection is missing but keeps the emergency stop working", async () => {
  await choose();
  await sql("alter table public.secret_card_pulls disable trigger wish_special");
  try {
    expect(await read()).toMatchObject({ installed: false });
    expect(await toggle("core")).toEqual({ error: "blocked" });
    expect(await run({ action: "stop" })).toEqual({ ok: true });
  } finally {
    await sql("alter table public.secret_card_pulls enable trigger wish_special");
  }
  expect(await read()).toMatchObject({ installed: true });
});

it("resets consent on a genuine pilot change while preserving pending offer protection", async () => {
  await choose();
  const { members } = await read();
  await sql("insert into wishlist.accounts(actor,consent) values($1,gen_random_uuid())", [
    IDS.alice,
  ]);
  await sql(
    `with deal as (
    insert into public.trade_offers(event_id,proposer_id,recipient_id) values($1,$2,$3) returning id
  ) insert into wishlist.protected(offer,kind,copy,print,giver,receiver,grade,keeper)
    select id,'secret',gen_random_uuid(),gen_random_uuid(),$2,$3,'rare','legendary' from deal`,
    [IDS.event, IDS.alice, IDS.outsider],
  );
  await edit({ action: "pilot", members: [...members].reverse() });
  expect(
    await one("select consent is not null r from wishlist.accounts where actor=$1", [IDS.alice]),
  ).toBe(true);
  await edit({ action: "pilot", members: members.slice(0, 1) });
  expect(
    await one("select consent is null r from wishlist.accounts where actor=$1", [IDS.alice]),
  ).toBe(true);
  expect(
    await one(
      "select count(*)::int r from wishlist.protected p join public.trade_offers o on p.offer=o.id where o.status='pending'",
    ),
  ).toBe(1);
});

it("rejects a reviewed collection renamed before publication", async () => {
  await choose();
  await sql("insert into public.secret_collections(id,label) values ('review-admin','First')");
  try {
    await sql(
      "insert into public.secret_cards(name,collection,art_path) values ('Pilot','review-admin','test')",
    );
    const { prints } = await read();
    expect(prints[0].setName).toBe("First");
    await sql("update public.secret_collections set label='Second' where id='review-admin'");
    expect(await edit({ action: "publish", effect: "set", label: "Series", prints })).toEqual({
      error: "stale",
    });
  } finally {
    await sql("delete from public.secret_cards where collection='review-admin'");
    await sql("delete from public.secret_collections where id='review-admin'");
  }
});
