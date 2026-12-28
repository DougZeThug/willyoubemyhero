import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClip, decodingOf } from "./clip";
import type { IntroClip } from "./intro-file";

const clip: IntroClip = {
  prop: 0,
  codec: "avc1.640028",
  w: 720,
  h: 1440,
  fps: 25,
  from: 1,
  setup: 3,
  sizes: [4, 2, 1, 2, 1, 1],
  // the second coded picture is the third one seen
  shown: [0, 2, 1, 3, 4, 5],
  keys: [0],
};
const bytes = Uint8Array.from({ length: 14 }, (_, i) => i);

type Chunk = { type: string; timestamp: number; data: Uint8Array };
class FakeChunk {
  constructor(init: Chunk) {
    Object.assign(this, init);
  }
}
/** Gives pictures back in the order they are seen, as a decoder does, one turn later. */
class FakeDecoder {
  static made: FakeDecoder[] = [];
  static supported = true;
  static isConfigSupported = () => Promise.resolve({ supported: FakeDecoder.supported });
  state = "unconfigured";
  held: number[] = [];
  open = 0;
  most = 0;
  constructor(private on: { output: (f: unknown) => void; error: (e: Error) => void }) {
    FakeDecoder.made.push(this);
  }
  configure() {
    this.state = "configured";
  }
  decode(chunk: Chunk) {
    this.held.push(chunk.timestamp);
    if (this.held.length > 1) this.give();
  }
  flush() {
    while (this.held.length) this.give();
    return Promise.resolve();
  }
  give() {
    this.held.sort((a, b) => a - b);
    const timestamp = this.held.shift();
    this.open++;
    this.most = Math.max(this.most, this.open);
    const frame = { timestamp, close: () => this.open-- };
    queueMicrotask(() => this.on.output(frame));
  }
  fail() {
    this.on.error(new Error("no"));
  }
  close() {
    this.state = "closed";
  }
}
const turn = () => new Promise((r) => setTimeout(r, 0));
const newest = () => FakeDecoder.made[FakeDecoder.made.length - 1]!;

beforeEach(() => {
  FakeDecoder.made = [];
  FakeDecoder.supported = true;
  vi.stubGlobal("EncodedVideoChunk", FakeChunk);
  vi.stubGlobal("VideoDecoder", FakeDecoder);
});
afterEach(() => vi.unstubAllGlobals());

describe("what the decoder is told", () => {
  it("gets its set-up and every coded picture with the moment it is seen", () => {
    const { config, chunks } = decodingOf(clip, bytes);
    expect(config).toMatchObject({ codec: "avc1.640028", codedWidth: 720, codedHeight: 1440 });
    expect([...(config.description as Uint8Array)]).toEqual([0, 1, 2]);
    const told = chunks as unknown as Chunk[];
    expect(told.map((c) => c.type)).toEqual(["key", "delta", "delta", "delta", "delta", "delta"]);
    expect(told.map((c) => c.timestamp)).toEqual([0, 80000, 40000, 120000, 160000, 200000]);
    expect([...told[1]!.data]).toEqual([7, 8]);
  });
});

describe("the clip on the film's clock", () => {
  it("hands out the newest picture that is due, once, and closes the ones it passed over", async () => {
    const player = createClip(clip, bytes)!;
    expect(await player.ready()).toBe(true);
    expect(player.due(0.5)).toBeNull();
    const first = player.due(1);
    expect(first?.timestamp).toBe(0);
    first?.close();
    expect(player.due(1.01)).toBeNull();
    await turn();
    const later = player.due(1.121);
    expect(later?.timestamp).toBe(120000);
    later?.close();
    await turn();
    const last = player.due(9);
    expect(last?.timestamp).toBe(200000);
    last?.close();
    expect(newest().open).toBe(0);
  });

  it("keeps only a few pictures at a time", async () => {
    const n = 60;
    const long = { ...clip, setup: 0, sizes: Array<number>(n).fill(1) };
    const player = createClip({ ...long, shown: long.sizes.map((_, i) => i) }, new Uint8Array(n))!;
    await player.ready();
    await turn();
    expect(newest().most).toBeLessThanOrEqual(16);
  });

  it("starts over, and gives everything back when it stops", async () => {
    const player = createClip(clip, bytes)!;
    await player.ready();
    player.due(9)?.close();
    player.rewind();
    await turn();
    expect(FakeDecoder.made).toHaveLength(2);
    expect(FakeDecoder.made[0]!.state).toBe("closed");
    const again = player.due(1);
    expect(again?.timestamp).toBe(0);
    again?.close();
    player.stop();
    await turn();
    expect(newest().state).toBe("closed");
    expect(newest().open).toBe(0);
  });
});

describe("a phone that cannot", () => {
  it("says so when the decoder is taken away in the middle", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const player = createClip(clip, bytes)!;
    await player.ready();
    expect(player.broken()).toBe(false);
    newest().fail();
    expect(player.broken()).toBe(true);
    quiet.mockRestore();
  });
  it("has no player without a decoder", () => {
    vi.stubGlobal("VideoDecoder", undefined);
    expect(createClip(clip, bytes)).toBeNull();
  });
  it("is not ready when the coding is unknown to it", async () => {
    FakeDecoder.supported = false;
    expect(await createClip(clip, bytes)!.ready()).toBe(false);
  });
  it("is not ready, and starts no decoder, when it is stopped before the answer is there", async () => {
    const player = createClip(clip, bytes)!;
    const asked = player.ready();
    player.stop();
    expect(await asked).toBe(false);
    expect(FakeDecoder.made).toHaveLength(0);
  });
  it("does not leave anyone waiting when it is stopped before the first pictures", async () => {
    vi.spyOn(FakeDecoder.prototype, "decode").mockImplementation(() => undefined);
    const player = createClip(clip, bytes)!;
    const asked = player.ready();
    await turn();
    player.stop();
    expect(await asked).toBe(false);
    vi.restoreAllMocks();
  });
  it("is not ready when the decoder gives up on the first pictures", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(FakeDecoder.prototype, "decode").mockImplementation(function (this: FakeDecoder) {
      this.fail();
    });
    expect(await createClip(clip, bytes)!.ready()).toBe(false);
    expect(quiet).toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
