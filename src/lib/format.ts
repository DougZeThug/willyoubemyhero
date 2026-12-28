import { nth } from "./utils";
export function formatTime(ms: number | null | undefined): string {
  // Non-finite rather than just NaN: analytics reduces a field of null times
  // with Math.min(...) and hands the resulting Infinity straight to here, which
  // used to print "NaN.NaN" across the whole personal-bests list.
  if (ms == null || !Number.isFinite(ms)) return "—";
  // Integer maths all the way down. Deriving the hundredths from a float
  // remainder printed 101_320 ms as 1:41.31, because 101.32 - 101 lands on
  // 0.3199999999999932 — which reads to a commissioner as "my edit did not
  // save" right after they typed 1:41.32.
  const sign = ms < 0 ? "-" : "";
  const totalHundredths = Math.floor(Math.abs(ms) / 10);
  const hundredths = totalHundredths % 100;
  const totalSec = (totalHundredths - hundredths) / 100;
  const wholeSec = totalSec % 60;
  const minutes = (totalSec - wholeSec) / 60;
  const pad = (n: number, w = 2) => n.toString().padStart(w, "0");
  if (minutes > 0) {
    return `${sign}${minutes}:${pad(wholeSec)}.${pad(hundredths)}`;
  }
  return `${sign}${pad(wholeSec)}.${pad(hundredths)}`;
}

/**
 * The inverse of `formatTime`, for the commissioner typing a correction.
 *
 * Accepts what people actually type on a phone: `1:23.45`, `83.45`, `83`,
 * `1:23`. The station boxes open a numeric keypad with no `:` key, so the
 * dotted `1.23.45` form is accepted as minute.second.fraction too, and a
 * colon-less seconds value may run past 99 (`138.25` is 2:18.25). Returns null
 * for anything it cannot read, so the caller can keep the field red rather
 * than silently writing a zero into a saved result.
 */
export function parseTime(input: string): number | null {
  const s = input.trim();
  if (!s) return null;
  // Dotted minutes form first: two dots can only mean m.ss.hh.
  const dotted = /^(\d+)\.(\d{1,2})\.(\d{1,3})$/.exec(s);
  if (dotted) {
    const minutes = Number(dotted[1]);
    const seconds = Number(`${dotted[2]}.${dotted[3]}`);
    if (seconds >= 60) return null;
    return Math.round((minutes * 60 + seconds) * 1000);
  }
  const m = /^(?:(\d+):)?(\d{1,6}(?:\.\d{1,3})?)$/.exec(s);
  if (!m) return null;
  const minutes = m[1] ? Number(m[1]) : 0;
  const seconds = Number(m[2]);
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return null;
  // Only an explicit minutes part caps the seconds; a bare value like 138.25 is
  // deliberately allowed to run over a minute.
  if (m[1] && seconds >= 60) return null;
  return Math.round((minutes * 60 + seconds) * 1000);
}

/**
 * The hundredth grid every typed time lands on. `parseTime` keeps up to three
 * decimals but the boxes only carry two, and `official_time_ms` (what standings
 * and records sort on) is the sum of the course time and the penalties, so
 * anything a typed value contributes has to land here or a 5ms stray survives
 * into a ranking that `formatTime` then displays as a tie.
 */
export function snapMs(ms: number): number {
  return Math.round(ms / 10) * 10;
}

/** `parseTime` onto the hundredth grid. Blank and unreadable are both null. */
export function parseGridTime(input: string): number | null {
  const ms = parseTime(input);
  return ms == null ? null : snapMs(ms);
}

/**
 * A stored time as a time box shows it: blank for null.
 *
 * Snapped rather than truncated: opening a result and saving it untouched would
 * otherwise shave time off every leg with a stray millisecond.
 */
export function timeField(ms: number | null | undefined): string {
  if (ms == null) return "";
  return formatTime(snapMs(ms)).replace("—", "");
}

export function initialsOf(name: string): string {
  // Trim first: splitting " Doug Weidensaul" on whitespace leads with an empty
  // string, which eats one of the two slots and renders a single initial.
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

// Deterministic hue from a string for participant avatar background.
export function hueOf(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return h % 360;
}

// Unbiased Fisher-Yates.
export function shuffle<T>(arr: readonly T[], rng: () => number = Math.random): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [nth(a, j), nth(a, i)];
  }
  return a;
}

// Seeded RNG (mulberry32) — deterministic replay of a shuffle from a seed.
export function seededRng(seed: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function newSeed(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/**
 * The idempotency key behind every `onConflict: "client_key"` upsert — a run,
 * its splits, its penalties, a card grant — and the device id itself.
 *
 * No fallback for a missing `globalThis.crypto`. There used to be one, and it
 * was worse than nothing: it filled the buffer with
 * `a.map(() => (Math.random() * 256) | 0)`, and `map` on a typed array returns
 * a NEW array rather than writing through the one it was handed, so the bytes
 * stayed zero and every caller on every device got the same key. Colliding
 * silently on the one value whose whole job is to be unique is the failure this
 * function cannot be allowed to have, and a browser, workerd or node without
 * `crypto.getRandomValues` is a misconfiguration worth hearing about.
 */
export function newClientKey(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A stored day, as a player reads it: "2026-07-28" becomes "28 Jul".
 *
 * Split on the string rather than going through Date. `new Date("2026-07-28")`
 * is UTC midnight, and formatting that anywhere west of Greenwich renders the
 * day BEFORE the one in the database — a secret pulled on the 28th would read
 * "27 Jul" to everybody in the league, which is where this is shown.
 *
 * Rendering only. The raw string stays the sort key (collection-trophies.ts
 * orders trophies with localeCompare on it), so nothing here may be written
 * back.
 */
export function formatDay(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return "—";
  const month = MONTHS[Number(m[2]) - 1];
  // A well-formed shape with a nonsense month (13, 00) still has to say
  // something rather than "28 undefined".
  if (!month) return "—";
  return `${Number(m[3])} ${month}`;
}

/** "1 Jan 2027": a day somebody may read a year later. */
export function formatFullDay(iso: string | null | undefined): string {
  const day = formatDay(iso);
  return day === "—" ? day : `${day} ${iso?.slice(0, 4)}`;
}

/** "1 station", "2 stations". Regular plurals only: add an argument the day a noun needs one. */
export function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/** "just now", "5 min ago", "3 h ago", then the day. */
export function timeAgo(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : formatDay(iso);
}

/** "a", "a and b", "a, b and c" */
export const listed = (parts: readonly string[]) =>
  parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
