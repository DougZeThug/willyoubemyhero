// A few words or a doodle a friend left with a card, shown under it and nowhere else.
//
// Called an edition note and not a signature, because that is all the app can honestly say about
// it: a vault knows which cards somebody holds and how many of each, and not which copy of one
// was on the table when the phone went round.
//
// On this device and only there, like the Showcase (device-store.ts). No server ever sees one, so
// it cannot turn up in a trade, a price, a share or somebody else's app, and it is as easy to
// lose as anything a browser keeps. Whoever writes one is told that before they start.
//
// Keyed by whoever is holding the phone, so a handset that is passed around does not show one
// person's friends to the next. Signing in makes a guest somebody else, and their notes stay
// behind: left-behind.ts offers a copy to somebody who claimed a name as that same guest, and the
// row in the settings (device-settings.tsx) can erase what others left.
import { useCallback } from "react";
import { createDeviceStore, lookUp } from "./device-store";
import { STORAGE_KEYS } from "./storage-keys";

/** A joke, not a letter: it has to fit on a strip of paper under a card. */
export const NOTE_LENGTH = 60;

/** The sheet a doodle is drawn on, in its own units. Whole numbers of these are what is kept. */
export const PAD = { width: 600, height: 200 } as const;

/** Together about 6 KB, which leaves room for one on every card there is. */
export const MAX_STROKES = 60;
export const MAX_POINTS = 800;

/** x, y, x, y: one line of the pen, from where it went down to where it came up. */
export type Stroke = readonly number[];

export type EditionNote = { text: string } | { ink: readonly Stroke[] };

type Shelf = Record<string, EditionNote>;
type NotesRecord = { v: 1; notes: Record<string, Shelf> };

const EMPTY: NotesRecord = { v: 1, notes: {} };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function cleanText(value: string): string {
  const line = value.replace(/\s+/g, " ").trim();
  // By character and not by code unit, or a cut lands in the middle of an emoji.
  return [...line].slice(0, NOTE_LENGTH).join("").trim();
}

const onPad = (value: number, edge: number) => Math.min(edge, Math.max(0, Math.round(value)));

/** Whole numbers, on the sheet, and no more of them than are kept. */
export function cleanInk(value: unknown): Stroke[] {
  if (!Array.isArray(value)) return [];
  let left = MAX_POINTS;
  const strokes: Stroke[] = [];
  for (const stroke of value.slice(0, MAX_STROKES) as unknown[]) {
    if (!Array.isArray(stroke) || !stroke.every((n) => Number.isFinite(n))) continue;
    const points = (stroke as number[]).slice(0, Math.min(left * 2, stroke.length & ~1));
    if (points.length === 0) continue;
    left -= points.length / 2;
    strokes.push(points.map((n, i) => onPad(n, i % 2 ? PAD.height : PAD.width)));
  }
  return strokes;
}

/** What is worth keeping of a draft, or of whatever is under the key. Null for nothing. */
export function cleanNote(value: unknown): EditionNote | null {
  if (!isRecord(value)) return null;
  if (typeof value.text === "string") {
    const text = cleanText(value.text);
    return text ? { text } : null;
  }
  const ink = cleanInk(value.ink);
  return ink.length > 0 ? { ink } : null;
}

export function parseNotes(raw: string): NotesRecord {
  const parsed: unknown = JSON.parse(raw);
  // Another version is another build's business: read as empty rather than guessed at.
  if (!isRecord(parsed) || parsed.v !== 1 || !isRecord(parsed.notes)) return EMPTY;
  const notes: Record<string, Shelf> = {};
  for (const [owner, shelf] of Object.entries(parsed.notes)) {
    if (!isRecord(shelf)) continue;
    const kept = Object.entries(shelf).flatMap(([id, value]) => {
      const note = cleanNote(value);
      return note ? [[id, note] as const] : [];
    });
    if (kept.length > 0) notes[owner] = Object.fromEntries(kept);
  }
  return { v: 1, notes };
}

const store = createDeviceStore<NotesRecord>({
  key: STORAGE_KEYS.editionNotes,
  empty: EMPTY,
  parse: parseNotes,
  // The last one takes the key off the phone: erased is erased, and not an empty drawer.
  serialize: (record) => (Object.keys(record.notes).length > 0 ? JSON.stringify(record) : null),
});

/** Who a note is filed under. Somebody the phone has no name or number for yet is the phone. */
const shelfOf = (actor: string | null) => actor ?? "device";

