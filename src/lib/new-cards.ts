// A pile of files on its way to becoming new secret cards: which of them are faces, and which go
// with one. Only names from the same folder of the same drop are ever put together, letter for
// letter. A depth file on the wrong card looks broken, and a film there gives away a secret.
import { openZip } from "./zip-read";

/** `place` is where it lay, zip and all: two folders can have the same name. */
export type PickedFile = { file: File; folder: string | null; place: string };

export type NewCard = PickedFile & { maps?: File; backdrop?: File; film?: File };

const EXTRA = /^(.+?)[-_]{1,2}(maps|backdrop|introduction)\.webp$/i;
const KIND = { maps: "maps", backdrop: "backdrop", introduction: "film" } as const;

const isZip = (file: File) => /\.zip$/i.test(file.name) || file.type === "application/zip";

/** The files themselves, with every zip replaced by what is in it. */
export async function unpack(files: File[]): Promise<PickedFile[]> {
  const out: PickedFile[] = [];
  for (const [nth, file] of files.entries()) {
    if (!isZip(file)) {
      out.push({ file, folder: null, place: "" });
      continue;
    }
    for (const { path, read } of await openZip(file)) {
      const parts = path.split("/");
      const name = parts.pop() ?? path;
      // Read here and not when the card is saved: on Android the zip can be gone by then.
      const bytes = await (await read()).arrayBuffer();
      const type = /\.webp$/i.test(name) ? "image/webp" : "";
      const place = [nth, ...parts].join("/");
      out.push({ file: new File([bytes], name, { type }), folder: parts.pop() ?? null, place });
    }
  }
  return out;
}

const stemOf = (name: string) => name.replace(/\.[a-z0-9]+$/i, "");

/**
 * Faces with what goes with them. `rest` is every extra whose face is not in the same drop: it
 * belongs to a card that exists already, and there is another box for those.
 */
export function sortNewCards(picked: PickedFile[]): { cards: NewCard[]; rest: File[] } {
  const keyOf = (place: string, stem: string) => `${place}/${stem}`;
  const cards: NewCard[] = [];
  const faces = new Map<string, NewCard>();
  const extras: { card: string; kind: (typeof KIND)[keyof typeof KIND]; file: File }[] = [];
  for (const { file, folder, place } of picked) {
    const [, stem = "", word = ""] = EXTRA.exec(file.name) ?? [];
    if (stem) {
      const kind = KIND[word.toLowerCase() as keyof typeof KIND];
      extras.push({ card: keyOf(place, stem), kind, file });
      continue;
    }
    const card: NewCard = { file, folder, place };
    cards.push(card);
    faces.set(keyOf(place, stemOf(file.name)), card);
  }
  const rest: File[] = [];
  for (const { card, kind, file } of extras) {
    const face = faces.get(card);
    if (!face || face[kind]) rest.push(file);
    else face[kind] = file;
  }
  return { cards, rest };
}

/**
 * The id a new card gets, worked out from its file.
 *
 * The same picture under the same name is the same card, on any phone and after any reload. So a
 * batch that broke off halfway is simply dropped again, and nobody's packs hold a card twice.
 */
export async function newCardId(file: File): Promise<string> {
  const name = new TextEncoder().encode(`${stemOf(file.name)}\0`);
  const bytes = new Uint8Array(await new Blob([name, file]).arrayBuffer());
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).slice(0, 16);
  // The two fields that say which kind of uuid this is: made from data, the way of version 8.
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x80;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/**
 * The filename becomes the card's name.
 *
 * Borrowed from card-bulk-upload's `normalize`, for a reason that matters more
 * here than it looks: the alternative is twelve rounds of pick-file, wait, type a
 * name, type a joke, tap save, on a phone, the night before the combine. That
 * does not happen — cards six through twelve never get made and the set is thin
 * from day one. "gary-the-grill.webp" arriving as "Gary The Grill" turns twenty
 * minutes of thumb work into three.
 *
 * A name with capitals and nothing between its words but spaces was typed by a person, "KJ" or
 * "Dana (Lawn Chairs)", and is kept. So is any with capitals out of a set's folder in a zip, where
 * somebody named every card on purpose and "K-Bob" is not two words.
 */
export function nameFromFile(filename: string, folder: string | null = null): string {
  const stem = stemOf(filename).trim();
  if (/[A-Z]/.test(stem) && (folder !== null || !/[-_]/.test(stem))) {
    // "(1)" is what a phone adds to a file it already has.
    return stem.replace(/\s*\(\d+\)$/, "").replace(/\s+/g, " ").slice(0, 60); // prettier-ignore
  }
  return stem
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ")
    .slice(0, 60);
}
