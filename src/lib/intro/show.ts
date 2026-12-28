// Plays the half of a film that its own file writes down: any moment of it, worked out from the
// moment alone, in the same terms as the half that every other film shares.
import type { Show } from "./show-script";
import { BEATS, clamp, frameAt, hit, mix, nth, outCubic, ramp, smooth, T } from "./timeline";
import type { Frame } from "./timeline";
import { trackAt } from "./tracks";
import type { P, Scene } from "./types";

export const beatsOf = ({ show }: Pick<Scene, "show">) => show?.beats ?? BEATS;

function shown(t: number, scene: Scene, show: Show): Frame {
  const { beats, camera, lamps, key, figure, air, grade, iris, warp } = show;
  const closing = trackAt(show.closing, t);
  const open = 1 - closing;
  const shake = trackAt(camera.shake, t);
  const whole = (n: number) => mix(n, 1, closing);
  const real = trackAt(show.real, t);
  return {
    ...frameAt(t, scene),
    closing,
    show: open,
    opening: false,
    camera: {
      fx: trackAt(camera.fx, t),
      fy: trackAt(camera.fy, t),
      zoom: trackAt(camera.zoom, t),
      eye: [trackAt(camera.ex, t), trackAt(camera.ey, t), trackAt(camera.ez, t)],
      jx: shake * Math.sin(t * 91),
      jy: shake * Math.cos(t * 113 + 1),
      // a card that is dealt goes on turning when it is a whole card already
      roll: trackAt(camera.roll, t),
    },
    strings: trackAt(air.strings, t),
    ambient: trackAt(show.ambient.k, t),
    ambientColor: show.ambient.color,
    pool: { x: 0, y: 0, r: 1, k: 0 },
    lights: 0,
    glow: 0,
    lampL: trackAt(lamps.l, t) * open,
    lampR: trackAt(lamps.r, t) * open,
    lampC: trackAt(lamps.c, t) * open,
    tilt: [trackAt(lamps.tiltL, t), trackAt(lamps.tiltR, t)],
    board: trackAt(air.board, t) * open,
    key: trackAt(key.climb, t),
    keyLight: { ...key, k: trackAt(key.k, t) },
    pop: 0,
    player: {
      on: true,
      at: [trackAt(figure.x, t) * open, trackAt(figure.y, t) * open, trackAt(figure.z, t) * open],
    },
    figure: {
      turn: trackAt(figure.turn, t) * open,
      sx: whole(trackAt(figure.sx, t)),
      sy: whole(trackAt(figure.sy, t)),
      alpha: whole(trackAt(figure.alpha, t)),
      shade: whole(trackAt(figure.shade, t)),
      pivot: figure.pivot,
      real: Math.max(real, trackAt(figure.printed ?? 0, t)),
    },
    smoke: trackAt(air.smoke, t) * open,
    real,
    blur: trackAt(air.blur, t) * open,
    flash: trackAt(air.flash, t),
    flashColor: air.flashColor,
    grain: trackAt(air.grain, t) * open,
    vig: trackAt(air.vig, t) * open,
    grade: grade ? [...grade.color, trackAt(grade.k, t) * open] : [1, 1, 1, 0],
    lines: show.lines === undefined ? 0 : trackAt(show.lines, t) * open,
    iris: iris && [
      trackAt(iris.l, t),
      trackAt(iris.t, t),
      trackAt(iris.r, t),
      trackAt(iris.b, t),
      trackAt(iris.soft, t),
      trackAt(iris.round, t),
    ],
    warp: warp ? [trackAt(warp.x, t), trackAt(warp.y, t)] : [1, 1],
    sweep: ramp(t, beats.sweep[0], beats.sweep[1]),
    printed: ramp(t, beats.stamp - 0.02, beats.stamp + 0.1),
  };
}

/**
 * How much of the picture shows where the opening hands over to the show. Camera, light and paper all
 * change there at once, so the one goes dark and the other comes out of the same dark. A film whose
 * two halves are one take says so, and nothing goes dark.
 */
export function seamAt(t: number, { show }: Pick<Scene, "show">): number {
  if (!show || show.join) return 1;
  const gone = smooth(ramp(t, show.from - 0.26, show.from - 0.02));
  const back = smooth(ramp(t, show.from, show.from + 0.12));
  return t < show.from ? 1 - gone : back;
}

/** Everything the stage draws at time `t`, whichever way this film tells its second half. */
export function frameOf(t: number, scene: Scene): Frame {
  return scene.show && t >= scene.show.from ? shown(t, scene, scene.show) : frameAt(t, scene);
}

/** One part of the card's own frame on its way to where it belongs. */
type Piece = {
  /** The shade it has in the frame's map. */
  id: number;
  off: readonly [number, number, number];
  turn: number;
  sx: number;
  sy: number;
  pivot: P;
  alpha: number;
  glow: number;
};

const PIECES = [
  { id: 0, at: T.pieces.edge, from: [0, 0, 520] },
  { id: 50, at: T.pieces.column, from: [-420, 40, 380] },
  { id: 100, at: T.pieces.tag, from: [-300, -260, 420] },
  { id: 150, at: T.pieces.crest, from: [320, -260, 460] },
  { id: 200, at: T.pieces.plate, from: [0, 420, 380] },
  { id: 250, at: T.pieces.plate + 0.1, from: [0, 0, 0] }, // print that lies over the edge of the picture
] as const;

/** The parts of the frame that show at this moment. */
export function piecesAt(t: number, { show }: Pick<Scene, "show">): Piece[] {
  if (show)
    return show.pieces.flatMap((p, i) => {
      const alpha = trackAt(p.alpha, t);
      if (alpha <= 0) return [];
      return {
        id: nth(PIECES, i).id,
        off: [trackAt(p.x, t), trackAt(p.y, t), trackAt(p.z, t)],
        turn: trackAt(p.turn, t),
        sx: trackAt(p.sx, t),
        sy: trackAt(p.sy, t),
        pivot: p.pivot,
        alpha,
        glow: trackAt(p.glow, t),
      };
    });
  return PIECES.flatMap(({ id, at, from: [x, y, z] }) => {
    const k = ramp(t, at - 0.42, at);
    if (k <= 0) return [];
    const away = 1 - outCubic(k) * 0.35 - 0.65 * k * k * k;
    return {
      id,
      off: [x * away, y * away, z * away],
      turn: 0,
      sx: 1,
      sy: 1,
      pivot: [0, 0],
      alpha: smooth(clamp(k * 2.2)),
      glow: hit(t, at, 0.055) * 0.42,
    };
  });
}
