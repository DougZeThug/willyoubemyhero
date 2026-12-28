// The moving picture inside a film: drawn shots, decoded by the phone's own video hardware while
// the film runs, one picture at a time, and handed to the stage as the picture of one loose piece.
//
// The film's clock is the only one. The clip never plays by itself: it is asked what is due at `t`
// and keeps a few pictures ready ahead of that. When a phone falls behind, the last one stays.
import type { IntroClip } from "./intro-file";
import { nth } from "./timeline";

/** Decoded pictures waiting. Phones have only a handful to give out before the decoder stops. */
const AHEAD = 4;
/** Pictures handed to the decoder and not back yet. With the pictures that need a later one. */
const INSIDE = 12;

export type ClipPlayer = {
  /** Resolves once the first pictures are there. False when this phone cannot decode it. */
  ready: () => Promise<boolean>;
  /** The newest picture due at `t` that was not handed out before. The caller closes it. */
  due: (t: number) => VideoFrame | null;
  /** True once the decoder has given up: a phone may take it away for another app. */
  broken: () => boolean;
  /** From the beginning again, also after `stop`. */
  rewind: () => void;
  /** Gives the decoder and every picture back. */
  stop: () => void;
};

export type Decoding = { config: VideoDecoderConfig; chunks: EncodedVideoChunk[] };

/** What the decoder is told, and every coded picture in the order it wants them. */
export function decodingOf(clip: IntroClip, bytes: Uint8Array): Decoding {
  const { codec, w, h, fps, setup, sizes, shown, keys } = clip;
  const key = new Set(keys);
  let at = setup;
  const chunks = sizes.map((size, i) => {
    const data = bytes.slice(at, at + size);
    at += size;
    return new EncodedVideoChunk({
      type: key.has(i) ? "key" : "delta",
      timestamp: Math.round((nth(shown, i) * 1e6) / fps),
      data,
    });
  });
  return {
    config: {
      codec,
      codedWidth: w,
      codedHeight: h,
      ...(setup ? { description: bytes.slice(0, setup) } : {}),
    },
    chunks,
  };
}

/** Null where the browser has no decoder to be driven by hand. */
export function createClip(clip: IntroClip, bytes: Uint8Array): ClipPlayer | null {
  if (typeof VideoDecoder === "undefined") return null;
  const { config, chunks } = decodingOf(clip, bytes);
  const step = 1e6 / clip.fps;
  const waiting: VideoFrame[] = [];
  let decoder: VideoDecoder | null = null;
  let next = 0;
  let inside = 0;
  let failed = false;
  let stopped = false;
  let first: (() => void) | null = null;

  function drop() {
    for (const frame of waiting.splice(0)) frame.close();
  }
  function feed() {
    if (!decoder || failed) return;
    while (next < chunks.length && waiting.length < AHEAD && inside < INSIDE) {
      decoder.decode(nth(chunks, next));
      next++;
      inside++;
      if (next === chunks.length) void decoder.flush().catch(() => undefined);
    }
  }
  function start() {
    const mine = new VideoDecoder({
      output(frame) {
        if (mine !== decoder) {
          frame.close();
          return;
        }
        inside--;
        waiting.push(frame);
        if (waiting.length >= Math.min(2, chunks.length)) {
          first?.();
          first = null;
        }
        feed();
      },
      error(e) {
        if (mine !== decoder) return;
        console.error("clip stopped", e);
        failed = true;
        first?.();
        first = null;
      },
    });
    mine.configure(config);
    decoder = mine;
    stopped = false;
    next = 0;
    inside = 0;
    feed();
  }
  function stop() {
    const old = decoder;
    decoder = null;
    stopped = true;
    // Whoever is still waiting for the first pictures is told, not left hanging.
    first?.();
    first = null;
    if (old && old.state !== "closed") old.close();
    drop();
  }

  return {
    async ready() {
      const { supported } = await VideoDecoder.isConfigSupported(config).catch(() => ({
        supported: false,
      }));
      // The film may have been given up while the browser was asked.
      if (!supported || stopped) return false;
      const some = new Promise<void>((done) => (first = done));
      start();
      await some;
      return !failed && !stopped;
    },
    due(t) {
      const now = (t - clip.from) * 1e6;
      let newest: VideoFrame | null = null;
      // half a millisecond of grace: the timestamps are whole microseconds
      while (waiting[0] && waiting[0].timestamp <= now + Math.min(500, step / 8)) {
        newest?.close();
        newest = waiting.shift() ?? null;
      }
      if (newest) feed();
      return newest;
    },
    rewind() {
      if (failed) return;
      stop();
      start();
    },
    broken: () => failed,
    stop,
  };
}
