// The life of a film on a page: getting ready, keeping time, and giving everything back. The GPU
// is a stand-in that says yes to everything, so what is drawn is not looked at here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TINY_CLIP, buildIntroFile } from "./build-intro-file";
import { createClip, type ClipPlayer } from "./clip";
import { createIntroFilm, introPlace, type IntroFilm } from "./film";
import { readIntroFile, type IntroFile } from "./intro-file";
import { renderSound } from "./sound";
import { T } from "./timeline";

vi.mock("./clip", () => ({ createClip: vi.fn() }));
vi.mock("./sound", () => ({ renderSound: vi.fn(() => Promise.resolve({ duration: 12 })) }));

/** How the stand-ins behave, set by a test before the film is made. */
let webgl = true;
let builds = true;
let uploads = true;
let loads = true;
/** What an image and the bytes behind it say to being decoded. */
let decodes = { image: true, bytes: true };
let breaks = false;
let box = { w: 390, h: 760 };
/** One per context asked for. */
let contexts: {
  lost: boolean;
  clears: number;
  /** Every texture asked for since this was last emptied. */
  bound: Set<unknown>;
  /** The texture each picture went into. */
  uploads: Map<unknown, unknown>;
}[] = [];
let resized: () => void = () => undefined;
let watching = 0;
const urls = new Set<string>();

function fakeGl() {
  const made = {
    lost: false,
    clears: 0,
    bound: new Set<unknown>(),
    uploads: new Map<unknown, unknown>(),
  };
  contexts.push(made);
  let current: unknown = null;
  const own: Record<string, unknown> = {
    canvas: { width: 1, height: 1 },
    getProgramParameter: () => builds,
    getError: () => (uploads ? 1 : 2),
    isContextLost: () => made.lost,
    bindTexture: (_: number, t: unknown) => made.bound.add((current = t)),
    texImage2D: (...given: unknown[]) => made.uploads.set(given[given.length - 1], current),
    getExtension: () => ({ loseContext: () => (made.lost = true) }),
    clear: () => {
      if (breaks) throw new Error("the driver gave up");
      made.clears++;
    },
  };
  return new Proxy(own, {
    get: (_, prop: string) =>
      prop in own ? own[prop] : prop === prop.toUpperCase() ? 1 : () => ({}),
  });
}

const FILE = readIntroFile(buildIntroFile());
if (!FILE) throw new Error("the test's own film does not read");
const file: IntroFile = FILE;

const onEnd = vi.fn();
const onLost = vi.fn();
let canvas: HTMLCanvasElement;
let film: IntroFilm | null = null;

/** Off the parent, as a phone turned on its side changes it. */
function resizeTo(w: number, h: number) {
  box = { w, h };
  resized();
}

async function open(over: Partial<Parameters<typeof createIntroFilm>[0]> = {}) {
  film = await createIntroFilm({ canvas, file, audio: null, onEnd, onLost, ...over });
  return film;
}
async function opened(over: Partial<Parameters<typeof createIntroFilm>[0]> = {}) {
  const made = await open(over);
  if (!made) throw new Error("the film did not open");
  return made;
}
const seconds = (s: number) => vi.advanceTimersByTime(s * 1000);
const drawn = () => contexts[0]?.clears ?? 0;

