// One introduction on one canvas: gets it ready, keeps its time, and gives everything back.
//
// This is the way into the engine, and the rest of it hangs off this file. Reach it through
// import() only: it is a page of shaders and sound that most screens never run.
import { isIntroOpening, type IntroFile } from "./intro-file";
import { createClip, type ClipPlayer } from "./clip";
import { introAct } from "./openings";
import { decodeIntroPictures } from "./pictures";
import { introPlace } from "./place";
import { renderSound } from "./sound";
import { createStage, type Stage } from "./stage";
import { beatsOf } from "./show";
import { AT_REST, clamp, mix, ramp, smooth } from "./timeline";
import type { Leaving } from "./painter";
import type { Scene } from "./types";
import type { Place } from "./lens";

export { introPlace };

export type IntroFilm = {
  /** From the beginning, also when it has played before. */
  play(): void;
  /** Straight to the finished card. Also shows that card without playing anything first. */
  skip(): void;
  /**
   * The page comes in round the card, whose place on it is being taken by a card of its own: a
   * film that is still running goes on meanwhile, with its light and its paper. `keep` is the part
   * of the frame that ends up on that card, in CSS pixels, and `round` its corners.
   */
  leave(ms: number, keep: Place, round: number): void;
  /**
   * How much stands under the finished card, up from the lower edge, in CSS pixels. Said at any
   * moment and as often as it changes: a film that is running takes it on before it lands.
   */
  keepClear(foot: number): void;
  /**
   * Stops it and gives everything back, for good: the canvas can never be drawn on again, so
   * another film needs another canvas. Safe to call twice.
   */
  dispose(): void;
};

/** What a file plays, or null for an opening this version of the app does not have. */
export function introScene(file: IntroFile): Scene | null {
  const act = isIntroOpening(file.opening) ? introAct(file.opening, file) : null;
  return act && { act, look: file.look, meta: file.meta, show: file.show };
}

/** Every kind of frame there is, so that none is met for the first time in the middle. */
function warmUp(scene: Scene): number[] {
  const { names, close, stamp, sweep } = beatsOf(scene);
  if (!scene.show) return [1.6, 2.3, 4.4, 5.6, 8.2, 8.9];
  return [
    1.6,
    2.3,
    names[0] - 0.8,
    names[1] + 0.04,
    (close[0] + close[1]) / 2,
    stamp,
    sweep[0] + 0.2,
  ];
}

type Options = {
  /** Fills its parent. The film watches the size of that itself. */
  canvas: HTMLCanvasElement;
  file: IntroFile;
  /**
   * Null is silent, and then no sound is made at all. Whoever made the context starts it; here it
   * is only listened to, so a switch that suspends it keeps its word.
   */
  audio: AudioContext | null;
  /** It ran to its end or was skipped: the canvas holds the finished card. */
  onEnd: () => void;
  /**
   * The finished card stands where it will stay, and the film may be told to `leave`. One that is
   * a single take says so while its paper is still falling, any other at its end. Not said by one
   * that was cut short: there the card is only put down, and `onEnd` is all there is to say.
   */
  onStands?: () => void;
  /** The context was lost or a draw threw. Nothing more is drawn. */
  onLost: () => void;
  /** Gives up on getting ready, and gives back whatever there is by then. */
  signal?: AbortSignal;
};

/**
 * A film ready to start at once, holding its first frame. Null without WebGL2, for an opening
 * this version does not have, and when a picture does not decode. Never rejects.
 */
export async function createIntroFilm(options: Options): Promise<IntroFilm | null> {
  let stage: Stage | null = null;
  try {
    const scene = introScene(options.file);
    if (!scene || options.signal?.aborted) return null;
    // First, so the shaders are built while the pictures decode.
    stage = createStage(options.canvas);
    const film = stage && (await load(stage, scene, options));
    if (film) return film;
  } catch (e) {
    console.error("introduction not ready", e);
  }
  stage?.dispose();
  return null;
}

function recordingOf({ take, pictures }: IntroFile) {
  return take && pictures.take && { ...take, bytes: pictures.take };
}

/** A phone's decoder can stay silent for good, and stopping it is what ends the wait for it. */
function stopOnAbort(signal: AbortSignal | undefined, player: ClipPlayer | null | undefined) {
  const stop = () => player?.stop();
  signal?.addEventListener("abort", stop, { once: true });
  return () => signal?.removeEventListener("abort", stop);
}

async function load(stage: Stage, scene: Scene, options: Options): Promise<IntroFilm | null> {
  const { file, audio, signal } = options;
  const player = file.clip && createClip(file.clip, file.pictures.clip ?? new Uint8Array());
  // The drawn shots are the film: without them there is nothing to show but the card.
  if (file.clip && !player) return null;
  const arrived = stopOnAbort(signal, player);
  let film: IntroFilm | null = null;
  try {
    const [{ pictures, release }, sound, moves] = await Promise.all([
      decodeIntroPictures(file),
      // A film without its sound is better than none.
      audio && renderSound(scene, undefined, recordingOf(file)).catch(() => null),
      // Said as a no rather than thrown: the pictures beside it still have to be given back.
      player?.ready().catch(() => false) ?? true,
    ]);
    try {
      const clip = player && file.clip && { player, prop: file.clip.prop };
      if (signal?.aborted || !moves || !stage.load(scene, pictures, clip ?? undefined)) return null;
      film = project(stage, scene, options, audio && sound && createVoice(audio, sound), player);
      return film;
    } finally {
      release();
    }
  } finally {
    // From here on the film itself is what lets go of it.
    arrived();
    if (!film) player?.stop();
  }
}

