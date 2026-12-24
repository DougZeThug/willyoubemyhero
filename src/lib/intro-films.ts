// Fetching introductions, and keeping the one that is about to be needed.
//
// The engine that plays them is reached through import() only: it is a page of shaders
// and sound that most screens never run.
import { readIntroFile, type IntroFile } from "./intro/intro-file";
import { MAX_INTRO_BYTES } from "./media";

export const loadIntroEngine = () => import("./intro/film");

/** The one on screen and the one after it. Each is over a megabyte. */
const KEEP = 2;

const kept = new Map<string, Promise<IntroFile | null>>();

/** The stored path. A signed url changes every time it is signed, for the same file. */
const keyOf = (url: string) => url.split("?")[0] ?? url;

async function fetchFilm(url: string): Promise<IntroFile | null> {
  const res = await fetch(url);
  if (!res.ok) return null;
  // Asked before the body is read: something enormous should not reach a phone's memory.
  if (Number(res.headers.get("content-length")) > MAX_INTRO_BYTES) {
    await res.body?.cancel();
    return null;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  return bytes.length > MAX_INTRO_BYTES ? null : readIntroFile(bytes);
}

/** The film at `url`, or null when there is none to play. Never rejects. */
export function loadIntroFilm(url: string): Promise<IntroFile | null> {
  const key = keyOf(url);
  const film = kept.get(key) ?? fetchFilm(url).catch(() => null);
  // Put back at the end, so what goes is what was wanted longest ago.
  kept.delete(key);
  kept.set(key, film);
  for (const old of kept.keys()) {
    if (kept.size <= KEEP) break;
    kept.delete(old);
  }
  // Not kept when it failed: the next try may have a signal.
  void film.then((file) => {
    if (!file && kept.get(key) === film) kept.delete(key);
  });
  return film;
}

/** Have both the engine and one film here before anybody presses the button. */
export function loadIntroAhead(url: string) {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  if (connection?.saveData) return;
  loadIntroEngine().catch(() => undefined);
  void loadIntroFilm(url);
}