/** One card's note, put in or taken out. An empty shelf goes with its last note. */
function withNote(owner: string, id: string, note: EditionNote | null) {
  // Off the stored value, not the render's: another tab may have written one since.
  const { [owner]: shelf = {}, ...others } = store.get().notes;
  const { [id]: _before, ...rest } = shelf;
  const mine = note ? { ...rest, [id]: note } : rest;
  store.set({
    v: 1,
    notes: Object.keys(mine).length > 0 ? { ...others, [owner]: mine } : others,
  });
}

/**
 * The note the phone itself has for a card, which is not always the one on the screen.
 *
 * By the card and not by the last write: that one may have been about another card, and a note
 * that was saved last week is not lost because today's was refused. Undefined where the phone
 * will not even say, which must not pass for a note that was erased.
 */
function noteOnPhone(owner: string, id: string): EditionNote | null | undefined {
  if (store.saved()) return store.get().notes[owner]?.[id] ?? null;
  const raw = lookUp(STORAGE_KEYS.editionNotes);
  if (raw === undefined) return undefined;
  try {
    const { notes } = parseNotes(raw ?? "null");
    return notes[owner]?.[id] ?? null;
  } catch {
    // Junk under the key holds no notes.
    return null;
  }
}

/** The same words, or the same lines. */
export const sameNote = (a: EditionNote | null, b: EditionNote | null | undefined) =>
  JSON.stringify(a) === JSON.stringify(b);

/** The path a stroke draws. A single touch is a dot, which a line of no length would not show. */
export function strokePath(stroke: Stroke): string {
  const [x = 0, y = 0, ...rest] = stroke;
  if (rest.length === 0) return `M${x} ${y}h.1`;
  let path = `M${x} ${y}L`;
  for (let i = 0; i + 1 < rest.length; i += 2) path += `${rest[i]} ${rest[i + 1]} `;
  return path.trimEnd();
}

/**
 * The note on one card, for whoever is holding the phone.
 *
 * `id` is the vault's favourite id. `keep(null)` erases. It answers whether the phone did as it was
 * told: a browser that is full or blocks storage goes on showing the new note until the page is
 * loaded again, and whoever wrote it has to hear that.
 */
export function useEditionNote(actor: string | null, id: string) {
  const record = store.useValue();
  const owner = shelfOf(actor);
  const keep = useCallback(
    (draft: EditionNote | null): boolean => {
      const note = cleanNote(draft);
      withNote(owner, id, note);
      return sameNote(note, noteOnPhone(owner, id));
    },
    [owner, id],
  );
  const note = record.notes[owner]?.[id] ?? null;
  return { note, onPhone: noteOnPhone(owner, id), keep };
}

/** Somebody's notes, by the card they are under. */
export function useNotesOf(actor: string | null): Readonly<Record<string, EditionNote>> {
  return store.useValue().notes[shelfOf(actor)] ?? NONE;
}

/** The same outside a component. True for somebody with a note on any card. */
export const hasNotes = (actor: string) => store.load().notes[actor] !== undefined;

const NONE: Shelf = {};

const countOf = (shelves: readonly Shelf[]) =>
  shelves.reduce((sum, shelf) => sum + Object.keys(shelf).length, 0);

/**
 * How many notes the phone has, for the one place that erases more than one at a time.
 *
 * `mine` and `others` apart, because they are not one decision: a phone that went round holds
 * notes of people who are not looking at this screen.
 */
export function useNotesOnPhone(actor: string | null) {
  const { notes } = store.useValue();
  const owner = shelfOf(actor);
  const mine = countOf([notes[owner] ?? NONE]);
  const others = countOf(Object.values(notes)) - mine;

  /** Gone, and handed back to whoever offers an Undo. Null when the phone would not. */
  const eraseMine = useCallback(() => {
    const { [owner]: gone = NONE, ...rest } = store.get().notes;
    if (!store.setOrStay({ v: 1, notes: rest })) return null;
    return () => {
      const now = store.get().notes;
      // What was written since stays, also on a card that had one before.
      store.set({ v: 1, notes: { ...now, [owner]: { ...gone, ...now[owner] } } });
    };
  }, [owner]);
  const eraseAll = useCallback(() => store.setOrStay(EMPTY), []);
  return { mine, others, eraseMine, eraseAll };
}

/**
 * These cards' notes, from one shelf onto another, over whatever is there. The first keeps its own.
 * False when the phone would not save them, and never for a copy without a note in it.
 */
export function copyNotes(from: string, to: string, ids: readonly string[]): boolean {
  const { notes } = store.get();
  const picked = Object.entries(notes[from] ?? NONE).filter(([id]) => ids.includes(id));
  if (picked.length === 0) return true;
  return store.set({
    v: 1,
    notes: { ...notes, [to]: { ...notes[to], ...Object.fromEntries(picked) } },
  });
}
