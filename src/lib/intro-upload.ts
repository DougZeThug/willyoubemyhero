// Telling an introduction film apart from card art, for the upload boxes.
import { hasIntroChunk, readIntroFile } from "./intro/intro-file";

/** A file nobody can read any more is not this module's news to break: its reader says so. */
async function bytesOf(file: File): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}

/** By what is in it and never by its name: a renamed film would still pass for a picture. */
export async function isIntroduction(file: File): Promise<boolean> {
  const bytes = await bytesOf(file);
  return bytes !== null && hasIntroChunk(bytes);
}

/**
 * What a file meant as an introduction turned out to be. `stripped` is one that says so
 * in its name and has no film left in it: a chat app or a photo library saves the picture
 * again and drops everything it does not know.
 */
export type IntroState = "ready" | "broken" | "stripped";

/** What to do about one that cannot be played. */
export const INTRO_PROBLEM: Record<Exclude<IntroState, "ready">, string> = {
  stripped: "Only the picture is left in this file. Send the original as a file, not as a photo",
  broken: "This file is damaged. Download it again",
};

/**
 * As loose about the word as the depth files are, for the same reason: a stripped film
 * taken for a card face would replace the player's real art, which deletes it.
 */
const INTRO_WORD = /intro(?:duction)?s?/;

/** Whether a file is an introduction, and the rest of its name for finding the player. */
export async function readIntroUpload(
  file: File,
): Promise<{ intro: IntroState | null; rest: string }> {
  const bytes = await bytesOf(file);
  const name = file.name.toLowerCase();
  const rest = name.replace(INTRO_WORD, " ");
  if (bytes && hasIntroChunk(bytes)) {
    return { intro: readIntroFile(bytes) ? "ready" : "broken", rest };
  }
  return rest === name ? { intro: null, rest: name } : { intro: "stripped", rest };
}
