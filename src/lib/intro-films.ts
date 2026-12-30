// Fetching introductions, and keeping the one that is about to be needed.
//
// The engine that plays them is reached through import() only: it is a page of shaders
// and sound that most screens never run.
import { clipAhead, readIntroFile, type ClipKind, type IntroFile } from "./intro/intro-file";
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

/**
 * A film whose moving pictures this browser has no decoder for. Not null, which is a film that did
 * not come: this one will not play however often it is asked for.
 */
export const UNDECODABLE = "undecodable";
type Film = IntroFile | typeof UNDECODABLE;

/**
 * The films that turned out to be of that kind, by path, so that nobody is promised one again. Only
 * as long as the page is open: a browser that has been brought up to date is asked afresh.
 */
let unplayable: ReadonlySet<string> = new Set();
const hearing = new Set<() => void>();
/** Every time a film is asked for has a number, and each path the last one that was answered. */
let asked = 0;
const answered = new Map<string, number>();

function noteFilm(key: string, turn: number, file: Film | null) {
  // One that did not come has said nothing about itself. It can still be asked for. And one asked
  // for before a newer one can come in after it: it may be the file that was replaced since.
  if (!file || turn < (answered.get(key) ?? 0)) return;
  answered.set(key, turn);
  const never = file === UNDECODABLE;
  if (unplayable.has(key) === never) return;
  const now = new Set(unplayable);
  if (never) now.add(key);
  // The commissioner has put one there since that this browser does play.
  else now.delete(key);
  unplayable = now;
  for (const hear of hearing) hear();
}

export const unplayableFilms = {
  subscribe(hear: () => void) {
    hearing.add(hear);
    return () => hearing.delete(hear);
  },
  /** The same set until it changes. */
  now: () => unplayable,
  has: (films: ReadonlySet<string>, url: string) => films.has(keyOf(url)),
};

/** A film, the address it came from, which edition of the file that was, and when we asked. */
type Fetched = { url: string; edition: string; file: Film | null; askedAt: number };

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

/** What the browser said about each kind of video. It would say the same again. */
const decodes = new Map<string, Promise<boolean>>();
/** It has said no before, or has no decoder that a film could drive. */
let refuses = typeof VideoDecoder === "undefined";

async function canDecode({ codec, w, h }: ClipKind) {
  if (typeof VideoDecoder === "undefined") return false;
  const kind = `${codec} ${w} ${h}`;
  const says =
    decodes.get(kind) ??
    VideoDecoder.isConfigSupported({ codec, codedWidth: w, codedHeight: h }).then(
      ({ supported }) => supported !== false,
      // Not an answer. The engine finds out for itself, and that can be tried again.
      () => true,
    );
  decodes.set(kind, says);
  if (!(await says)) refuses = true;
  return says;
}

/**
 * The body, or that there is no point in it. Most films are a small header and then megabytes of
 * coded video, so where that is known to be no use it is read as far as the header. The ones
 * without any play in every browser, and come whole.
 */
async function readBody(res: Response): Promise<Uint8Array | typeof UNDECODABLE> {
  const reader = refuses ? res.body?.getReader() : undefined;
  if (!reader) return new Uint8Array(await res.arrayBuffer());
  let bytes = new Uint8Array(0);
  let clip: ClipKind | null | undefined;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return bytes;
    const more = new Uint8Array(bytes.length + value.length);
    more.set(bytes);
    more.set(value, bytes.length);
    bytes = more;
    if (clip !== undefined) continue;
    clip = clipAhead(bytes);
    if (clip && !(await canDecode(clip))) {
      await reader.cancel();
      return UNDECODABLE;
    }
  }
}

async function readFilm(res: Response): Promise<Film | null> {
  if (!res.ok) return null;
  // Asked before the body is read: something enormous should not reach a phone's memory.
  if (Number(res.headers.get("content-length")) > MAX_INTRO_BYTES) {
    await res.body?.cancel();
    return null;
  }
  const bytes = await readBody(res);
  if (bytes === UNDECODABLE) return bytes;
  const file = bytes.length > MAX_INTRO_BYTES ? null : readIntroFile(bytes);
  return file?.clip && !(await canDecode(file.clip)) ? UNDECODABLE : file;
}

/** Looks for a better take beside the one in use, which nobody has to wait for. */
async function refresh(key: string, held: Fetched) {
  held.askedAt = Date.now();
  const turn = ++asked;
  const now = await fetchFilm(held.url, held);
  if ((await kept.get(key)) !== held) return;
  kept.set(key, Promise.resolve(now));
  noteFilm(key, turn, now.file);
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

/** The film at `url`, or null when there is none to play just now. Never rejects. */
export async function loadIntroFilm(url: string): Promise<Film | null> {
  const key = keyOf(url);
  const turn = ++asked;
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
  noteFilm(key, turn, file);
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
