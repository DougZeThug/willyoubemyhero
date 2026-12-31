import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { buildIntroFile, introParts, TINY_CLIP, TINY_WEBP } from "./intro/build-intro-file";
import { readIntroFile } from "./intro/intro-file";
import { MAX_INTRO_BYTES } from "./media";

vi.mock("./intro/film", () => ({ createIntroFilm: vi.fn() }));

type Films = typeof import("./intro-films");
let films: Films;
const fetched = vi.fn<(url: string) => Promise<Response>>();
const urls = () => fetched.mock.calls.map(([url]) => url);

/** What the browser says about a kind of video. As a rule that it plays it. */
const supports = vi.fn<(kind: { codec: string }) => Promise<{ supported?: boolean }>>();
/** The kept films live in the module, and so does what is known about this browser. */
async function freshly(decoder: "decoder" | "none" = "decoder") {
  vi.stubGlobal("VideoDecoder", decoder === "none" ? undefined : { isConfigSupported: supports });
  vi.resetModules();
  films = await import("./intro-films");
}

beforeEach(async () => {
  supports.mockReset().mockResolvedValue({ supported: true });
  await freshly();
  fetched.mockReset().mockImplementation(async () => new Response(buildIntroFile()));
  vi.stubGlobal("fetch", fetched);
});

