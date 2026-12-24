import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { buildIntroFile, TINY_WEBP } from "./intro/build-intro-file";
import { MAX_INTRO_BYTES } from "./media";

vi.mock("./intro/film", () => ({ createIntroFilm: vi.fn() }));

type Films = typeof import("./intro-films");
let films: Films;
const fetched = vi.fn<(url: string) => Promise<Response>>();
const urls = () => fetched.mock.calls.map(([url]) => url);

beforeEach(async () => {
  // The kept films live in the module.
  vi.resetModules();
  films = await import("./intro-films");
  fetched.mockReset().mockImplementation(async () => new Response(buildIntroFile()));
  vi.stubGlobal("fetch", fetched);
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "connection");
});

describe("loadIntroFilm", () => {
  it("fetches a film once however often its address is signed again", async () => {
    const first = await films.loadIntroFilm("https://bucket/alice.intro.webp?token=one");
    const again = await films.loadIntroFilm("https://bucket/alice.intro.webp?token=two");
    expect(first?.opening).toBeTruthy();
    expect(again).toBe(first);
    expect(urls()).toHaveLength(1);
  });

  it("keeps two films and lets go of the one wanted longest ago", async () => {
    await films.loadIntroFilm("/a?token=1");
    await films.loadIntroFilm("/b?token=1");
    await films.loadIntroFilm("/a?token=1");
    await films.loadIntroFilm("/c?token=1");
    fetched.mockClear();
    await films.loadIntroFilm("/a?token=1");
    await films.loadIntroFilm("/c?token=1");
    expect(urls()).toEqual([]);
    await films.loadIntroFilm("/b?token=1");
    expect(urls()).toEqual(["/b?token=1"]);
  });

  it("does not read a body that says it is over the limit", async () => {
    const huge = new Response(buildIntroFile(), {
      headers: { "content-length": String(MAX_INTRO_BYTES + 1) },
    });
    const read = vi.spyOn(huge, "arrayBuffer");
    fetched.mockResolvedValueOnce(huge);
    await expect(films.loadIntroFilm("/a")).resolves.toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    [
      "is over the limit without saying so",
      () => new Response(new Uint8Array(MAX_INTRO_BYTES + 1)),
    ],
    ["is a plain picture", () => new Response(TINY_WEBP.slice())],
    ["is not there", () => new Response("", { status: 404 })],
  ])("answers null for a file that %s, and tries again next time", async (_label, answer) => {
    fetched.mockResolvedValueOnce(answer());
    await expect(films.loadIntroFilm("/a")).resolves.toBeNull();
    await expect(films.loadIntroFilm("/a")).resolves.not.toBeNull();
  });

  it("answers null offline", async () => {
    fetched.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(films.loadIntroFilm("/a")).resolves.toBeNull();
  });
});

describe("loadIntroAhead", () => {
  it("has the film here before it is asked for", async () => {
    films.loadIntroAhead("/a?token=1");
    await films.loadIntroFilm("/a?token=2");
    expect(urls()).toEqual(["/a?token=1"]);
  });

  it("fetches nothing on a phone that is saving data", () => {
    Object.defineProperty(navigator, "connection", {
      configurable: true,
      value: { saveData: true },
    });
    films.loadIntroAhead("/a");
    expect(fetched).not.toHaveBeenCalled();
  });
});
