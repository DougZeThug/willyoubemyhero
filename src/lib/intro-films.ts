// Fetching introductions, and keeping the one that is about to be needed.
//
// The engine that plays them is reached through import() only: it is a page of shaders
// and sound that most screens never run.
import { readIntroFile, type IntroFile } from "./intro/intro-file";
import { MAX_INTRO_BYTES } from "./media";

export const loadIntroEngine = () => import("./intro/film");

/** The one on screen and the one after it. Each is over a megabyte. */
const KEEP = 2;

/**
 * How long a film is taken to be the current take. A better one goes to the same path, and
 * a server other than the one that took it may hand out the old signed address for hours:
 * that an address has not changed says nothing about the file.
 */
export const ASK_AGAIN_MS = 5 * 60_000;

/** A film, the address it came from, which edition of the file that was, and when we asked. */
type Fetched = { url: string; edition: string; file: IntroFile | null; askedAt: number };

const kept = new Map<string, Promise<Fetched>>();

/** The stored path. A signed url changes every time it is signed, for the same file. */
const keyOf = (url: string) => url.split("?")[0] ?? url;

/** Which upload a file is, as far as its headers tell: a page may not read an ETag. */
const editionOf = ({ headers }: Response) =>
  `${headers.get("last-modified") ?? ""} ${headers.get("content-length") ?? ""}`.trim();

async function fetchFilm(url: string, held?: Fetched): Promise<Fetched> {
  const askedAt = Date.now();
  const res = await fetch(url);
  const edition = editionOf(res);
  // Usually the same file. It can also be a better take the commissioner has just put in
  // its place, so the headers decide and the body is left.
  // An answer that is no film at all, from an address that has run out, changes nothing.
  if (held?.file && (!res.ok || (edition && edition === held.edition))) {
    await res.body?.cancel();
    return { ...held, url, askedAt };
  }
  return { url, edition, file: await readFilm(res), askedAt };
}

async function readFilm(res: Response): Promise<IntroFile | null> {
  if (!res.ok) return null;
  // Asked before the body is read: something enormous should not reach a phone's memory.
  if (Number(res.headers.get("content-length")) > MAX_INTRO_BYTES) {
    await res.body?.cancel();
    return null;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  return bytes.length > MAX_INTRO_BYTES ? null : readIntroFile(bytes);
}

/** Looks for a better take beside the one in use, which nobody has to wait for. */
async function refresh(key: string, held: Fetched) {
  held.askedAt = Date.now();
  const now = await fetchFilm(held.url, held);
  if ((await kept.get(key)) === held) kept.set(key, Promise.resolve(now));
}

/** What is kept for this path, when it came from this very address. Otherwise asked for. */
async function current(key: string, url: string, held: Promise<Fetched> | undefined) {
  const had = await held;
  if (had?.url === url && had.file) {
    if (Date.now() - had.askedAt >= ASK_AGAIN_MS) refresh(key, had).catch(() => undefined);
    return had;
  }
  // With no signal, the film that is here is better than none.
  return fetchFilm(url, had).catch(() => had ?? { url, edition: "", file: null, askedAt: 0 });
}

/** The film at `url`, or null when there is none to play. Never rejects. */
export async function loadIntroFilm(url: string): Promise<IntroFile | null> {
  const key = keyOf(url);
  const film = current(key, url, kept.get(key));
  // Put back at the end, so what goes is what was wanted longest ago.
  kept.delete(key);
  kept.set(key, film);
  for (const old of kept.keys()) {
    if (kept.size <= KEEP) break;
    kept.delete(old);
  }
  const { file } = await film;
  // Not kept when it failed: the next try may have a signal.
  if (!file && kept.get(key) === film) kept.delete(key);
  return file;
}

/** Somebody on a tight plan has asked for less data. A film nobody pressed for can wait. */
export function savesData(): boolean {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  return connection?.saveData === true;
}

/** Have both the engine and one film here before anybody presses the button. */
export function loadIntroAhead(url: string) {
  if (savesData()) return;
  loadIntroEngine().catch(() => undefined);
  void loadIntroFilm(url);
}
