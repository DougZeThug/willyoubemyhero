// The whole introduction as one piece of sound, made on the phone before the film starts.
// One finished buffer rather than live notes, so it cannot drift from the picture.
import { drum } from "./noises";
import type { Show } from "./show-script";
import { T, nth, rnd } from "./timeline";
import type { Track } from "./tracks";
import type { Scene } from "./types";

/** Longer than the film: the last notes ring on over the finished card. */
const LENGTH = 12;

export type ToneOptions = {
  type?: OscillatorType;
  attack?: number;
  wet?: number;
  pan?: number;
  glide?: number;
  cut?: number;
  heavy?: boolean;
};
export type HissOptions = {
  type?: BiquadFilterType;
  q?: number;
  attack?: number;
  wet?: number;
  pan?: number;
};
/** What an opening makes its sounds with: something that rings, and something that rushes. */
export type Kit = {
  tone: (at: number, f0: number, f1: number, dur: number, peak: number, o?: ToneOptions) => void;
  hiss: (at: number, dur: number, peak: number, f0: number, f1: number, o?: HissOptions) => void;
};

type Desk = Kit & {
  ac: OfflineAudioContext;
  noise: AudioBuffer;
  /** Everything heard goes in here, and some of it into the garden as well. */
  out: AudioNode;
  roomIn: AudioNode;
  voice: (
    at: number,
    peak: number,
    attack: number,
    decay: number,
    wet?: number,
    pan?: number,
  ) => GainNode;
};

function whiteNoise(ac: OfflineAudioContext, rate: number) {
  const noise = ac.createBuffer(1, rate * 4, rate);
  const data = noise.getChannelData(0);
  // the same noise every time, so every phone plays the same film
  let seed = 7;
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 16807) % 2147483647;
    data[i] = (seed / 2147483647) * 2 - 1;
  }
  return noise;
}

/** An open garden at night: a short slap off the house, then a long dark tail. */
function garden(ac: OfflineAudioContext, noise: AudioBuffer, rate: number) {
  const nd = noise.getChannelData(0);
  const ir = ac.createBuffer(2, rate * 2.2, rate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let low = 0;
    for (let i = 0; i < d.length; i++) {
      const s = i / rate;
      const k = 0.5 * Math.exp(-s * 2.4) + (s < 0.09 ? 0.8 * Math.exp(-s * 30) : 0);
      const raw = nd[(i * (c ? 3 : 1) + c * 977) % nd.length] ?? 0;
      low += (raw - low) * Math.max(0.07, 0.6 * Math.exp(-s * 3));
      d[i] = low * k;
    }
  }
  const room = ac.createConvolver();
  room.buffer = ir;
  return room;
}

/** Phone speakers have no bass. Driven hard, a low thump grows the overtones they can play. */
function phoneBass(ac: OfflineAudioContext, out: AudioNode) {
  const drive = ac.createWaveShaper();
  drive.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * 3.4) * 0.8);
  drive.oversample = "2x";
  const driven = ac.createGain();
  driven.gain.value = 0.62;
  const thin = ac.createBiquadFilter();
  thin.type = "highpass";
  thin.frequency.value = 150;
  drive.connect(thin).connect(driven).connect(out);
  return drive;
}

