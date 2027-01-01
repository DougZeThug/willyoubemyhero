import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireLeagueAdmin } from "./league-admin.server";
import { noStore } from "./no-store.server";
import { MAX_PULL_SUBJECTS } from "./pull-activity";
import {
  changePulls,
  linkSubjects,
  readHistory,
  readSubjects,
  readSummary,
} from "./pull-activity.server";
import { requireMember } from "./require-auth.server";
import { uuid } from "./zod-uuid";

// POST keeps opaque receipts out of URLs, server logs and offline GET caches.
export const getPullSummary = createServerFn({ method: "POST" }).handler(async () => {
  const me = await requireMember();
  noStore();
  return readSummary(me);
});
export const getPullHistory = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.strictObject({ cursor: uuid().optional(), head: uuid().optional() }).parse(input),
  )
  .handler(async ({ data }) => {
    const me = await requireMember();
    noStore();
    const page = await readHistory(me, data);
    if (!page) throw new Error("Pull history unavailable");
    return page;
  });

export const getPullMoment = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.strictObject({ key: uuid() }).parse(input))
  .handler(async ({ data }) => {
    const me = await requireMember();
    noStore();
    const page = await readHistory(me, { one: data.key });
    return page?.moments.find((m) => m.key === data.key) ?? null;
  });

export const acknowledgePulls = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.strictObject({ keys: z.array(uuid()).min(1).max(30) }).parse(input),
  )
  .handler(async ({ data }) => {
    const me = await requireMember();
    noStore();
    await changePulls(me, "seen", null, data.keys);
    return { ok: true as const };
  });

export const savePullPreference = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.strictObject({ key: z.enum(["showName", "indicator"]), value: z.boolean() }).parse(input),
  )
  .handler(async ({ data }) => {
    const me = await requireMember();
    noStore();
    await changePulls(me, data.key, data.value);
    return { ok: true as const };
  });
export const takePullInvitation = createServerFn({ method: "POST" }).handler(async () => {
  const me = await requireMember();
  noStore();
  return { show: await changePulls(me, "invite", null) };
});

export const getPullSubjects = createServerFn({ method: "POST" }).handler(async () => {
  await requireLeagueAdmin();
  noStore();
  return readSubjects();
});
export const savePullSubjects = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .strictObject({
        cardId: uuid(),
        ids: z.array(uuid()).max(MAX_PULL_SUBJECTS),
        expected: z.array(uuid()).max(MAX_PULL_SUBJECTS),
        approved: z.boolean(),
      })
      .refine((v) => !v.ids.length || v.approved)
      .parse(input),
  )
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    noStore();
    await linkSubjects(data);
    return { ok: true as const };
  });
