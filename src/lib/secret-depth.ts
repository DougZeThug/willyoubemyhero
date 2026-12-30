// The commissioner's round trip for what goes with a card: every card's art out as one zip,
// and the finished depth pairs and introductions back in. Its own module for the reason
// secret-set-edit.ts gives: only one admin panel reads it, and no player should download it.
import { exportName, readExportName, type ExportedKind, type LayerKind } from "./art-export";
import { imageTypeOf } from "./image-encode";
import { MAX_INTRO_BYTES, MAX_INTRO_MB, MAX_LAYER_BYTES, MAX_LAYER_MB } from "./media";
import { storeZip } from "./zip-store";

export type ArtFile = {
  id: string;
  name: string;
  version: string;
  ext: string;
  url: string | null;
};

/** Why something was left out. Two cards can share a name, so the text is not a key. */
export type Problem = { key: string; text: string };

/** Enough to keep a phone's connection busy without holding a whole set open at once. */
const FETCHES_AT_ONCE = 4;

async function fetchArt(file: ArtFile): Promise<Blob | null> {
  if (!file.url) return null;
  try {
    const answer = await fetch(file.url);
    return answer.ok ? await answer.blob() : null;
  } catch {
    return null;
  }
}

/** Fetch every picture into one zip. `failed` is the cards that are not in it. */
export async function zipArt(
  files: ArtFile[],
  onProgress: (done: number) => void,
): Promise<{ zip: Blob | null; saved: number; failed: Problem[] }> {
  const got: (Blob | null)[] = files.map(() => null);
  const queue = files.map((file, index) => ({ file, index }));
  let done = 0;
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      got[next.index] = await fetchArt(next.file);
      done += 1;
      onProgress(done);
    }
  };
  await Promise.all(Array.from({ length: FETCHES_AT_ONCE }, worker));

  const entries = files.flatMap((file, index) => {
    const blob = got[index];
    return blob ? [{ name: exportName(file), blob }] : [];
  });
  return {
    zip: entries.length > 0 ? await storeZip(entries) : null,
    saved: entries.length,
    failed: files
      .filter((_, index) => !got[index])
      .map((file) => ({ key: file.id, text: `${file.name}: could not be downloaded` })),
  };
}

type CardOf = { id: string; name: string; version: string };
export type DepthPair = CardOf & Record<LayerKind, File>;
export type IntroUpload = CardOf & { film: File };
/** Other art for a card, and everything that was made from it. */
export type Replacement = DepthPair & IntroUpload & { art: File };

const LABEL: Record<LayerKind, string> = { maps: "depth map", backdrop: "backdrop" };

/** What is wrong with one file by itself, or null. */
function fileProblem({ file, kind }: Part): string | null {
  if (imageTypeOf(file) !== "image/webp") return `${file.name} has to be a WebP file`;
  const [bytes, mb] =
    kind === "intro" ? [MAX_INTRO_BYTES, MAX_INTRO_MB] : [MAX_LAYER_BYTES, MAX_LAYER_MB];
  return file.size > bytes ? `${file.name} is over ${mb} MB` : null;
}

type Part = { file: File; version: string; kind: NonNullable<ExportedKind> };

/** The pair one card's files make, or why they make none. */
function pairUp(card: { id: string; name: string }, halves: Part[]): DepthPair | string {
  const bad = halves.flatMap((half) => fileProblem(half) ?? []);
  if (bad.length > 0) return `${card.name}: ${bad.join(", ")}`;
  const [maps, ...moreMaps] = halves.filter((half) => half.kind === "maps");
  const [backdrop, ...moreBackdrops] = halves.filter((half) => half.kind === "backdrop");
  if (moreMaps.length > 0) return `${card.name}: two ${LABEL.maps} files`;
  if (moreBackdrops.length > 0) return `${card.name}: two ${LABEL.backdrop} files`;
  if (!maps) return `${card.name}: missing its ${LABEL.maps} file`;
  if (!backdrop) return `${card.name}: missing its ${LABEL.backdrop} file`;
  if (maps.version !== backdrop.version) {
    return `${card.name}: its two files were made from different art`;
  }
  return { ...card, version: maps.version, maps: maps.file, backdrop: backdrop.file };
}

