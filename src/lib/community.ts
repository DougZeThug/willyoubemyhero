import { z } from "zod";
import { uuid } from "./zod-uuid";

const choice = z.enum(["cheer", "frame", "sign"]);
const kind = z.enum(["set", "mythic", "legendary", "hero", "trade"]);
const count = z.number().int().nonnegative().max(2147483647);
const version = count;
const key = uuid();

export const communityInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("summary") }),
  z.strictObject({ action: z.literal("list"), head: key.optional(), cursor: key.optional() }),
  z.strictObject({ action: z.literal("preview"), day: z.iso.date() }),
  z.strictObject({ action: z.literal("post"), token: key }),
  z.strictObject({ action: z.literal("remove"), key }),
  z.strictObject({ action: z.literal("react"), key, choice: choice.nullable(), version }),
  z.strictObject({ action: z.literal("sharing") }),
  z.strictObject({ action: z.literal("save"), value: z.boolean(), version }),
  z.strictObject({ action: z.literal("withdraw") }),
]);

const headline = z.string().min(1);
const story = z.object({
  key,
  kind,
  headline,
  day: z.iso.date(),
  mine: z.boolean(),
  reaction: z
    .object({ cheer: count, frame: count, sign: count, choice: choice.nullable(), version })
    .nullable(),
});
const sharing = z.object({
  enabled: z.boolean(),
  trades: z.boolean(),
  optedIn: z.boolean(),
  version,
  stories: z.array(story),
});
const ok = z.object({ ok: z.literal(true) });

// Strip every unrecognised field, including inside totals and pages. Each
// action has a single response shape. Null always means unavailable.
export const communityOutput = {
  summary: z.object({
    enabled: z.boolean(),
    trades: z.boolean(),
    reactions: z.boolean(),
    privacy: z.boolean(),
    scope: key,
    detail: headline.nullable(),
    key: key.nullable(),
  }),
  list: z.object({
    today: z.iso.date(),
    stories: z.array(story).max(12),
    next: key.nullable(),
    head: key.nullable(),
    newer: z.boolean(),
  }),
  preview: z
    .object({ token: key.nullable(), kind, headline, posted: key.nullable() })
    .refine((p) => Boolean(p.token) !== Boolean(p.posted)),
  post: story,
  remove: ok,
  react: story,
  sharing,
  save: sharing,
  withdraw: ok,
};
export type CommunityInput = z.infer<typeof communityInput>;
export type CommunityOutput = {
  [K in keyof typeof communityOutput]: z.infer<(typeof communityOutput)[K]>;
};
export type Story = CommunityOutput["post"];
export type Kind = Story["kind"];
export type Choice = z.infer<typeof choice>;
export type Summary = CommunityOutput["summary"];
export type Preview = CommunityOutput["preview"];
export type Page = CommunityOutput["list"];
export type Sharing = CommunityOutput["sharing"];
