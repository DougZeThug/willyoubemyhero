// The names secret card art is downloaded under, and how to know one when it comes back.
//
// A card's depth files and its introduction are made by hand from its art, so the filename
// is all that says which card they belong to: `gary-the-grill--<card id>--<version>.webp`
// goes out, and the same name with `maps`, `backdrop` or `introduction` after it comes back.
// `new-art` is other art for the same card, and the version in its name is the one it will have.
// Every upload box reads it from here, because one of those taken for a card face or for a
// new card does damage.
import type { CardLayers } from "./media";

/** Which half of a card's depth a file is. */
export type LayerKind = keyof CardLayers;

const MARKER = /--([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})--(.+)$/i;
/** Loose about spelling, for the reason card-bulk-upload.tsx gives. Not mid-word: "roadmap". */
const KIND_WORD = /(?:^|[^a-z])(maps?|back[^a-z0-9]*drops?|intro(?:duction)?s?|new[^a-z0-9]*art)/i;

/**
 * What a file adds to its card. Null is the art as it was downloaded, so nothing else may ever
 * be null: a whole download dropped back in must not replace every card.
 */
export type ExportedKind = LayerKind | "intro" | "newArt" | null;

export type ExportedName = { id: string; version: string; kind: ExportedKind };

/**
 * Which version of a card's art a stored path is, and the file's extension.
 *
 * `secrets/<id>/art-<timestamp>.webp` is replaced rather than overwritten, so the
 * timestamp alone tells old art from new.
 */
export function artFile(path: string): { version: string; ext: string } {
  const file = path.slice(path.lastIndexOf("/") + 1);
  const dot = file.lastIndexOf(".");
  const stem = dot > 0 ? file.slice(0, dot) : file;
  return {
    version: /^art-(\d+)$/.exec(stem)?.[1] ?? stem,
    ext: dot > 0 ? file.slice(dot + 1) : "webp",
  };
}

export function exportName(card: { id: string; name: string; version: string; ext: string }) {
  const slug = card.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40)
    .replace(/^-+|-+$/g, "");
  return `${slug || "card"}--${card.id}--${card.version}.${card.ext}`;
}

/** What a filename says about the card it came from, or null when it is not one of ours. */
export function readExportName(filename: string): ExportedName | null {
  const mark = MARKER.exec(filename);
  if (!mark) return null;
  const [, id = "", rest = ""] = mark;
  const word = KIND_WORD.exec(rest);
  const [matched = "", kindWord = ""] = word ?? [];
  // The match can start one character early, on whatever stands before the word.
  const before = word ? rest.slice(0, word.index + matched.length - kindWord.length) : rest;
  const version =
    /^\d+(?![a-z0-9])/i.exec(before)?.[0] ??
    before
      .replace(/\.(png|jpe?g|webp).*$/i, "")
      .replace(/\s*\(\d+\)/g, "")
      .replace(/[^a-z0-9]+$/i, "");
  return { id: id.toLowerCase(), version, kind: word ? kindOf(kindWord.toLowerCase()) : null };
}

function kindOf(word: string): ExportedKind {
  if (word.startsWith("intro")) return "intro";
  if (word.startsWith("new")) return "newArt";
  return word.startsWith("back") ? "backdrop" : "maps";
}