/** One card's introduction, or why it cannot go up. It is whole by itself: no partner. */
function onlyIntro(
  card: { id: string; name: string },
  film: Part,
  others: number,
): IntroUpload | string {
  if (others > 0) return `${card.name}: two introduction files`;
  const bad = fileProblem(film);
  return bad ? `${card.name}: ${bad}` : { ...card, version: film.version, film: film.file };
}

/**
 * A card's new art with what belongs to it, or why it cannot go up.
 *
 * Only whole. Replacing art deletes the depth and the film that were made from the old one, so
 * art that came alone would quietly take both away.
 */
function replacementOf(
  card: { id: string; name: string },
  [art, ...more]: [Part, ...Part[]],
  pair: DepthPair | string | null,
  intro: IntroUpload | string | null,
): Replacement | string {
  if (more.length > 0) return `${card.name}: two new art files`;
  const bad = fileProblem(art);
  if (bad) return `${card.name}: ${bad}`;
  if (typeof pair === "string") return pair;
  if (typeof intro === "string") return intro;
  if (!pair || !intro) {
    return `${card.name}: new art has to come with its depth files and introduction`;
  }
  if (pair.version !== art.version || intro.version !== art.version) {
    return `${card.name}: its files were made from different art`;
  }
  return { ...pair, ...intro, art: art.file };
}

/**
 * Sort a pile of files into cards, by the id in each name and nothing else.
 *
 * Never a guess from the card's own name: a pair on the wrong card looks broken to
 * everybody who owns it, and a film there shows them a secret they have not pulled.
 * Whatever cannot go up comes back as a line that says why.
 */
export function sortCardFiles(
  files: File[],
  cards: { id: string; name: string }[],
): {
  replacements: Replacement[];
  pairs: DepthPair[];
  intros: IntroUpload[];
  problems: Problem[];
} {
  const known = new Map(cards.map((card) => [card.id.toLowerCase(), card]));
  const byCard = new Map<string, Part[]>();
  const problems: Problem[] = [];
  for (const file of files) {
    const mark = readExportName(file.name);
    if (!mark?.kind) {
      problems.push({
        key: file.name,
        text: `${file.name}: not named like a depth file or an introduction`,
      });
    } else if (known.has(mark.id)) {
      const part = { file, version: mark.version, kind: mark.kind };
      byCard.set(mark.id, [...(byCard.get(mark.id) ?? []), part]);
    } else {
      problems.push({ key: file.name, text: `${file.name}: no card with that id` });
    }
  }
  const replacements: Replacement[] = [];
  const pairs: DepthPair[] = [];
  const intros: IntroUpload[] = [];
  for (const [id, parts] of byCard) {
    const found = known.get(id);
    if (!found) continue;
    const card = { id: found.id, name: found.name };
    const halves = parts.filter((part) => part.kind === "maps" || part.kind === "backdrop");
    const pair = halves.length > 0 ? pairUp(card, halves) : null;
    const [film, ...more] = parts.filter((part) => part.kind === "intro");
    const intro = film ? onlyIntro(card, film, more.length) : null;
    const [art, ...moreArt] = parts.filter((part) => part.kind === "newArt");
    if (art) {
      const whole = replacementOf(card, [art, ...moreArt], pair, intro);
      if (typeof whole === "string") problems.push({ key: id, text: whole });
      else replacements.push(whole);
      continue;
    }
    if (typeof pair === "string") problems.push({ key: id, text: pair });
    else if (pair) pairs.push(pair);
    // Its own key: the same card can be in the list for its depth as well.
    if (typeof intro === "string") problems.push({ key: `${id} film`, text: intro });
    else if (intro) intros.push(intro);
  }
  return { replacements, pairs, intros, problems };
}