type Voice = {
  running: () => boolean;
  /** Plays from `at` seconds into it. */
  start: (at: number) => void;
  /** How much of it has been heard, or null when it was never started or has been stopped. */
  heard: () => number | null;
  fade: (seconds: number) => void;
};

function createVoice(audio: AudioContext, buffer: AudioBuffer): Voice {
  let now: { source: AudioBufferSourceNode; gain: GainNode; began: number } | null = null;
  // A Bluetooth speaker is heard a good while after it is told to play.
  const late = () => Math.min(0.35, audio.outputLatency || audio.baseLatency || 0);
  return {
    running: () => audio.state === "running",
    start(at) {
      const source = audio.createBufferSource();
      const gain = audio.createGain();
      source.buffer = buffer;
      source.connect(gain).connect(audio.destination);
      const when = audio.currentTime + 0.05;
      // Joining halfway, it has to be ahead of the picture by as long as it takes to be heard.
      const from = at > 0 ? at + 0.05 + late() : 0;
      source.start(when, from);
      now = { source, gain, began: when - from };
    },
    heard: () => now && audio.currentTime - now.began - late(),
    fade(seconds) {
      if (!now) return;
      const { source, gain } = now;
      now = null;
      gain.gain.cancelScheduledValues(audio.currentTime);
      gain.gain.setTargetAtTime(0, audio.currentTime, seconds / 3);
      source.stop(audio.currentTime + seconds * 2);
    },
  };
}

/**
 * Seconds into the film. The sound leads: it can start late, and be heard later still, so the
 * picture falls in with it while the screen is dark and then runs on by itself.
 */
function createClock(voice: Voice | null) {
  let from = 0;
  let synced = false;
  const start = (at: number) => {
    try {
      voice?.start(at);
    } catch {
      voice = null; // no sound, then
    }
  };
  return {
    restart(now: number) {
      from = now;
      synced = false;
      voice?.fade(0.05);
      start(0);
    },
    at(now: number) {
      const t = (now - from) / 1000;
      if (!voice) return t;
      if (!voice.running()) {
        if (!synced && t < 0.4) return 0;
        synced = true;
        // Left alone it would go on from here whenever the context does, behind the picture.
        voice.fade(0);
        return t;
      }
      const heard = voice.heard();
      if (heard === null) {
        start(t);
        return t;
      }
      if (!synced) {
        synced = true;
        from = now - heard * 1000;
        return heard;
      }
      if (t < 0.45) from += (t - heard) * 1000 * 0.12;
      return t;
    },
    fade: (seconds: number) => voice?.fade(seconds),
  };
}

