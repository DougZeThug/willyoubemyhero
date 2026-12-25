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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "connection");
});

describe("loadIntroFilm", () => {
  const upload = (time: string, film = buildIntroFile()) =>
    new Response(film, { headers: { "last-modified": time } });

  it("reads a film once, however often its address is signed again", async () => {
    const same = upload("Mon, 04 Jan 2027 10:00:00 GMT");
    const read = vi.spyOn(same, "arrayBuffer");
    fetched
      .mockResolvedValueOnce(upload("Mon, 04 Jan 2027 10:00:00 GMT"))
      .mockResolvedValueOnce(same);
    const first = await films.loadIntroFilm("https://bucket/alice.intro.webp?token=one");
    const again = await films.loadIntroFilm("https://bucket/alice.intro.webp?token=two");
    expect(first?.opening).toBeTruthy();
    expect(again).toBe(first);
    expect(read).not.toHaveBeenCalled();
    await films.loadIntroFilm("https://bucket/alice.intro.webp?token=two");
    expect(urls()).toHaveLength(2);
  });

  it("plays the new film after a card's introduction was replaced", async () => {
    fetched
      .mockResolvedValueOnce(upload("Mon, 04 Jan 2027 10:00:00 GMT"))
      .mockResolvedValueOnce(
        upload("Mon, 04 Jan 2027 10:05:00 GMT", buildIntroFile({ first: "Second take" })),
      );
    await films.loadIntroFilm("https://bucket/alice.intro.webp?token=one");
    const film = await films.loadIntroFilm("https://bucket/alice.intro.webp?token=two");
    expect(film?.first).toBe("Second take");
  });

  // A server other than the one that took the upload goes on handing out the old address.
  it("looks for a better take now and then, beside the film and never before it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let arrive: (film: Response) => void = () => undefined;
    fetched
      .mockResolvedValueOnce(upload("Mon, 04 Jan 2027 10:00:00 GMT"))
      .mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
    const first = await films.loadIntroFilm("/a?token=1");
    const get = () => films.loadIntroFilm("/a?token=1");
    vi.setSystemTime(Date.now() + films.ASK_AGAIN_MS - 1);
    await expect(get()).resolves.toBe(first);
    expect(urls()).toHaveLength(1);

    vi.setSystemTime(Date.now() + 1);
    await expect(get()).resolves.toBe(first);
    await expect(get()).resolves.toBe(first);
    expect(urls()).toHaveLength(2);

    arrive(upload("Mon, 04 Jan 2027 10:05:00 GMT", buildIntroFile({ first: "Second take" })));
    await vi.waitFor(async () => expect((await get())?.first).toBe("Second take"));
    expect(urls()).toHaveLength(2);
  });

  it("keeps the film it has when the address has run out", async () => {
    const first = await films.loadIntroFilm("/a?token=1");
    fetched.mockResolvedValueOnce(new Response("expired", { status: 400 }));
    await expect(films.loadIntroFilm("/a?token=2")).resolves.toBe(first);
  });

  it("keeps the film it has when a new address cannot be reached", async () => {
    const first = await films.loadIntroFilm("/a?token=1");
    fetched.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(films.loadIntroFilm("/a?token=2")).resolves.toBe(first);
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
    await films.loadIntroFilm("/a?token=1");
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
