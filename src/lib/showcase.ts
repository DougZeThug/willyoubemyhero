// The three cards on the vault's stage.
//
// Kept on the device like every preference here (device-store.ts), and apart from the
// favourites on purpose: a favourite is a card you want to find, and these are the ones you
// want to look at. Keyed by whoever is holding the phone and by event, so a handset the
// league passes around never opens on the last person's display.
//
// Only ever ids, in vault-favourites' own spelling. What is shown is always these ids met
// with what the person holds right now, so a card traded away leaves the stage by itself and
// nothing here can put a card on it that nobody packed.
import { useCallback } from "react";
import { createDeviceStore } from "./device-store";
import { STORAGE_KEYS } from "./storage-keys";

export const SHOWCASE_SPOTS = 3;

/** As long as the line over them may be, so that it is one line on a phone. */
export const LINE_LENGTH = 36;

/** The spot at the front of the stage, which is where looking through it starts. */
export const featuredSpot = (count: number) => (count >= SHOWCASE_SPOTS ? 1 : 0);

type ShowcaseRecord = {
  v: 1;
  pins: Record<string, readonly string[]>;
  /** What their owner calls the three together. Nobody has to, and it never leaves the phone. */
  lines: Record<string, string>;
};

const EMPTY: ShowcaseRecord = { v: 1, pins: {}, lines: {} };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Unique strings, at most three. Junk under the key reads as a stage nobody has set. */
export function cleanPins(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value.filter((id): id is string => typeof id === "string");
  return [...new Set(ids)].slice(0, SHOWCASE_SPOTS);
}

/** One line of plain text, and short. Empty for a display without one. */
export function cleanLine(value: unknown): string {
  if (typeof value !== "string") return "";
  const line = value.replace(/\s+/g, " ").trim();
  // By character and not by code unit, or a cut lands in the middle of an emoji.
  return [...line].slice(0, LINE_LENGTH).join("").trim();
}

export function parseShowcase(raw: string): ShowcaseRecord {
  const parsed: unknown = JSON.parse(raw);
  // Another version is another build's business: read as empty rather than guessed at.
  if (!isRecord(parsed) || parsed.v !== 1 || !isRecord(parsed.pins)) return EMPTY;
  return {
    v: 1,
    pins: Object.fromEntries(
      Object.entries(parsed.pins)
        .filter(([, ids]) => Array.isArray(ids))
        .map(([owner, ids]) => [owner, cleanPins(ids)]),
    ),
    lines: Object.fromEntries(
      Object.entries(isRecord(parsed.lines) ? parsed.lines : {})
        .map(([owner, line]) => [owner, cleanLine(line)] as const)
        .filter(([, line]) => line),
    ),
  };
}

const store = createDeviceStore<ShowcaseRecord>({
  key: STORAGE_KEYS.showcase,
  empty: EMPTY,
  parse: parseShowcase,
  serialize: JSON.stringify,
});

export function showcaseOwner(actor: string | null, eventId: string | null): string {
  return `${actor ?? "device"}|${eventId ?? "none"}`;
}

/**
 * What stands on the stage: the chosen cards still held, or, for somebody who has never
 * chosen, the first few of what they would most likely choose. An emptied stage is a
 * choice too and stays empty.
 */
export function stagedIds(
  chosen: readonly string[] | null,
  held: ReadonlySet<string>,
  suggested: readonly string[],
): string[] {
  const from = chosen ?? suggested;
  return [...new Set(from.filter((id) => held.has(id)))].slice(0, SHOWCASE_SPOTS);
}

/**
 * The first few of `newest`, with those out of the last pack in the order its receipt has them.
 *
 * They were pulled together, and by the minute each was turned over or filed the second and the
 * third came out the other way round from the receipt somebody had just read.
 */
export function asPulled(newest: readonly string[], receipt: readonly string[] | null): string[] {
  const front = newest.slice(0, SHOWCASE_SPOTS);
  const pulled = (receipt ?? []).filter((id) => front.includes(id));
  let next = 0;
  // A card that was there before the pack keeps its spot, and theirs are dealt out again.
  return front.map((id) => (pulled.includes(id) ? (pulled[next++] ?? id) : id));
}

/**
 * What stands there as far as anybody can tell: the staged cards, and in their old places
 * the chosen ones that could not be looked up.
 */
export function pinnedIds(
  staged: readonly string[],
  chosen: readonly string[] | null,
  unread: (id: string) => boolean,
): readonly string[] {
  if (!chosen) return staged;
  const kept = chosen.filter((id) => staged.includes(id) || unread(id));
  return kept.length === staged.length ? staged : kept;
}

export function useShowcase(actor: string | null, eventId: string | null) {
  const record = store.useValue();
  const owner = showcaseOwner(actor, eventId);
  const save = useCallback(
    /**
     * `line` is left out by whoever only moves a card, and stays what it was. False when the phone
     * would not keep it: it stands until the page is loaded again, and its owner has to hear that.
     */
    (ids: readonly string[], line?: string): boolean => {
      // Off the stored value, not the render's: another tab may have set another
      // person's stage since.
      const now = store.get();
      const { [owner]: before = "", ...others } = now.lines;
      const next = line === undefined ? before : cleanLine(line);
      return store.set({
        v: 1,
        pins: { ...now.pins, [owner]: cleanPins([...ids]) },
        lines: next ? { ...others, [owner]: next } : others,
      });
    },
    [owner],
  );
  return { owner, chosen: record.pins[owner] ?? null, line: record.lines[owner] ?? "", save };
}

export type Display = { ids: readonly string[]; line: string };

export const sameDisplay = (a: Display, b: Display) =>
  a.line === b.line && a.ids.join() === b.ids.join();

/**
 * What one person has set up for one event, or null for somebody who never chose. An emptied one is
 * theirs as well, and can still have its title.
 */
export function useDisplayOf(owner: string): Display | null {
  const record = store.useValue();
  const ids = record.pins[owner];
  return ids ? { ids, line: record.lines[owner] ?? "" } : null;
}

/** Whether somebody has a display of their own on this phone, for any event, and a title over it. */
export function useHasDisplay(actor: string | null): { display: boolean; line: boolean } {
  return displayIn(store.useValue(), actor);
}

/** The same outside a component. */
export const hasDisplay = (actor: string) => displayIn(store.load(), actor).display;

function displayIn(record: ShowcaseRecord, actor: string | null) {
  const theirs = (owner: string) => owner.startsWith(`${actor ?? "device"}|`);
  return {
    display: Object.entries(record.pins).some(([owner, ids]) => theirs(owner) && ids.length > 0),
    line: Object.keys(record.lines).some(theirs),
  };
}

/** One display put in the place of another, title and all. The first keeps its own. */
export function copyDisplay(from: string, to: string): boolean {
  const { pins, lines } = store.get();
  const ids = pins[from];
  // Gone or emptied since it was offered. Nothing is not to be put in the place of what they have.
  if (!ids?.length) return true;
  const { [to]: _before, ...others } = lines;
  const line = lines[from];
  return store.set({
    v: 1,
    pins: { ...pins, [to]: ids },
    lines: line ? { ...others, [to]: line } : others,
  });
}
