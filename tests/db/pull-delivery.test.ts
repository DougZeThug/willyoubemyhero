import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  asRole,
  claim,
  closeDb,
  count,
  IDS,
  isDenied,
  newClient,
  one,
  rpc,
  seedEvent,
  sql,
  together,
} from "./helpers";

const alias = `pull_${"b".repeat(64)}`;
const key = "c".repeat(64);
const subscription = "a".repeat(64);
const noon = "2027-03-14 12:00-04";
const device = (action: string, id = IDS.alice, target = alias) =>
  one<{ status: string }>(
    "SELECT public.pull_device($1,$2,$3,clock_timestamp()+interval '2160 hours',$4,$5) AS r",
    [action, key, id, target, subscription],
  );
type Job = { lease?: string; alias?: string };
const run = "SELECT pull_activity.dispatch($1,$2,$3,$4) AS r";
const step = (action: string, time = noon, lease?: string, result?: string) =>
  one<Job>(run, [action, lease, result, time]);
const when = (date: string) =>
  sql("UPDATE pull_activity.moments SET happened_at=$1 WHERE subject_id=$2", [date, IDS.alice]);
const due = async () => {
  await device("start");
  expect((await device("confirm")).status).toBe("on");
  await sql("UPDATE pull_activity.devices SET enrolled_at='2027-03-10',expires_at='2027-12-10'");
  await when("2027-03-14 11:45-04");
};

beforeEach(async () => {
  await seedEvent();
  await sql("UPDATE pull_activity.rollout SET enabled=true,since='2000-01-01' WHERE singleton");
  await claim(IDS.alice);
  await claim(IDS.bob);
  await rpc("open_pack", [IDS.bob, null, IDS.event]);
});
afterAll(async () => {
  await sql("UPDATE pull_activity.rollout SET enabled=false,since=null WHERE singleton");
  await closeDb();
});

