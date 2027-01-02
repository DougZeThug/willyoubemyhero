import { z } from "zod";
import { uuid } from "./zod-uuid";

const id = uuid();
const member = z.strictObject({ id, name: z.string() });
const print = member.extend({ collection: z.string().nullable(), setName: z.string().nullable() });
const label = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((text) => !/[\p{Cc}]/u.test(text));
const revision = id;
const switchable = z.enum(["core", "matching", "notices"]);
export type Switchable = z.infer<typeof switchable>;

export const managementCommand = z.union([
  z.strictObject({ action: z.literal("stop") }),
  z.strictObject({
    action: z.literal("switch"),
    revision,
    feature: switchable,
    enabled: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("switch"),
    revision,
    feature: z.literal("delivery"),
    enabled: z.literal(false),
  }),
  z.strictObject({ action: z.literal("pilot"), revision, members: z.array(member).max(500) }),
  z.strictObject({
    action: z.literal("publish"),
    revision,
    effect: z.literal("set"),
    label,
    prints: z.array(print).min(1).max(500),
  }),
  z.strictObject({
    action: z.literal("publish"),
    revision,
    effect: z.literal("search"),
    prints: z.array(print.extend({ label })).min(1).max(500),
  }),
  z.strictObject({ action: z.literal("revoke"), revision, id }),
]);
export type ManagementCommand = z.infer<typeof managementCommand>;

export const managementState = z.strictObject({
  revision,
  installed: z.boolean(),
  trade: z.boolean(),
  core: z.boolean(),
  matching: z.boolean(),
  notices: z.boolean(),
  delivery: z.boolean(),
  pilot: z.array(id),
  members: z.array(member),
  prints: z.array(print),
  labels: z.array(
    z.strictObject({
      id,
      label: z.string(),
      effect: z.enum(["search", "set"]),
      prints: z.array(id),
    }),
  ),
});
export type ManagementState = z.infer<typeof managementState>;
export type ManagedPrint = z.infer<typeof print>;
export const managementResult = z.union([
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({ error: z.enum(["duplicate", "blocked", "stale"]) }),
]);
