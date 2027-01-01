import type { Edition } from "./card-edition";
import type { SecretTier } from "./secret-rarity";

export const MAX_PULL_SUBJECTS = 50;

/** Dates on this boundary are league dates. A null name is an anonymous pull. */
export type PullPreview = { day: string; name: string | null; count: number };
export type PullSummary = {
  eligible: boolean;
  showName: boolean;
  indicator: boolean;
  unread: boolean;
  today: string;
  latest: PullPreview | null;
  week: number;
};

export type PullCard =
  | { kind: "roster"; id: string; eventId: string; edition: Edition; count: number }
  | { kind: "secret"; id: string; name: string };
export type PullMoment = PullPreview & { key: string; seen: boolean; cards: PullCard[] };
export type PullHistory = {
  since: string;
  today: string;
  total: number;
  collectors: number;
  holders: number;
  week: number;
  highest: SecretTier | null;
  moments: PullMoment[];
  next: string | null;
};