beforeEach(() => {
  vi.useFakeTimers();
  webgl = builds = uploads = loads = true;
  decodes = { image: true, bytes: true };
  breaks = false;
  box = { w: 390, h: 760 };
  contexts = [];
  watching = 0;
  urls.clear();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
    kind: string,
  ) {
    if (kind === "2d") return new Proxy({}, { get: () => () => undefined }) as never;
    return (webgl ? fakeGl() : null) as never;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => box.w);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => box.h);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(changed: () => void) {
        resized = changed;
      }
      observe() {
        watching++;
      }
      disconnect() {
        watching--;
      }
    },
  );
  let made = 0;
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL() {
        const url = `blob:${made++}`;
        urls.add(url);
        return url;
      }
      static override revokeObjectURL(url: string) {
        urls.delete(url);
      }
    },
  );
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 1;
      naturalHeight = 1;
      onload = () => undefined;
      onerror = () => undefined;
      decode = () => (decodes.image ? Promise.resolve() : Promise.reject(new Error()));
      set src(_: string) {
        void Promise.resolve().then(() => (loads ? this.onload() : this.onerror()));
      }
    },
  );
  vi.stubGlobal("createImageBitmap", () =>
    decodes.bytes ? Promise.resolve({ close: vi.fn() }) : Promise.reject(new Error()),
  );
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  canvas = document.createElement("canvas");
  document.body.append(canvas);
});

