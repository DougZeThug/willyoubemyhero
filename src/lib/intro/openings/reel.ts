// Plays an opening that is written down in the film's own file.
import type { Reel, ReelPool, ReelSpray, ReelThing, Track } from "../reel-script";
import type { Kit } from "../sound";
import { clamp, lastPassed, mix, nth, ramp, rnd, smooth } from "../timeline";
import type { Act, Pool, Put, Spot, Thing } from "../types";

/** What a track says at `t`: its first value before it begins, its last after it ends. */
export function trackAt(track: Track, t: number): number {
  if (typeof track === "number") return track;
  let low = 0;
  let high = track.length / 2 - 1;
  if (!(t > nth(track, 0))) return nth(track, 1);
  if (t >= nth(track, high * 2)) return nth(track, high * 2 + 1);
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (nth(track, mid * 2) <= t) low = mid;
    else high = mid;
  }
  const from = nth(track, low * 2);
  const to = nth(track, high * 2);
  return mix(nth(track, low * 2 + 1), nth(track, high * 2 + 1), clamp((t - from) / (to - from)));
}

const poolAt = (p: ReelPool, t: number): Required<Pool> => ({
  x: trackAt(p.x, t),
  y: trackAt(p.y, t),
  r: trackAt(p.r, t),
  shape: trackAt(p.shape, t),
  k: trackAt(p.k, t),
});

function thingAt(o: ReelThing, t: number): Thing {
  const now = (track: Track | undefined) => (track === undefined ? undefined : trackAt(track, t));
  const [x, y] = [trackAt(o.x, t), trackAt(o.y, t)];
  const { prop } = o;
  const [piece, ball] =
    prop === "pong" || prop === "basket" ? [undefined, prop] : [prop, undefined];
  return {
    prop: piece,
    ball,
    x,
    y,
    z: trackAt(o.z, t),
    r: o.r === undefined ? undefined : o.r * (now(o.scale) ?? 1),
    dir: ball && [x - trackAt(o.x, t - 1 / 60), y - trackAt(o.y, t - 1 / 60)],
    scale: now(o.scale),
    turn: now(o.turn),
    sx: now(o.sx),
    sy: now(o.sy),
    alpha: now(o.alpha),
    light: now(o.light),
    shade: o.shade,
    behind: o.behind,
    held: o.held,
    hole: o.hole && t >= o.hole.from ? o.hole.at : undefined,
    shadow: o.shadow && {
      x: trackAt(o.shadow.x, t),
      y: trackAt(o.shadow.y, t),
      z: trackAt(o.shadow.z, t),
      size: trackAt(o.shadow.size, t),
      k: trackAt(o.shadow.k, t),
    },
    wipe: o.wipe && { way: o.wipe.way, k: trackAt(o.wipe.k, t), soft: o.wipe.soft },
  };
}

function spraying(o: ReelSpray, t: number, put: Put) {
  if (t < o.at || t > o.at + o.over + o.life) return;
  for (let i = 0; i < o.n; i++) {
    const r = o.seed + i * 1.37;
    const born = o.at + (o.over * (i + rnd(r + 9))) / o.n;
    const life = o.life * (0.6 + 0.4 * rnd(r + 1));
    const s = t - born;
    if (s < 0 || s > life) continue;
    const way = o.aim + (rnd(r + 2) * 2 - 1) * o.fan;
    const v = o.power * mix(o.even, 1, rnd(r + 3));
    const slowed = (1 - Math.exp(-o.drag * s)) / o.drag;
    const vx = Math.sin(way) * v * Math.exp(-o.drag * s);
    const vy = -Math.cos(way) * v * Math.exp(-o.drag * s) + o.g * s;
    const age = s / life;
    put({
      x: trackAt(o.x, born) + (rnd(r + 4) - 0.5) * o.area[0] + Math.sin(way) * v * slowed,
      y:
        trackAt(o.y, born) +
        (rnd(r + 5) - 0.5) * o.area[1] -
        Math.cos(way) * v * slowed +
        0.5 * o.g * s * s,
      z: o.z,
      size: mix(o.size[0], o.size[1], age) * (0.6 + 0.8 * rnd(r + 6)),
      color: nth(o.colors, Math.floor(rnd(r + 7) * o.colors.length)),
      alpha:
        o.alpha *
        (o.fade[0] > 0 ? smooth(ramp(age, 0, o.fade[0])) : 1) *
        (o.fade[1] > 0 ? 1 - smooth(ramp(age, 1 - o.fade[1], 1)) : 1),
      kind: o.kind,
      angle: o.stretch < 0 ? Math.atan2(vy, vx) : (rnd(r + 8) - 0.5) * 6.3 * +!!o.spin + o.spin * s,
      stretch: o.stretch < 0 ? clamp(-o.stretch * Math.hypot(vx, vy) * 0.1, 1, 14) : o.stretch,
    });
  }
}

function sounding({ sounds }: Reel, { tone, hiss }: Kit) {
  for (const s of sounds)
    if (s.make === "tone") tone(s.at, s.f0, s.f1, s.dur, s.peak, s);
    else hiss(s.at, s.dur, s.peak, s.f0, s.f1, s);
}

export function reel(script: Reel): Act {
  const { camera, player, enter, digits, spots } = script;
  return {
    open: {
      beats: script.beats,
      plip: script.plip,
      thuds: script.thuds,
      blur: (t) => trackAt(script.blur, t),
      warm: script.warm,
      withPlayer:
        player && ((t) => [trackAt(player.x, t), trackAt(player.y, t), trackAt(player.z, t)]),
      camera: (t) => ({
        fx: trackAt(camera.fx, t),
        fy: trackAt(camera.fy, t),
        zoom: trackAt(camera.zoom, t),
        eye: [trackAt(camera.ex, t), trackAt(camera.ey, t), trackAt(camera.ez, t)],
      }),
      pool: (t) => poolAt(script.pool, t),
      digits: digits && {
        quad: digits.quad,
        text: (t) =>
          nth(
            digits.shows,
            Math.max(
              0,
              lastPassed(
                digits.shows.map(([from]) => from),
                t,
              ),
            ),
          )[1],
      },
      sound: (kit) => sounding(script, kit),
    },
    enter:
      enter && ((near) => [enter[0] * (1 - near), enter[1] * (1 - near), mix(enter[2], 45, near)]),
    spots: (t) => spots.map((s): Spot => ({ ...poolAt(s, t), color: s.color, edge: s.edge })),
    things: (t) =>
      script.things.filter(({ show }) => t >= show[0] && t < show[1]).map((o) => thingAt(o, t)),
    bits: (t, _f, put) => {
      for (const s of script.sprays) spraying(s, t, put);
    },
  };
}
