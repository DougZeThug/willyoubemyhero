import { z } from "zod";
import { uuid } from "./zod-uuid";

const key = uuid();
const scope = key;
const choice = z.object({ label: z.string(), key });
const item = choice.extend({
  kind: z.enum(["exact", "set", "broad"]),
  version: key,
  roster: key.nullable(),
});
const side = z
  .array(
    z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("secret"), secretPullId: key }),
      z.strictObject({ kind: z.literal("roster"), cardCopyId: key }),
    ]),
  )
  .min(1)
  .max(4);
export const wishInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("read") }),
  z.strictObject({
    action: z.literal("search"),
    scope,
    mode: z.enum(["card", "set"]),
    text: z.string().max(80),
    cursor: key.optional(),
    roster: key.optional(),
    collection: z.string().max(120).optional(),
  }),
  z
    .strictObject({
      action: z.literal("source"),
      scope,
      offer: key.optional(),
      partner: key.optional(),
      pull: key,
    })
    .refine((v) => Boolean(v.partner) !== Boolean(v.offer)),
  z.strictObject({
    action: z.literal("shortcuts"),
    scope,
    targets: z
      .array(
        z.union([
          z.strictObject({ collection: z.string().min(1).max(120) }),
          z.strictObject({ offer: key, pull: key }),
          z.strictObject({ partner: key, pull: key }),
        ]),
      )
      .min(1)
      .max(24),
  }),
  z.strictObject({ action: z.literal("add"), scope, key }),
  z.strictObject({ action: z.literal("surprise"), scope }),
  z.strictObject({ action: z.literal("remove"), scope, key, version: key }),
  z.strictObject({ action: z.literal("private"), scope }),
  z.strictObject({ action: z.literal("join"), scope }),
  z.strictObject({
    action: z.literal("matches"),
    scope,
    cursor: key.optional(),
    focus: key.optional(),
    wish: key.optional(),
  }),
  z.strictObject({ action: z.literal("review"), scope, key, give: side, want: side }),
  z.strictObject({ action: z.literal("prepare"), scope, key }),
  z.strictObject({ action: z.literal("outcome"), scope, key }),
  z.strictObject({ action: z.literal("hide"), scope, key }),
  z.strictObject({ action: z.literal("undo"), scope, key }),
  z.strictObject({ action: z.literal("seen"), scope, key }),
  z.strictObject({ action: z.literal("receipt"), scope, day: z.iso.date(), key: key.optional() }),
  z.strictObject({
    action: z.literal("send"),
    scope,
    key,
    reviewed: z.array(z.string().max(120)).min(2).max(8),
    recipientId: key,
    give: side,
    want: side,
  }),
]);
const lead = z.object({
  key,
  name: z.string(),
  give: z.string().nullable(),
  get: z.string().nullable(),
  exact: z.boolean(),
  notice: key.nullable(),
});
const stake = z.object({
  copy: key,
  kind: z.enum(["secret", "roster"]),
  grade: z.string(),
  label: z.string(),
  held: z.number().optional(),
  keep: z.string().optional(),
});
const state = z.object({
  scope,
  live: z.boolean(),
  available: z.boolean(),
  joined: z.boolean(),
  items: z.array(item).max(8),
  fresh: z.boolean().optional(),
  detail: z.string().optional(),
  pending: z.boolean().optional(),
});
export const wishOutput = {
  read: state,
  add: state,
  surprise: state,
  remove: state,
  private: state,
  join: state,
  search: z.object({ choices: z.array(choice).max(12), cursor: key.nullable() }),
  source: choice,
  shortcuts: z.array(choice.extend({ saved: z.literal(true).optional() }).nullable()).max(24),
  matches: z.object({ leads: z.array(lead).max(3), cursor: key.nullable() }),
  review: z.object({ last: z.array(key).max(8) }),
  prepare: z.object({
    recipientId: key,
    name: z.string(),
    give: stake.nullable(),
    want: stake.nullable(),
  }),
  hide: z.object({ key }),
  undo: z.object({ ok: z.boolean() }),
  seen: z.object({ ok: z.boolean() }),
  receipt: z.object({
    key,
    slot: z.number().int().nonnegative().optional(),
    count: z.number().int().positive().optional(),
    focus: key.optional(),
  }),
  outcome: z.object({
    offerId: key.nullable(),
    replacement: key.optional(),
    unknown: z.literal(true).optional(),
  }),
  send: z.object({ offerId: key, retry: z.boolean() }).or(z.object({ open: z.literal(true) })),
};
export type WishInput = z.infer<typeof wishInput>;
export type WishOutput = { [K in keyof typeof wishOutput]: z.infer<(typeof wishOutput)[K]> };
export type WishState = WishOutput["read"];
export type Lead = z.infer<typeof lead>;