afterEach(() => {
  film?.dispose();
  film = null;
  document.body.replaceChildren();
  Reflect.deleteProperty(document, "hidden");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("where the finished card stands", () => {
  const card = { W: 560, H: 800 };

  it.each([
    ["a phone", 390, 760],
    ["a small phone", 320, 568],
    ["a phone on its side", 844, 390],
    ["a television", 1920, 1080],
  ])("fits on %s, in the card's own shape, with room for buttons under it", (_, w, h) => {
    const at = introPlace(w, h, card);
    expect(at.w / at.h).toBeCloseTo(card.W / card.H);
    expect(at.x).toBeCloseTo((w - at.w) / 2);
    expect(at.x).toBeGreaterThan(0);
    expect(at.y).toBeGreaterThanOrEqual(16);
    expect(h - at.y - at.h).toBeGreaterThanOrEqual(84);
  });

  // The rows there really are: one, two in letters twice as large, and with a line of text over them.
  const PHONES = [[320, 568], [375, 667], [360, 640], [390, 844], [568, 320], [844, 390]] as const; // prettier-ignore
  const FEET = [64, 86, 143, 204, 230];
  it.each(PHONES.flatMap(([w, h]) => FEET.map((foot) => [w, h, foot] as const)))(
    "leaves what stands under it on %i by %i alone, with %i of it",
    (w, h, foot) => {
      const at = introPlace(w, h, card, foot);
      expect(at.w / at.h).toBeCloseTo(card.W / card.H);
      expect(at.x).toBeCloseTo((w - at.w) / 2);
      expect(at.y).toBeGreaterThanOrEqual(16);
      // A phone on its side has no room for both, once the letters are that large.
      if (h - foot >= 116) expect(h - foot - at.y - at.h).toBeGreaterThanOrEqual(12);
      else expect(at.h).toBe(80);
    },
  );

  it("is where it always was while there is room, and goes up before it gets smaller", () => {
    const usual = introPlace(390, 844, card);
    expect(introPlace(390, 844, card, 64)).toEqual(usual);
    const up = introPlace(390, 844, card, 230);
    expect([up.w, up.h]).toEqual([usual.w, usual.h]);
    expect(up.y).toBeLessThan(usual.y);
    expect(introPlace(320, 568, card, 204).h).toBeLessThan(introPlace(320, 568, card).h);
  });
});

describe("what stands under the card", () => {
  it("is taken on by a film that is running, with its next frame", async () => {
    (await opened()).play();
    seconds(2);
    const before = drawn();
    film?.keepClear(204);
    expect(drawn()).toBe(before);
    seconds(0.05);
    expect(drawn()).toBeGreaterThan(before);
  });

  it("moves a finished card at once, and only when it is another height", async () => {
    (await opened()).play();
    film?.skip();
    film?.keepClear(204);
    const moved = drawn();
    film?.keepClear(204);
    expect(drawn()).toBe(moved);
    film?.keepClear(64);
    expect(drawn()).toBeGreaterThan(moved);
  });

  it("is nothing to a film that has been given back", async () => {
    (await opened()).dispose();
    const before = drawn();
    film?.keepClear(204);
    expect(drawn()).toBe(before);
  });
});

describe("getting ready", () => {
  it("draws nothing for anybody before it is played, and holds its first frame", async () => {
    await open();
    const before = drawn();
    expect(before).toBeGreaterThan(6);
    seconds(3);
    expect(drawn()).toBe(before);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("lets go of its copies of the pictures", async () => {
    await open();
    expect(urls.size).toBe(0);
  });

  it("makes no sound where there is nothing to play it on", async () => {
    await open();
    expect(renderSound).not.toHaveBeenCalled();
  });

  it("is nothing without WebGL2", async () => {
    webgl = false;
    expect(await open()).toBeNull();
  });

  it("is nothing for an opening it does not know, and asks for no context", async () => {
    expect(await open({ file: { ...file, opening: "fireworks" } })).toBeNull();
    expect(contexts).toHaveLength(0);
  });

  it.each([
    ["a picture does not load", () => (loads = false)],
    ["a picture does not decode", () => (decodes = { image: false, bytes: false })],
    ["a picture turns out to be broken", () => (uploads = false)],
    ["a shader does not build", () => (builds = false)],
    ["a draw throws", () => (breaks = true)],
  ])("is nothing when %s, and gives everything back", async (_, spoil) => {
    spoil();
    expect(await open()).toBeNull();
    expect(contexts).toMatchObject([{ lost: true }]);
    expect(urls.size).toBe(0);
    expect(watching).toBe(0);
    expect(onLost).not.toHaveBeenCalled();
  });

  it("plays all the same when the browser only has too many pictures in hand", async () => {
    decodes = { image: false, bytes: true };
    expect(await open()).not.toBeNull();
  });

  it("gives everything back when nobody wants it any more", async () => {
    const leaving = new AbortController();
    const opening = open({ signal: leaving.signal });
    leaving.abort();
    expect(await opening).toBeNull();
    expect(contexts).toMatchObject([{ lost: true }]);
    expect(urls.size).toBe(0);
  });

  it("is nothing on a canvas a film was disposed on", async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(
      () => ({ isContextLost: () => true }) as never,
    );
    expect(await open()).toBeNull();
  });
});

describe("playing", () => {
  it("runs to its end, says so once and stops drawing", async () => {
    (await opened()).play();
    seconds(T.end - 0.1);
    expect(onEnd).not.toHaveBeenCalled();
    seconds(0.2);
    expect(onEnd).toHaveBeenCalledTimes(1);
    const after = drawn();
    seconds(5);
    expect(drawn()).toBe(after);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("goes to the finished card when it is skipped, once", async () => {
    const it = await opened();
    it.play();
    seconds(2);
    it.skip();
    it.skip();
    expect(onEnd).toHaveBeenCalledTimes(1);
    const after = drawn();
    seconds(5);
    expect(drawn()).toBe(after);
  });

  it("says its card stands there at the end, once and before it says it is over", async () => {
    const order: string[] = [];
    const made = await opened({
      onStands: () => order.push("stands"),
      onEnd: () => order.push("end"),
    });
    made.play();
    seconds(T.end + 1);
    expect(order).toEqual(["stands", "end"]);
  });

  it("says so while it is still running when it is a single take, and runs on to its end", async () => {
    const whole = { ...file, meta: { ...file.meta, whole: true } };
    const onStands = vi.fn();
    const made = await opened({ file: whole, onStands });
    made.play();
    seconds(T.close[0] - 0.1);
    expect(onStands).not.toHaveBeenCalled();
    seconds(0.2);
    expect(onStands).toHaveBeenCalledTimes(1);
    expect(onEnd).not.toHaveBeenCalled();
    seconds(T.end);
    expect(onStands).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("draws on over the finished card while it leaves, and not a picture longer", async () => {
    const made = await opened();
    made.play();
    seconds(T.end + 1);
    const before = drawn();
    made.leave(500, { x: 0, y: 0, w: 100, h: 140 }, 12);
    seconds(0.4);
    const going = drawn();
    expect(going).toBeGreaterThan(before + 10);
    seconds(1);
    const gone = drawn();
    expect(gone).toBeLessThan(going + 15);
    seconds(1);
    expect(drawn()).toBe(gone);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("can show the finished card without playing", async () => {
    (await opened()).skip();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("can be played again", async () => {
    const it = await opened();
    it.play();
    seconds(10);
    it.play();
    seconds(10);
    expect(onEnd).toHaveBeenCalledTimes(2);
  });

  it("ends when the page is put away, where frames stop coming", async () => {
    (await opened()).play();
    seconds(1);
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("does not say its card came to stand there when the page was put away before it did", async () => {
    const onStands = vi.fn();
    (await opened({ onStands })).play();
    seconds(1);
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onStands).not.toHaveBeenCalled();
  });

  it("goes on leaving when the page is put away on its way out, and not a picture longer", async () => {
    const made = await opened({ file: { ...file, meta: { ...file.meta, whole: true } } });
    made.play();
    seconds(T.close[0] + 0.1);
    made.leave(500, { x: 0, y: 0, w: 100, h: 140 }, 12);
    seconds(0.1);
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(onEnd).toHaveBeenCalledTimes(1);
    const before = drawn();
    seconds(0.3);
    expect(drawn()).toBeGreaterThan(before + 10);
    seconds(0.2);
    const gone = drawn();
    seconds(1);
    expect(drawn()).toBe(gone);
  });

  it("does not end before play has returned, on a page that is already away", async () => {
    const it = await opened();
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    it.play();
    expect(onEnd).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("draws the finished card again for a screen that changed shape", async () => {
    (await opened()).skip();
    const after = drawn();
    resizeTo(760, 390);
    expect(canvas.width / canvas.height).toBeCloseTo(760 / 390, 1);
    expect(drawn()).toBe(after + 1);
    // the observer also speaks up when nothing is different
    resized();
    expect(drawn()).toBe(after + 1);
  });

  it("keeps its size while its box is folded away", async () => {
    (await opened()).skip();
    const { width } = canvas;
    resizeTo(0, 0);
    expect(canvas.width).toBe(width);
  });

  it("gives a phone that cannot keep up fewer pixels", async () => {
    vi.stubGlobal("devicePixelRatio", 2);
    (await opened()).play();
    expect(canvas.width).toBe(780);
    let now = performance.now();
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
    seconds(0.02);
    for (let i = 0; i < 12; i++) frames.shift()?.((now += 60));
    expect(canvas.width).toBe(585);
    for (let i = 0; i < 40; i++) frames.shift()?.((now += 60));
    expect(canvas.width).toBe(390);
  });
});

describe("a film with drawn shots", () => {
  const moving = readIntroFile(
    buildIntroFile({
      opening: "swish",
      meta: { ...file.meta, props: [[10, 20, 30, 40]] },
      clip: TINY_CLIP,
      pictures: { clip: new Uint8Array(6) },
    }),
  );
  if (!moving) throw new Error("the test's own film does not read");
  const player = {
    ready: vi.fn<ClipPlayer["ready"]>(),
    due: vi.fn<ClipPlayer["due"]>(),
    broken: vi.fn<ClipPlayer["broken"]>(),
    rewind: vi.fn(),
    stop: vi.fn(),
  };
  beforeEach(() => {
    vi.clearAllMocks();
    player.ready.mockResolvedValue(true);
    player.due.mockReturnValue(null);
    player.broken.mockReturnValue(false);
    vi.mocked(createClip).mockReturnValue(player);
  });

  it("asks for what is due at every picture it draws, and closes what it was given", async () => {
    const given: { close: ReturnType<typeof vi.fn> }[] = [];
    const made = await opened({ file: moving });
    player.due.mockImplementation(() => {
      const frame = { close: vi.fn() };
      given.push(frame);
      return frame as unknown as VideoFrame;
    });
    made.play();
    seconds(1);
    const asked = player.due.mock.calls.map(([t]) => t);
    expect(asked.length).toBeGreaterThan(30);
    expect(asked).toEqual([...asked].sort((a, b) => a - b));
    expect(given.length).toBeGreaterThan(30);
    for (const { close } of given) expect(close).toHaveBeenCalledOnce();
  });

  it("lets the decoder go at the end, and starts it over for the next time", async () => {
    const made = await opened({ file: moving });
    made.play();
    expect(player.rewind).not.toHaveBeenCalled();
    made.skip();
    expect(player.stop).toHaveBeenCalled();
    made.play();
    expect(player.rewind).toHaveBeenCalledOnce();
  });

  it("starts the decoder again when it was skipped before it ever played", async () => {
    const made = await opened({ file: moving });
    made.skip();
    expect(player.rewind).not.toHaveBeenCalled();
    made.play();
    expect(player.rewind).toHaveBeenCalledOnce();
  });

  it("shows the drawn picture again, not the last one of the clip, until the clip is back", async () => {
    const made = await opened({ file: moving });
    const gl = contexts[0]!;
    const frame = { close: vi.fn() } as unknown as VideoFrame;
    player.due.mockReturnValue(frame);
    made.play();
    seconds(1);
    const into = gl.uploads.get(frame);
    expect(into).toBeDefined();
    player.due.mockReturnValue(null);
    gl.bound.clear();
    seconds(1);
    expect(gl.bound.has(into)).toBe(true);
    made.skip();
    made.play();
    gl.bound.clear();
    seconds(1);
    expect(gl.bound.has(into)).toBe(false);
  });

  it("goes to the card when the decoder gives up on the way", async () => {
    (await opened({ file: moving })).play();
    seconds(1);
    player.broken.mockReturnValue(true);
    seconds(1);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("is nothing where the shots cannot be decoded, and leaves nothing behind", async () => {
    player.ready.mockResolvedValueOnce(false);
    expect(await open({ file: moving })).toBeNull();
    player.ready.mockRejectedValueOnce(new Error("no such coding"));
    expect(await open({ file: moving })).toBeNull();
    expect(player.stop).toHaveBeenCalled();
    vi.mocked(createClip).mockReturnValueOnce(null);
    expect(await open({ file: moving })).toBeNull();
  });

  it("does not wait for a decoder that never answers once nobody wants the film", async () => {
    let answer = (_: boolean) => {};
    player.ready.mockReturnValueOnce(new Promise((done) => (answer = done)));
    player.stop.mockImplementationOnce(() => answer(false));
    const leaving = new AbortController();
    const opening = open({ file: moving, signal: leaving.signal });
    leaving.abort();
    expect(await opening).toBeNull();
    expect(contexts).toMatchObject([{ lost: true }]);
    expect(urls.size).toBe(0);
  });

  it("leaves the decoder of a finished film alone when the wait for it is called off", async () => {
    const leaving = new AbortController();
    expect(await open({ file: moving, signal: leaving.signal })).not.toBeNull();
    leaving.abort();
    expect(player.stop).not.toHaveBeenCalled();
  });
});

describe("losing the GPU", () => {
  const lose = () => canvas.dispatchEvent(new Event("webglcontextlost"));

  it("says so once and stops, playing or not", async () => {
    (await opened()).play();
    seconds(1);
    lose();
    lose();
    const after = drawn();
    seconds(12);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(onEnd).not.toHaveBeenCalled();
    expect(drawn()).toBe(after);
  });

  it("says so while the finished card is up", async () => {
    (await opened()).skip();
    lose();
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it("takes a draw that throws the same way, and still gives the context back", async () => {
    const it = await opened();
    it.play();
    seconds(1);
    breaks = true;
    seconds(12);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(onEnd).not.toHaveBeenCalled();
    expect(contexts).toMatchObject([{ lost: false }]);
    it.dispose();
    expect(contexts).toMatchObject([{ lost: true }]);
  });
});

describe("disposing", () => {
  it("gives everything back and says nothing, however often it is asked", async () => {
    const it = await opened();
    it.play();
    seconds(1);
    expect(watching).toBe(1);
    it.dispose();
    it.dispose();
    canvas.dispatchEvent(new Event("webglcontextlost"));
    document.dispatchEvent(new Event("visibilitychange"));
    const after = drawn();
    seconds(12);
    it.play();
    it.skip();
    seconds(12);
    expect(contexts).toMatchObject([{ lost: true }]);
    expect(watching).toBe(0);
    expect(drawn()).toBe(after);
    expect(onEnd).not.toHaveBeenCalled();
    expect(onLost).not.toHaveBeenCalled();
  });
});

describe("sound", () => {
  /** An audio clock that runs with the others while it is not suspended. */
  function fakeAudio() {
    const voices: { from: number; stopped: number | null }[] = [];
    const base = { state: "running" as AudioContextState, was: 0, since: performance.now() };
    const time = () =>
      base.was + (base.state === "running" ? (performance.now() - base.since) / 1000 : 0);
    const node = { connect: (to: unknown) => to };
    const audio = {
      get state() {
        return base.state;
      },
      get currentTime() {
        return time();
      },
      baseLatency: 0,
      outputLatency: 0,
      destination: {},
      createGain: () => ({
        ...node,
        gain: { cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn() },
      }),
      createBufferSource: () => {
        const voice = { from: 0, stopped: null as number | null };
        return {
          ...node,
          start: (_: number, from = 0) => voices.push(Object.assign(voice, { from })),
          stop: (at: number) => (voice.stopped = at),
        };
      },
    };
    const set = (state: AudioContextState) => {
      base.was = time();
      base.since = performance.now();
      base.state = state;
    };
    return { audio: audio as unknown as AudioContext, voices, set, time };
  }

  it("starts with the film and is left to ring after its end", async () => {
    const { audio, voices } = fakeAudio();
    (await opened({ audio })).play();
    seconds(10);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(voices).toEqual([{ from: 0, stopped: null }]);
  });

  it("fades quickly when the film is skipped, and slowly from under a finished card", async () => {
    const { audio, voices, time } = fakeAudio();
    const first = await opened({ audio });
    first.play();
    seconds(3);
    first.skip();
    expect((voices[0]?.stopped ?? 0) - time()).toBeCloseTo(0.24);
    first.play();
    seconds(10);
    first.dispose();
    expect((voices[1]?.stopped ?? 0) - time()).toBeCloseTo(2.4);
  });

  it("does not hold up the film when it cannot start", async () => {
    const { audio, voices, set } = fakeAudio();
    set("suspended");
    (await opened({ audio })).play();
    seconds(T.end + 0.1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(voices).toMatchObject([{ from: 0 }]);
    expect(voices[0]?.stopped).not.toBeNull();
  });

  // Left to itself it would go on from where it had stopped, behind the picture from then on.
  it("comes back where the picture is when it is switched off and on", async () => {
    const { audio, voices, set } = fakeAudio();
    (await opened({ audio })).play();
    seconds(2);
    set("suspended");
    seconds(3);
    set("running");
    seconds(1);
    expect(voices).toHaveLength(2);
    expect(voices[0]?.stopped).not.toBeNull();
    expect(voices[1]?.from).toBeCloseTo(5.05, 1);
    expect(voices[1]?.stopped).toBeNull();
  });

  it("is done without when it cannot be made", async () => {
    vi.mocked(renderSound).mockRejectedValueOnce(new Error("no"));
    const { audio, voices } = fakeAudio();
    (await opened({ audio })).play();
    seconds(10);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(voices).toEqual([]);
  });
});