/** The film itself, for a test that is not about one that never plays. */
async function film(url: string) {
  const file = await films.loadIntroFilm(url);
  if (file === films.UNDECODABLE) throw new Error("cannot be decoded");
  return file;
}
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
    const first = await film("https://bucket/alice.intro.webp?token=one");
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
    const now = await film("https://bucket/alice.intro.webp?token=two");
    expect(now?.first).toBe("Second take");
  });

  // A server other than the one that took the upload goes on handing out the old address.
  it("looks for a better take now and then, beside the film and never before it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let arrive: (film: Response) => void = () => undefined;
    fetched
      .mockResolvedValueOnce(upload("Mon, 04 Jan 2027 10:00:00 GMT"))
      .mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
    const first = await films.loadIntroFilm("/a?token=1");
    const get = () => film("/a?token=1");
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

describe("a film whose drawn shots are coded video", () => {
  const coded = new Uint8Array(400_000).fill(7);
  const drawn = (codec = "avc1.640028") =>
    buildIntroFile({
      opening: "swish",
      meta: { ...introParts().header.meta, props: [[10, 20, 30, 40]] },
      clip: { ...TINY_CLIP, codec, setup: 0, sizes: [coded.length], shown: [0], keys: [0] },
      pictures: { clip: coded },
    });
  /** Sent in pieces, as over a phone's connection, and what of it somebody took. */
  function sent(bytes: Uint8Array) {
    const piece = 1_000;
    const took = { bytes: 0, left: false };
    let at = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(to) {
          if (at >= bytes.length) return to.close();
          to.enqueue(bytes.slice(at, (at += piece)));
          took.bytes = Math.min(at, bytes.length);
        },
        cancel: () => void (took.left = true),
      },
      { highWaterMark: 0 },
    );
    return { took, answer: new Response(body) };
  }

  it("is read whole and played where the browser decodes that, asking once a kind", async () => {
    fetched.mockImplementation(async () => new Response(drawn()));
    expect((await film("/a"))?.clip?.codec).toBe("avc1.640028");
    expect((await film("/b"))?.pictures.clip).toHaveLength(coded.length);
    expect(supports).toHaveBeenCalledTimes(1);
  });

  it("is left after its header by a browser without a decoder, and not asked for again", async () => {
    await freshly("none");
    const { took, answer } = sent(drawn());
    fetched.mockResolvedValueOnce(answer);
    await expect(films.loadIntroFilm("/a")).resolves.toBe(films.UNDECODABLE);
    expect(took.left).toBe(true);
    expect(took.bytes).toBeLessThan(10_000);
    await expect(films.loadIntroFilm("/a")).resolves.toBe(films.UNDECODABLE);
    expect(urls()).toEqual(["/a"]);
  });

  it("leaves the ones that need no decoder playable there, whole and to the byte", async () => {
    await freshly("none");
    const { took, answer } = sent(buildIntroFile({ first: "Alice" }));
    fetched.mockResolvedValueOnce(answer);
    expect(await film("/a")).toEqual(readIntroFile(buildIntroFile({ first: "Alice" })));
    expect(took.left).toBe(false);
  });

  it("is found out by its first film where only this kind of video is refused", async () => {
    supports.mockImplementation(async ({ codec }) => ({ supported: !codec.startsWith("avc1") }));
    fetched.mockResolvedValueOnce(new Response(drawn()));
    await expect(films.loadIntroFilm("/a")).resolves.toBe(films.UNDECODABLE);
    const next = sent(drawn());
    fetched.mockResolvedValueOnce(next.answer);
    await expect(films.loadIntroFilm("/b")).resolves.toBe(films.UNDECODABLE);
    expect(next.took.bytes).toBeLessThan(10_000);
    expect(supports).toHaveBeenCalledTimes(1);
    // And one in a kind it does know plays.
    fetched.mockResolvedValueOnce(sent(drawn("vp09.00.31.08")).answer);
    expect((await film("/c"))?.pictures.clip).toHaveLength(coded.length);
  });

  it("is not given up on because the question went wrong", async () => {
    supports.mockRejectedValue(new Error("busy"));
    fetched.mockResolvedValueOnce(new Response(drawn()));
    expect((await film("/a"))?.clip).toBeDefined();
  });

  it("that does not come is one that did not come, decoder or not", async () => {
    await freshly("none");
    fetched.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(films.loadIntroFilm("/a")).resolves.toBeNull();
    // Cut off before its header was here.
    fetched.mockResolvedValueOnce(new Response(drawn().slice(0, 200)));
    await expect(films.loadIntroFilm("/a")).resolves.toBeNull();
    fetched.mockResolvedValueOnce(new Response(drawn()));
    await expect(films.loadIntroFilm("/a")).resolves.toBe(films.UNDECODABLE);
  });

  describe("the ones this browser can never play", () => {
    const never = (url: string) => films.unplayableFilms.has(films.unplayableFilms.now(), url);
    const refuseDrawn = () =>
      supports.mockImplementation(async ({ codec }) => ({ supported: !codec.startsWith("avc1") }));

    it("are remembered one by one, whatever the address was signed with", async () => {
      refuseDrawn();
      const hear = vi.fn();
      const stop = films.unplayableFilms.subscribe(hear);
      fetched.mockResolvedValueOnce(new Response(drawn()));
      await films.loadIntroFilm("/a?token=1");
      expect(never("/a?token=2")).toBe(true);
      expect(never("/b")).toBe(false);
      expect(hear).toHaveBeenCalledTimes(1);
      // The same answer is no news.
      await films.loadIntroFilm("/a?token=1");
      expect(hear).toHaveBeenCalledTimes(1);
      stop();
    });

    it("are not the ones that did not come", async () => {
      await freshly("none");
      fetched.mockResolvedValueOnce(new Response(null, { status: 503 }));
      await expect(films.loadIntroFilm("/a")).resolves.toBeNull();
      fetched.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      await expect(films.loadIntroFilm("/a")).resolves.toBeNull();
      expect(never("/a")).toBe(false);
    });

    it("are not where the question went wrong", async () => {
      supports.mockRejectedValue(new Error("busy"));
      fetched.mockResolvedValueOnce(new Response(drawn()));
      await films.loadIntroFilm("/a");
      expect(never("/a")).toBe(false);
    });

    it("are asked about again once another one is there in its place", async () => {
      refuseDrawn();
      fetched.mockResolvedValueOnce(new Response(drawn()));
      await films.loadIntroFilm("/a?token=1");
      expect(never("/a")).toBe(true);
      fetched.mockResolvedValueOnce(new Response(drawn("vp09.00.31.08")));
      await films.loadIntroFilm("/a?token=2");
      expect(never("/a")).toBe(false);
    });

    it("are not told by a file that was replaced while it was on its way", async () => {
      refuseDrawn();
      let arrive = (_: Response) => {};
      fetched.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
      const old = films.loadIntroFilm("/a?token=1");
      fetched.mockImplementation(async () => new Response(drawn("vp09.00.31.08")));
      // Enough others for it not to be waited for any more.
      await films.loadIntroFilm("/b");
      await films.loadIntroFilm("/c");
      await films.loadIntroFilm("/a?token=2");
      arrive(new Response(drawn()));
      await expect(old).resolves.toBe(films.UNDECODABLE);
      expect(never("/a")).toBe(false);
    });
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
