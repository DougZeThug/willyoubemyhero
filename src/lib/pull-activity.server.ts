import { z } from "zod";
import { adminDb } from "./admin-db.server";
import { toEdition } from "./card-edition";
import type { PullCard, PullHistory, PullSummary } from "./pull-activity";
import { sqlNull } from "./rpc-null";
import { isSecretTier } from "./secret-rarity";
import { secretFaces, viewerSecretCardIds } from "./secret-visibility.server";
import { uuid } from "./zod-uuid";

// Whitelist every field before returning anything. A broken read must not turn
// into an anonymous pull, an empty receipt or a false "all caught up".
const count = z.number().int().nonnegative();
const date = z.iso.date();
const preview = z.object({ day: date, name: z.string().nullable(), count: count.positive() });
const summary = z.object({
  eligible: z.boolean(),
  showName: z.boolean(),
  indicator: z.boolean(),
  unread: z.boolean(),
  today: date,
  latest: preview.nullable(),
  week: count,
});
const rawCard = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("roster"),
    id: uuid(),
    eventId: uuid(),
    edition: z.string(),
    count: count.positive(),
  }),
  z.object({ kind: z.literal("secret"), id: uuid() }),
]);
const history = z.object({
  since: date,
  today: date,
  total: count,
  collectors: count,
  holders: count,
  week: count,
  best: z.object({ id: uuid(), tier: z.string() }).nullable(),
  moments: z
    .array(preview.extend({ key: uuid(), seen: z.boolean(), cards: z.array(rawCard) }))
    .max(3),
  next: uuid().nullable(),
});
const subjects = z.object({
  people: z.array(z.object({ id: uuid(), name: z.string(), collector: z.boolean() })),
  links: z.array(z.object({ cardId: uuid(), subjectId: uuid(), generation: uuid() })),
});

export async function readSummary(me: string): Promise<PullSummary | null> {
  const db = await adminDb();
  const { data, error } = await db.rpc("pull_summary", { _me: me });
  if (error) throw new Error("Could not read your pull activity");
  const value = summary.nullable().safeParse(data);
  if (!value.success) throw new Error("Could not read your pull activity");
  return value.data;
}

async function ownedFaces(me: string, page: z.infer<typeof history>) {
  const ids = new Set<string>();
  for (const m of page.moments) for (const c of m.cards) if (c.kind === "secret") ids.add(c.id);
  if (page.best) ids.add(page.best.id);
  if (!ids.size) return new Map<string, string>();
  // Pending offers can authorize art for a trading screen. This surface needs
  // current ownership even if the same card also happens to be in an offer.
  const owned = await viewerSecretCardIds(me, { strict: true, cardIds: [...ids] });
  const faces = await secretFaces(ids, {
    strict: true,
    shown: (id) => owned.has(id),
    nameUnshown: false,
  });
  const shown = new Map<string, string>();
  for (const [id, face] of faces) {
    if (owned.has(id) && face.known && face.artUrl) shown.set(id, face.name);
  }
  return shown;
}

type Anchor = { cursor?: string; head?: string; one?: string };
export async function readHistory(
  me: string,
  { cursor, head, one }: Anchor,
): Promise<PullHistory | null> {
  const db = await adminDb();
  const { data, error } = await db.rpc("pull_history", {
    _me: me,
    _cursor: sqlNull(cursor ?? null),
    _head: sqlNull(head ?? null),
    _one: sqlNull(one ?? null),
  });
  if (error) throw new Error("Could not read your pull history");
  if (data === null) return null;
  const value = history.safeParse(data);
  if (!value.success) throw new Error("Could not read your pull history");
  const { best, moments, ...counts } = value.data;
  const allowed = await ownedFaces(me, value.data);
  function own(card: z.infer<typeof rawCard>): PullCard[] {
    if (card.kind === "roster") return [{ ...card, edition: toEdition(card.edition) }];
    const name = allowed.get(card.id);
    return name ? [{ ...card, name }] : [];
  }
  return {
    ...counts,
    highest: best && allowed.has(best.id) && isSecretTier(best.tier) ? best.tier : null,
    moments: moments.map(({ cards, ...story }) => ({ ...story, cards: cards.flatMap(own) })),
  };
}

export async function changePulls(
  me: string,
  action: "seen" | "invite" | "showName" | "indicator",
  value: boolean | null,
  keys: string[] = [],
) {
  const db = await adminDb();
  const { data, error } = await db.rpc("pull_change", {
    _me: me,
    _action: action,
    _value: sqlNull(value),
    _receipts: keys,
  });
  if (error || (action !== "invite" && !data)) throw new Error("Could not save pull settings");
  return data === true;
}

export async function readSubjects() {
  const db = await adminDb();
  const { data, error } = await db.rpc("pull_subjects");
  const value = subjects.safeParse(data);
  if (error || !value.success) throw new Error("Could not load featured people");
  return value.data;
}

export async function linkSubjects(data: {
  cardId: string;
  ids: string[];
  expected: string[];
  approved: boolean;
}) {
  const db = await adminDb();
  const { data: ok, error } = await db.rpc("pull_link", {
    _card: data.cardId,
    _ids: [...new Set(data.ids)],
    _expected: data.expected,
    _approved: data.approved,
  });
  if (error || !ok)
    throw new Error(
      "Check the card is public and the people are still verified. Refresh before trying again.",
    );
}
