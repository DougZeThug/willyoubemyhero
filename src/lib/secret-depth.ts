// The commissioner's round trip for card depth: every card's art out as one zip, and the
// finished pairs of files back in. Its own module for the reason secret-set-edit.ts gives:
// only one admin panel reads it, and no player should download it.
import { exportName, readExportName, type LayerKind } from "./art-export";
import { imageTypeOf } from "./image-encode";
import { MAX_LAYER_BYTES, MAX_LAYER_MB } from "./media";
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

export type DepthPair = { id: string; name: string; version: string } & Record<LayerKind, File>;

const LABEL: Record<LayerKind, string> = { maps: "depth map", backdrop: "backdrop" };

/** What is wrong with one file by itself, or null. */
function fileProblem(file: File): string | null {
  if (imageTypeOf(file) !== "image/webp") return `${file.name} has to be a WebP file`;
  if (file.size > MAX_LAYER_BYTES) return `${file.name} is over ${MAX_LAYER_MB} MB`;
  return null;
}

type Half = { file: File; version: string; layer: LayerKind };

/** The pair one card's files make, or why they make none. */
function pairUp(card: { id: string; name: string }, halves: Half[]): DepthPair | string {
  const bad = halves.flatMap(({ file }) => fileProblem(file) ?? []);
  if (bad.length > 0) return `${card.name}: ${bad.join(", ")}`;
  const [maps, ...moreMaps] = halves.filter((half) => half.layer === "maps");
  const [backdrop, ...moreBackdrops] = halves.filter((half) => half.layer === "backdrop");
  if (moreMaps.length > 0) return `${card.name}: two ${LABEL.maps} files`;
  if (moreBackdrops.length > 0) return `${card.name}: two ${LABEL.backdrop} files`;
  if (!maps) return `${card.name}: missing its ${LABEL.maps} file`;
  if (!backdrop) return `${card.name}: missing its ${LABEL.backdrop} file`;
  if (maps.version !== backdrop.version) {
    return `${card.name}: its two files were made from different art`;
  }
  return { ...card, version: maps.version, maps: maps.file, backdrop: backdrop.file };
}

/**
 * Sort a pile of depth files into cards, by the id in each name and nothing else.
 *
 * Never a guess from the card's own name: a pair on the wrong card looks broken to
 * everybody who owns it. Whatever cannot go up comes back as a line that says why.
 */
export function pairDepthFiles(
  files: File[],
  cards: { id: string; name: string }[],
): { pairs: DepthPair[]; problems: Problem[] } {
  const known = new Map(cards.map((card) => [card.id.toLowerCase(), card]));
  const byCard = new Map<string, Half[]>();
  const problems: Problem[] = [];
  for (const file of files) {
    const mark = readExportName(file.name);
    if (!mark?.layer) {
      problems.push({ key: file.name, text: `${file.name}: not named like a depth file` });
    } else if (known.has(mark.id)) {
      const half = { file, version: mark.version, layer: mark.layer };
      byCard.set(mark.id, [...(byCard.get(mark.id) ?? []), half]);
    } else {
      problems.push({ key: file.name, text: `${file.name}: no card with that id` });
    }
  }
  const pairs: DepthPair[] = [];
  for (const [id, halves] of byCard) {
    const card = known.get(id);
    if (!card) continue;
    const made = pairUp({ id: card.id, name: card.name }, halves);
    if (typeof made === "string") problems.push({ key: id, text: made });
    else pairs.push(made);
  }
  return { pairs, problems };
}