function createDesk(ac: OfflineAudioContext, rate: number): Desk {
  const out = ac.createDynamicsCompressor();
  out.threshold.value = -14;
  out.knee.value = 10;
  out.ratio.value = 5;
  out.attack.value = 0.003;
  out.release.value = 0.16;
  const master = ac.createGain();
  master.gain.value = 1.05;
  out.connect(master).connect(ac.destination);

  const noise = whiteNoise(ac, rate);
  const room = garden(ac, noise, rate);
  const roomIn = ac.createGain();
  roomIn.connect(room).connect(out);
  const drive = phoneBass(ac, out);

  const voice: Desk["voice"] = (at, peak, attack, decay, wet = 0.2, pan = 0) => {
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(peak, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    const p = ac.createStereoPanner();
    p.pan.value = pan;
    g.connect(p);
    p.connect(out);
    if (wet > 0) {
      const w = ac.createGain();
      w.gain.value = wet;
      p.connect(w).connect(roomIn);
    }
    return g;
  };
  const tone: Kit["tone"] = (at, f0, f1, dur, peak, o = {}) => {
    const into = voice(at, peak, o.attack ?? 0.002, dur, o.wet, o.pan);
    if (o.heavy) into.connect(drive);
    const osc = ac.createOscillator();
    osc.type = o.type ?? "sine";
    osc.frequency.setValueAtTime(f0, at);
    osc.frequency.exponentialRampToValueAtTime(f1, at + (o.glide ?? dur));
    if (o.cut) {
      const f = ac.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = o.cut;
      osc.connect(f).connect(into);
    } else osc.connect(into);
    osc.start(at);
    osc.stop(at + (o.attack ?? 0) + dur + 0.05);
  };
  const hiss: Kit["hiss"] = (at, dur, peak, f0, f1, o = {}) => {
    const into = voice(at, peak, o.attack ?? 0.002, dur, o.wet, o.pan);
    const src = ac.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const f = ac.createBiquadFilter();
    f.type = o.type ?? "bandpass";
    f.Q.value = o.q ?? 0.8;
    f.frequency.setValueAtTime(f0, at);
    f.frequency.exponentialRampToValueAtTime(f1, at + (o.attack ?? 0) + dur);
    src.connect(f).connect(into);
    src.start(at, rnd(at * 31) * 3);
    src.stop(at + (o.attack ?? 0) + dur + 0.05);
  };
  return { ac, noise, out, roomIn, voice, tone, hiss };
}

type Level = readonly [at: number, level: number];

/** How loud the crowd is at `s`, straight from one point to the next. */
function levelAt(points: readonly Level[], s: number) {
  for (let k = 1; k < points.length; k++) {
    const [t0, a] = nth(points, k - 1);
    const [t1, b] = nth(points, k);
    if (s >= t0 && s < t1) return a + ((b - a) * (s - t0)) / (t1 - t0);
  }
  return nth(points, points.length - 1)[1];
}

/** People. Noise through the bands a shouting voice sits in, each breathing on its own. */
function crowd({ ac, noise, out, roomIn }: Desk, points: readonly Level[]) {
  const bands = [
    [340, 0.5],
    [520, 0.9],
    [760, 1],
    [1080, 0.8],
    [1500, 0.5],
    [2300, 0.22],
  ] as const;
  bands.forEach(([f, weight], i) => {
    const src = ac.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    src.playbackRate.value = 0.8 + i * 0.07;
    const b = ac.createBiquadFilter();
    b.type = "bandpass";
    b.frequency.value = f;
    b.Q.value = 2.6;
    const g = ac.createGain();
    const step = 0.09;
    g.gain.setValueAtTime(0, 0);
    for (let s = 0; s < LENGTH; s += step)
      g.gain.linearRampToValueAtTime(
        levelAt(points, s) * weight * (0.62 + 0.76 * rnd(s * 13.7 + i * 5.1)),
        s + step,
      );
    const p = ac.createStereoPanner();
    p.pan.value = i % 2 ? 0.55 - i * 0.06 : -0.55 + i * 0.06;
    src.connect(b).connect(g).connect(p);
    p.connect(out);
    const w = ac.createGain();
    w.gain.value = 0.35;
    p.connect(w).connect(roomIn);
    src.start(0, i * 0.55);
  });
}

function people(desk: Desk, plip: number) {
  const { tone, hiss } = desk;
  const [b0, b1, b2] = T.boom;
  crowd(desk, [
    [0, 0.035],
    [plip, 0.06],
    [Math.min(plip + 0.12, b0 - 0.02), 0.012],
    [b0, 0.012],
    [b0 + 0.25, 0.14],
    [b1 + 0.25, 0.24],
    [b2 + 0.35, 0.5],
    [4.2, 0.3],
    [T.name[0] - 0.34, 0.34],
    [T.name[0] - 0.16, 0.03],
    [T.name[0] + 0.02, 0.04],
    [T.name[1], 0.22],
    [T.name[1] + 0.35, 0.72],
    [6.5, 0.46],
    [T.close[0], 0.26],
    [T.stamp - 0.05, 0.14],
    [T.stamp + 0.35, 0.38],
    [10.4, 0.1],
    [11.6, 0],
  ]);
  // whistles and hands
  for (const [at, f, pan] of [
    [b2 + 0.5, 2100, -0.6],
    [4.1, 2500, 0.5],
    [T.name[1] + 0.35, 2300, 0.65],
    [6.3, 1950, -0.5],
    [T.stamp + 0.3, 2400, 0.4],
  ] as const) {
    tone(at, f * 0.72, f * 1.12, 0.16, 0.05, { attack: 0.05, wet: 0.7, pan });
    tone(at + 0.2, f * 1.12, f * 0.8, 0.24, 0.045, { attack: 0.03, wet: 0.7, pan });
  }
  for (let i = 0; i < 90; i++) {
    const at = b2 + 0.2 + rnd(i * 3.3) * 5.8;
    hiss(at, 0.018 + rnd(i) * 0.012, 0.035 + 0.05 * rnd(i * 7.7), 1100 + 1500 * rnd(i * 1.9), 900, {
      q: 1.3,
      wet: 0.5,
      pan: rnd(i * 5.5) * 1.8 - 0.9,
    });
  }
}

/** The pull before the lights, and before the name. */
function pulls({ tone, hiss }: Kit, plip: number) {
  const gap = Math.min(plip + 0.2, T.boom[0] - 0.3);
  hiss(gap, 0.05, 0.2, 260, 1500, { attack: T.boom[0] - gap - 0.02, q: 1.2, wet: 0 });
  hiss(T.name[0] - 0.95, 0.03, 0.26, 300, 5200, { attack: 0.84, q: 0.9, wet: 0.1 });
  tone(T.name[0] - 0.95, 73, 220, 0.03, 0.13, {
    type: "sawtooth",
    attack: 0.84,
    glide: 0.84,
    cut: 700,
    wet: 0.2,
  });
}

/** Floodlights: a big switch thrown, and the hum after it. */
function floodlights({ tone, hiss }: Kit) {
  T.boom.forEach((at, i) => {
    const big = i === 2 ? 1 : 0.68;
    const pan = nth([-0.5, 0.5, 0], i);
    tone(at, 150, 36, 0.62 + i * 0.25, 0.95 * big, { wet: 0.3, glide: 0.3, heavy: true });
    tone(at, 62, 31, 0.9 + i * 0.3, 0.55 * big, { wet: 0.1, glide: 0.5 });
    hiss(at, 0.05, 0.75 * big, 2400, 700, { q: 0.5, wet: 0.65, pan });
    for (const [k, f] of [417, 1033, 1731, 2611].entries())
      tone(at, f, f * 0.992, 0.22 - k * 0.035, 0.12 * big, { wet: 0.7, pan });
    hiss(at + 0.05, 0.02, 0.2 * big, 5200, 4200, { q: 2, wet: 0.5, pan });
    tone(at + 0.03, 120, 119, 1.3, 0.05, { type: "sawtooth", cut: 900, wet: 0.1, pan });
  });
}

/** Feet and drums under the walk. */
function drums(kit: Kit) {
  const b2 = T.boom[2];
  const clap = (at: number, k: number) => {
    for (const d of [0, 0.011, 0.024])
      kit.hiss(at + d, 0.06, 0.3 * k, 1700, 1100, { q: 0.9, wet: 0.7, pan: d * 14 - 0.15 });
  };
  const beat = (T.name[0] - b2) / 4;
  for (let i = 0; i < 4; i++) {
    const at = b2 + i * beat;
    if (i > 0) drum(kit, at, 0.75 + i * 0.08);
    drum(kit, at + beat * 0.5, 0.6 + i * 0.08);
    if (i > 0) clap(at + beat * 0.75, 0.5 + i * 0.12);
  }
  for (let i = 0; i < 5; i++) drum(kit, T.name[0] - 0.42 + i * 0.06, 0.2 + i * 0.08);
  for (let i = 0; i < 3; i++) {
    const at = T.name[1] + 0.36 + i * beat;
    drum(kit, at, 0.55);
    drum(kit, at + beat * 0.5, 0.45);
    clap(at + beat * 0.75, 0.45);
  }
}

/** Two of every note, a hair apart, sliding up into it as horns do. */
function chord(
  { ac, voice }: Desk,
  at: number,
  notes: readonly number[],
  dur: number,
  peak: number,
  bright = 2600,
  type: OscillatorType = "sawtooth",
  attack = 0.018,
) {
  for (const [i, f] of notes.entries())
    for (const det of [-7, 5]) {
      const into = voice(at, peak / notes.length, attack, dur, 0.4, i % 2 ? 0.3 : -0.3);
      const osc = ac.createOscillator();
      osc.type = type;
      osc.frequency.value = f;
      osc.detune.setValueAtTime(det - 60, at);
      osc.detune.linearRampToValueAtTime(det, at + 0.05);
      const lp = ac.createBiquadFilter();
      lp.type = "lowpass";
      lp.Q.value = 1.4;
      lp.frequency.setValueAtTime(300, at);
      lp.frequency.exponentialRampToValueAtTime(bright, at + 0.05);
      lp.frequency.exponentialRampToValueAtTime(420, at + dur);
      osc.connect(lp).connect(into);
      osc.start(at);
      osc.stop(at + attack + dur + 0.1);
    }
}

/** D, then up to F, then home. */
function fanfare(desk: Desk, key: number) {
  const at = (...notes: number[]) => notes.map((f) => f * key);
  chord(desk, T.boom[2], at(73.4, 146.8, 220), 1.5, 0.62, 1500);
  chord(desk, T.name[0], at(73.4, 146.8, 220, 293.7), 0.34, 0.95);
  chord(desk, T.name[1], at(87.3, 174.6, 261.6, 349.2), 1.35, 1.05, 3200);
  chord(desk, T.stamp, at(73.4, 146.8, 220, 293.7, 370), 1.9, 0.8, 3000);
}

/** A slab of metal coming down. */
function slab({ tone, hiss }: Kit, key: number, at: number, k: number, base: number) {
  tone(at, 170, 38, 0.6, 1.1 * k, { wet: 0.25, glide: 0.2, heavy: true });
  hiss(at, 0.11, 1.25 * k, 3400, 600, { q: 0.4, wet: 0.6 });
  for (const [i, m] of [1, 2.76, 4.07, 5.4, 7.2, 8.93].entries())
    tone(at, base * key * m, base * key * m * 0.996, 0.85 - i * 0.11, (0.3 * k) / (1 + i * 0.35), {
      wet: 0.5,
      pan: i % 2 ? 0.3 : -0.3,
    });
}

/** The name, then the card closing: board on board, the stamp, and the foil. */
function nameAndCard(desk: Desk, key: number) {
  const { tone, hiss } = desk;
  slab(desk, key, T.name[0], 0.9, 262);
  slab(desk, key, T.name[1], 1.05, 208);
  // the light that runs along the letters
  hiss(T.name[1] + 0.3, 0.3, 0.07, 5000, 9500, { attack: 0.5, q: 1.4, wet: 0.5 });

  hiss(T.close[0], 0.5, 0.2, 3600, 380, { attack: 0.35, q: 0.7, wet: 0.2 });
  Object.values(T.pieces).forEach((at, i) => {
    const pan = nth([0, -0.5, -0.4, 0.5, 0], i);
    hiss(at, 0.03, 0.5, 2300 + i * 220, 1200, { q: 0.8, wet: 0.3, pan });
    tone(at, 330 + i * 30, 180, 0.05, 0.36, { wet: 0.25 });
  });
  slab(desk, key, T.stamp, 0.72, 294);
  [1174.7, 1480, 1760, 2349.3, 2960, 3520].forEach((f, i) =>
    tone(T.sweep[0] + 0.05 + i * 0.075, f * key, f * key, 0.9, 0.055, {
      attack: 0.008,
      wet: 0.9,
      pan: -0.6 + i * 0.24,
    }),
  );
  hiss(T.sweep[0], 0.5, 0.06, 6000, 11000, { attack: 0.4, q: 1.5, wet: 0.5 });
}

const levels = (track: Track): Level[] =>
  typeof track === "number"
    ? [
        [0, track],
        [LENGTH, track],
      ]
    : Array.from({ length: track.length / 2 }, (_, i) => [
        nth(track, i * 2),
        nth(track, i * 2 + 1),
      ]);

/** What a film writes down beyond single sounds: the people, and chords that open up and close. */
function ownSound(desk: Desk, show: Show) {
  crowd(desk, levels(show.crowd));
  for (const c of show.chords)
    chord(desk, c.at, c.notes, c.dur, c.peak, c.bright, c.type, c.attack);
}

export type Recording = { bytes: Uint8Array; from: number; peak: number };

/** A film whose recording will not decode has its own sounds left. */
async function recorded(ac: OfflineAudioContext, { bytes, from, peak }: Recording) {
  const heard = await ac.decodeAudioData(bytes.slice().buffer).catch(() => null);
  if (!heard) return;
  const source = ac.createBufferSource();
  source.buffer = heard;
  const gain = ac.createGain();
  gain.gain.value = peak;
  source.connect(gain).connect(ac.destination);
  source.start(from);
}

/** Where everything lands at once a peak can go past full: then all of it a touch quieter. */
function settle(heard: AudioBuffer) {
  const sides = [heard.getChannelData(0), heard.getChannelData(1)];
  let peak = 0;
  for (const d of sides) for (const v of d) peak = Math.max(peak, Math.abs(v));
  if (peak <= 0.99) return heard;
  const quieter = 0.99 / peak;
  for (const d of sides) for (let i = 0; i < d.length; i++) d[i] = (d[i] ?? 0) * quieter;
  return heard;
}

export async function renderSound(
  { act, look, show }: Pick<Scene, "act" | "look" | "show">,
  rate = 44100,
  take?: Recording,
): Promise<AudioBuffer> {
  const ac = new OfflineAudioContext(2, LENGTH * rate, rate);
  const desk = createDesk(ac, rate);
  if (take) await recorded(ac, take);
  const { plip } = act.open;
  const key = 2 ** (look.tone / 12);
  act.open.sound(desk);
  if (show) {
    ownSound(desk, show);
    return settle(await ac.startRendering());
  }
  people(desk, plip);
  pulls(desk, plip);
  floodlights(desk);
  drums(desk);
  fanfare(desk, key);
  nameAndCard(desk, key);
  return settle(await ac.startRendering());
}
