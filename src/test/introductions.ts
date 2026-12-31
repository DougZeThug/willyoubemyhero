// What stands behind an introduction screen: the channel, the server that checks tickets and the
// engine. One module that can replace all three, each test naming the ones it needs:
//   vi.mock("@/lib/intro-channel", () => import("@/test/introductions"));
//   vi.mock("@/lib/intro.functions", () => import("@/test/introductions"));
//   vi.mock("@/lib/intro-films", () => import("@/test/introductions"));
import { act } from "@testing-library/react";
import { vi } from "vitest";

// ── @/lib/intro-channel

const listeners = new Set<(ticket: string) => void>();
export function subscribeToIntroductions(_eventId: string, hear: (ticket: string) => void) {
  listeners.add(hear);
  return () => listeners.delete(hear);
}

// ── @/lib/intro.functions

type Answer = { ok: true; eventParticipantId: string; at: number } | { ok: false };
export const openIntroduction = vi.fn<(call: unknown) => Promise<Answer>>();
export const introduceAthlete = vi.fn<(call: unknown) => Promise<unknown>>();

let sentAt = 1_800_000_000_000;

/** A ticket for this athlete arrives and the server vouches for it. */
export async function hearIntroduction(eventParticipantId: string) {
  sentAt += 1_000;
  openIntroduction.mockResolvedValueOnce({ ok: true, eventParticipantId, at: sentAt });
  await act(async () => {
    for (const hear of [...listeners]) hear("a ticket");
    await vi.advanceTimersByTimeAsync(0);
  });
}

// ── @/lib/intro-films

type FilmOptions = {
  audio: AudioContext | null;
  onStands?: () => void;
  onEnd: () => void;
  onLost: () => void;
};
const film = {
  play: vi.fn(),
  skip: vi.fn(),
  leave: vi.fn(),
  keepClear: vi.fn(),
  dispose: vi.fn(),
};

/** The engine as the last film was made with it. */
export const engine = {
  createIntroFilm: vi.fn<(options: FilmOptions) => Promise<typeof film | null>>(),
  // Taller than 5:7, as most of the art is, while the live card never is.
  introPlace: (_w: number, _h: number, _card: unknown, foot = 0) => ({
    x: 20,
    y: 30 - foot / 10,
    w: 300,
    h: 440,
  }),
  film,
  last: () => {
    const options = engine.createIntroFilm.mock.lastCall?.[0];
    if (!options) throw new Error("no film was made");
    return options;
  },
};
/** What `loadIntroFilm` answers for one this browser has no decoder for. */
export const UNDECODABLE = "undecodable";
export const loadIntroEngine = vi.fn();
export const loadIntroFilm = vi.fn();
export const loadIntroAhead = vi.fn();
export const savesData = vi.fn<() => boolean>();

let refused: ReadonlySet<string> = new Set();
const hearing = new Set<() => void>();
export const unplayableFilms = {
  subscribe(hear: () => void) {
    hearing.add(hear);
    return () => hearing.delete(hear);
  },
  now: () => refused,
  has: (films: ReadonlySet<string>, url: string) => films.has(url),
};
/** This browser has no decoder for the film at `url`, which it says when that is asked for. */
export function cannotDecode(url: string) {
  loadIntroFilm.mockImplementation(async (asked: string) => {
    if (asked !== url) return FILM_FILE;
    refused = new Set([...refused, url]);
    for (const hear of hearing) hear();
    return UNDECODABLE;
  });
}
const FILM_FILE = { meta: { W: 560, H: 784 } };

let days = 0;

/** Call in beforeEach: a device that can play films, and an engine that works. */
export function resetIntroductions() {
  listeners.clear();
  // A day further each time. intro-press.ts remembers a press for some seconds, and a test that
  // started at the same moment as the last one would still be inside them.
  if (vi.isFakeTimers()) vi.setSystemTime(Date.UTC(2027, 0, (days += 1)));
  vi.stubGlobal("WebGL2RenderingContext", class {});
  engine.createIntroFilm.mockReset().mockResolvedValue(film);
  loadIntroEngine.mockReset().mockResolvedValue(engine);
  loadIntroFilm.mockReset().mockResolvedValue(FILM_FILE);
  refused = new Set();
  loadIntroAhead.mockReset();
  savesData.mockReset().mockReturnValue(false);
  openIntroduction.mockReset().mockResolvedValue({ ok: false });
  introduceAthlete.mockReset().mockResolvedValue({ ok: true });
}