describe("private daily push", () => {
  it("limits execution and private rows, including the deterministic clock", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      expect(await isDenied(role, "SELECT public.pull_dispatch('claim',null,null)")).toBe(true);
      expect(
        await isDenied(role, "SELECT public.pull_device('lookup',null,null,null,null,null)"),
      ).toBe(true);
    }
    for (const role of ["anon", "authenticated", "service_role"] as const) {
      expect(await isDenied(role, run, ["claim", null, null, noon])).toBe(true);
      expect(await isDenied(role, "SELECT * FROM pull_activity.devices")).toBe(true);
    }
    expect(
      await asRole("service_role", "SELECT public.pull_dispatch('claim',null,null) AS r"),
    ).toEqual([{ r: {} }]);
    expect(await count("FROM pg_publication_tables WHERE schemaname='pull_activity'")).toBe(0);
  });

  it("rejects stale aliases, unconfirmed devices and other members", async () => {
    await device("start");
    expect((await device("confirm", IDS.alice, `pull_${"d".repeat(64)}`)).status).toBe("off");
    expect((await device("confirm", IDS.bob)).status).toBe("off");
    expect(await step("claim")).toEqual({});
  });

  it("refuses lookup, reconfirmation and due delivery after enrollment expires", async () => {
    expect((await device("start")).status).toBe("pending");
    expect((await device("confirm")).status).toBe("on");
    expect((await device("lookup")).status).toBe("on");
    // Yesterday at league noon is both in the past and outside quiet hours.
    const expiredAt = await one<string>(
      `SELECT (((clock_timestamp() AT TIME ZONE 'America/New_York')::date - 1 + time '12:00')
        AT TIME ZONE 'America/New_York')::text AS r`,
    );
    const expired = await sql(
      `UPDATE pull_activity.devices
          SET enrolled_at=$2::timestamptz - interval '2 hours', expires_at=$2
        WHERE alias=$1 AND enrolled_at IS NOT NULL RETURNING alias`,
      [alias, expiredAt],
    );
    expect(expired).toEqual([{ alias }]);
    expect((await device("lookup")).status).toBe("off");
    expect((await device("confirm")).status).toBe("off");
    await sql(
      "UPDATE pull_activity.moments SET happened_at=$1::timestamptz - interval '1 hour' WHERE subject_id=$2",
      [expiredAt, IDS.alice],
    );
    expect(
      await count("FROM pull_activity.visible_slots WHERE subject_id=$1 AND NOT seen", [IDS.alice]),
    ).toBe(1);
    expect(await step("claim", expiredAt)).toEqual({});
    expect(await count("FROM pull_activity.deliveries")).toBe(0);
  });

  it.each(["account", "code"])(
    "serializes a pending start with %s rotation and rejects its stale session",
    async (kind) => {
      const expiry = await one<string>(
        "SELECT (clock_timestamp()+interval '2160 hours')::text AS r",
      );
      const request = "SELECT public.pull_device('start',$1,$2,$3,$4,$5) AS r";
      const args = [key, IDS.alice, expiry, alias, subscription];
      const [rotation, phone] = await Promise.all([newClient(), newClient()]);
      try {
        await rotation.query("BEGIN");
        await rotation.query(
          kind === "account"
            ? "INSERT INTO public.account_identities(user_id,participant_id) VALUES(gen_random_uuid(),$1)"
            : "UPDATE public.member_codes SET created_at=clock_timestamp() WHERE participant_id=$1",
          [IDS.alice],
        );
        // No existing binding or shared device row can accidentally serialize the requests.
        await phone.query("SET lock_timeout='150ms'");
        await expect(phone.query(request, args)).rejects.toMatchObject({ code: "55P03" });
        await rotation.query("COMMIT");
        expect(await one(request, args)).toEqual({ status: "unavailable" });
        expect(await count("FROM pull_activity.devices")).toBe(0);
        expect((await device("start")).status).toBe("pending");
      } finally {
        await Promise.all([rotation.end(), phone.end()]);
      }
    },
  );

  it("waits fifteen minutes, freezes one digest under a race, fences dead leases and never recycles an uncertain attempt", async () => {
    await due();
    expect(await step("claim", "2027-03-14 11:59:59-04")).toEqual({});
    const calls: [string, unknown[]] = [run, ["claim", null, null, noon]];
    const jobs = await together<Job>(calls, calls);
    expect(jobs.filter((j) => j.lease)).toHaveLength(1);
    const later = "2027-03-14 12:03-04";
    const recovered = await step("claim", later);
    expect(recovered.alias).toBe(alias);
    expect(await step("prepare", later, jobs.find((j) => j.lease)?.lease)).toEqual({});
    expect(await step("prepare", later, recovered.lease)).toEqual({ alias });
    expect(await step("prepare", later, recovered.lease)).toEqual({});
    expect(await step("claim", "2027-03-14 12:20-04")).toEqual({});
    await when("2027-03-14 12:22-04");
    expect(await step("claim", "2027-03-14 12:50-04")).toEqual({});
    expect(await count("FROM pull_activity.digests")).toBe(1);
  });

  it("defers a grace period crossing 9 pm through spring-forward, skips stale and pre-enrollment activity", async () => {
    await due();
    await when("2027-03-13 20:46-05");
    for (const at of [
      "2027-03-13 20:59-05",
      "2027-03-13 21:01-05",
      "2027-03-14 00:01-05",
      "2027-03-14 08:59-04",
    ]) {
      expect(await step("claim", at)).toEqual({});
    }
    const morning = "2027-03-14 09:00-04";
    await when("2027-03-13 07:00-05");
    expect(await step("claim", morning)).toEqual({});
    await when("2027-03-13 20:46-05");
    await sql("UPDATE pull_activity.devices SET enrolled_at='2027-03-14 08:00-04'");
    expect(await step("claim", morning)).toEqual({});
    await sql("UPDATE pull_activity.devices SET enrolled_at='2027-03-13 08:00-05'");
    expect((await step("claim", morning)).alias).toBe(alias);
    expect(await step("claim", "2027-03-15 09:00-04")).toEqual({});
  });

  it.each(["read", "logout", "code", "retire", "provider", "kill"])(
    "suppresses pending work after %s",
    async (reason) => {
      await due();
      const { lease } = await step("claim");
      expect(lease).toBeTruthy();
      if (reason === "read") await sql("UPDATE pull_activity.moments SET seen=true");
      if (reason === "logout") await device("revoke");
      if (reason === "code") await sql("UPDATE public.member_codes SET created_at=now()");
      if (reason === "retire")
        await sql("UPDATE public.participants SET active=false WHERE id=$1", [IDS.alice]);
      if (reason === "provider") await step("finish", noon, lease, "revoked");
      if (reason === "kill")
        await sql("UPDATE pull_activity.rollout SET enabled=false WHERE singleton");
      expect(await step("prepare", noon, lease)).toEqual({});
    },
  );

  it("invalidates a binding when an account takes or changes the member identity", async () => {
    await due();
    const { lease } = await step("claim");
    expect(lease).toBeTruthy();
    await sql(
      "INSERT INTO public.account_identities(user_id,participant_id) VALUES(gen_random_uuid(),$1)",
      [IDS.alice],
    );
    expect(await step("prepare", noon, lease)).toEqual({});
    expect(await count("FROM pull_activity.devices")).toBe(0);
    await device("start");
    expect((await device("confirm")).status).toBe("on");
    await sql("UPDATE public.account_identities SET participant_id=$1 WHERE participant_id=$2", [
      IDS.bob,
      IDS.alice,
    ]);
    expect(await count("FROM pull_activity.devices")).toBe(0);
  });
  it("shares a single digest between phones and bounds known non-delivery retries", async () => {
    await due();
    await sql(`INSERT INTO pull_activity.devices
     SELECT repeat('e',64),subject_id,'pull_'||repeat('f',64),repeat('1',64),requested_at,enrolled_at,expires_at FROM pull_activity.devices`);
    const firstPhone = await step("claim");
    const secondPhone = await step("claim");
    expect(firstPhone.alias).not.toBe(secondPhone.alias);
    expect(await count("FROM pull_activity.digests")).toBe(1);
    await step("prepare", noon, secondPhone.lease);
    await step("finish", noon, secondPhone.lease, "accepted");
    await step("prepare", noon, firstPhone.lease);
    await step("finish", noon, firstPhone.lease, "limited");
    expect(await step("claim", "2027-03-14 12:04-04")).toEqual({});
    for (const at of ["2027-03-14 12:05-04", "2027-03-14 12:25-04"]) {
      const retry = await step("claim", at);
      expect(retry.alias).toBe(firstPhone.alias);
      await step("prepare", at, retry.lease);
      await step("finish", at, retry.lease, "limited");
    }
    expect(await step("claim", "2027-03-14 13:00-04")).toEqual({});
  });
});