/** Plays a loaded stage. Null if its context was lost on the way here. */
function project(
  stage: Stage,
  scene: Scene,
  { canvas, file, onEnd, onStands, onLost }: Options,
  voice: Voice | null,
  clip: ClipPlayer | null | undefined,
): IntroFilm | null {
  const box = canvas.parentElement ?? canvas;
  const { end, close } = beatsOf(scene);
  const stands = file.meta.whole ? close[0] : end;
  const clock = createClock(voice);
  const size = { w: 0, h: 0, dpr: Math.min(2, devicePixelRatio || 1) };
  let foot = 0;
  const restingPlace = () => introPlace(size.w, size.h, file.meta, foot);
  const settle = () => stage.place(introPlace(size.w, size.h, file.meta), restingPlace());
  let raf = 0;
  let playing = false;
  /** The clip has been stopped or has run, so the next time it has to start over. */
  let used = false;
  let finished = false;
  let stood = false;
  /** Its way out. `from` is null until the next frame, which is when the page's own half starts. */
  let way: {
    from: number | null;
    ms: number;
    keep: Place;
    round: number;
    cut: boolean;
  } | null = null;
  /** It was cut short, and the picture it was cut at is still in hand. */
  let cut = false;
  /** Disposed, or lost. */
  let over = false;
  let disposed = false;
  /** The moment on the canvas. */
  let shown = 0;
  let last = 0;
  let slow = 0;

  /** Takes on the size there is now. True if that wiped the canvas. */
  function fit(dpr = size.dpr) {
    const w = box.clientWidth;
    const h = box.clientHeight;
    // Not laid out, or too low to hold a card: the size it had will do until that changes.
    if (w < 1 || h <= 132) return false;
    if (w === size.w && h === size.h && dpr === size.dpr) return false;
    Object.assign(size, { w, h, dpr });
    stage.resize(w, h, dpr);
    settle();
    return true;
  }
  const paint = (t: number) => {
    shown = t;
    stage.advance(t);
    stage.draw(t, leaving());
  };
  /** How far it is on its way out, or nothing while nobody has told it to go. */
  function leaving(): Leaving | undefined {
    if (!way) return undefined;
    const gone = way.from === null ? 0 : clamp((last - way.from) / way.ms);
    // The card on the page has the shape of the page's cards, and this one may be taller. Pared
    // down on the way there, so the last picture of it is as big as what it lies on.
    const at = smooth(ramp(gone, 0, 0.7));
    const all = restingPlace();
    const { keep } = way;
    return {
      gone,
      keep: [
        mix(all.x, keep.x, at),
        mix(all.y, keep.y, at),
        mix(all.x + all.w, keep.x + keep.w, at),
        mix(all.y + all.h, keep.y + keep.h, at),
      ],
      round: way.round,
      kept: way.cut ? 1 - smooth(ramp(gone, 0, 0.45)) : 0,
    };
  }
  function standing() {
    if (stood) return;
    stood = true;
    onStands?.();
  }

  function halt() {
    cancelAnimationFrame(raf);
    playing = false;
  }
  function release() {
    halt();
    over = true;
    watcher.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
    canvas.removeEventListener("webglcontextlost", lose);
  }
  function lose() {
    if (over) return;
    release();
    clock.fade(0.12);
    onLost();
  }
  /** Every draw goes through here once the film is out: one that throws is the end of it. */
  function attempt(draw: () => void) {
    if (over) return false;
    try {
      draw();
      return true;
    } catch (e) {
      console.error("introduction stopped", e);
      lose();
      return false;
    }
  }

  /** A skip cuts the sound short; a film that ran to its end lets the last notes ring. */
  function finish(skipped: boolean) {
    cut = skipped && playing;
    halt();
    if (skipped) clock.fade(0.12);
    // What it is cut off at, drawn once more: nothing says a picture is still there after it has
    // been shown.
    if (cut)
      attempt(() => {
        paint(shown);
        stage.keep();
      });
    clip?.stop();
    used = true;
    if (!attempt(() => paint(end + AT_REST))) return;
    finished = true;
    // It was on its way out already, and nobody else goes on with that. Told to go from here on,
    // it sees to it itself.
    if (way) raf = requestAnimationFrame(linger);
    if (!skipped) standing();
    onEnd();
  }

  /** The finished card, for as long as what is round it takes to go. */
  function linger(now: number) {
    if (!way) return;
    last = now;
    way.from ??= now;
    if (attempt(() => paint(shown)) && now - way.from < way.ms) raf = requestAnimationFrame(linger);
  }

  function tick(now: number) {
    const t = clock.at(now);
    // A phone that cannot keep up gets fewer pixels, not fewer frames.
    const gap = now - last;
    last = now;
    slow = gap > 26 && gap < 200 ? slow + 1 : Math.max(0, slow - 0.25);
    const tired = slow > 7 && size.dpr > 1;
    if (tired) slow = 0;
    if (way) way.from ??= now;
    if (t >= end) {
      finish(false);
      return;
    }
    // Without its moving picture the figure would stand still for the rest of the film.
    if (clip?.broken()) {
      lose();
      return;
    }
    const drawn = attempt(() => {
      if (tired) fit(Math.max(1, size.dpr - 0.5));
      paint(Math.max(0, t));
    });
    if (!drawn) return;
    raf = requestAnimationFrame(tick);
    if (t >= stands) standing();
  }

  // Frames stop on a hidden page, so the film would hang where it was.
  const onVisibility = () => {
    if (document.hidden && playing) finish(true);
  };
  const watcher = new ResizeObserver(() =>
    // Now rather than with the next frame: after the end there is none, and until it comes the
    // screen would be black.
    attempt(() => {
      if (fit()) paint(shown);
    }),
  );
  const film: IntroFilm = {
    play() {
      if (over) return;
      halt();
      if (used) {
        clip?.rewind();
        stage.rewind();
      }
      used = true;
      finished = stood = false;
      way = null;
      playing = true;
      if (document.hidden) {
        // Not before this has returned: the end may not come ahead of the beginning.
        void Promise.resolve().then(onVisibility);
        return;
      }
      last = performance.now();
      slow = 0;
      clock.restart(last);
      raf = requestAnimationFrame(tick);
    },
    skip() {
      if (!over && !finished) finish(true);
    },
    leave(ms, keep, round) {
      if (over || way) return;
      way = { from: null, ms, keep, round, cut };
      if (!playing) raf = requestAnimationFrame(linger);
    },
    keepClear(px) {
      if (over || px === foot) return;
      foot = px;
      settle();
      // One that is running draws the next frame by itself.
      if (!playing) attempt(() => paint(shown));
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      release();
      clip?.stop();
      stage.dispose();
      // Over the finished card this goes slowly, or it would bite off the last chord.
      clock.fade(finished ? 1.2 : 0.12);
    },
  };

  fit();
  for (const t of warmUp(scene)) stage.draw(t);
  stage.finish();
  paint(0);
  if (stage.lost()) return null;
  watcher.observe(box);
  document.addEventListener("visibilitychange", onVisibility);
  canvas.addEventListener("webglcontextlost", lose);
  return film;
}
