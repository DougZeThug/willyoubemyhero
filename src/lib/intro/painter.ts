// Draws any moment of one film. The order below is the picture: everything is laid over what
// came before it, with no depth buffer to put a mistake right.
import type { Rect } from "./intro-file";
import { onto, type Many, type Mesh, type Program } from "./gl";
import { aim, depthOf, onScreen, placeSides, throughEye, type Lens } from "./lens";
import { nameGlyphs } from "./letters";
import { cameraFlashes, nameSparks, type Bit } from "./specks";
import { beatsOf, frameOf, piecesAt, seamAt } from "./show";
import { T, clamp, mix, ramp, smooth, type Frame } from "./timeline";
import { trackAt } from "./tracks";
import type { Bend, Opening, Scene, Speck, Thing } from "./types";

export type Layer =
  | "plate"
  | "plate-soft"
  | "plate-aux"
  | "player"
  | "player-n"
  | "player-z"
  | "frame"
  | "frame-id"
  | "name";

export type Textures = Record<Layer, WebGLTexture> & {
  table: WebGLTexture | null;
  fx: WebGLTexture | null;
  blank: WebGLTexture | null;
  props: WebGLTexture[];
};

/** What a stage has whoever is on it. */
export type Gear = {
  gl: WebGL2RenderingContext;
  lens: Lens;
  programs: Record<
    "plate" | "lit" | "frame" | "sweep" | "air" | "dark" | "ball" | "bits" | "name" | "leave",
    Program
  >;
  /** The same rectangle, whole, in many cells and in fewer. */
  quad: Mesh;
  fine: Mesh;
  slab: Mesh;
  bits: Many;
  glyphs: Many;
  noise: WebGLTexture;
  digits: WebGLTexture;
  /** The picture a film was cut off at. */
  was: WebGLTexture;
  /** Puts this on the scoreboard clock. */
  setClock: (text: string) => void;
};

/** A film on its way off the screen: its card stays, and the page comes in round it. */
export type Leaving = {
  /** From 0, all of it still there, to 1, only the card. */
  gone: number;
  /** The part that stays, in CSS pixels: left, top, right, bottom. */
  keep: readonly [number, number, number, number];
  round: number;
  /** How much of the picture it was cut off at still lies over the card. */
  kept: number;
};

const BLACK = [0, 0, 0] as const;
const BULB = [1, 0.72, 0.36] as const;
const WARM = [1.12, 0.98, 0.78] as const;
/** Where the floodlights hang: left, right, and the one in the middle. */
const LAMPS = [226, 92, 494, 104, 360, 40] as const;
const FLAT = [1, 0, 0, 1] as const;

/** Turned first and then squashed, so a bag lies flat whichever way it points. */
function turned(turn: number, wide: number, tall: number) {
  const c = Math.cos(turn);
  const n = Math.sin(turn);
  return [c * wide, n * tall, -n * wide, c * tall];
}

export function createPainter(gear: Gear, scene: Scene, tex: Textures) {
  const { gl, lens, quad, fine, slab, bits, glyphs } = gear;
  const { plate, lit, air, dark, ball, name } = gear.programs;
  const { act, look, meta, show } = scene;
  const beats = beatsOf(scene);
  const whole: Rect = [0, 0, meta.W, meta.H];
  const lamps = look.lamps ?? LAMPS;
  const [darkL, darkT, darkR, darkB] = look.dark ?? [214, -40, 484, 720];

  function begin(p: Program) {
    gl.useProgram(p.program);
    gl.uniform4fv(p.u("uView"), lens.view);
    gl.uniform4fv(p.u("uScreen"), lens.screen);
    gl.uniform3fv(p.u("uEye"), lens.eye);
    gl.uniform3fv(p.u("uHome"), lens.home);
    gl.uniform2fv(p.u("uWarp"), lens.warp);
    gl.uniformMatrix2fv(p.u("uTurn"), false, FLAT);
    gl.uniform4f(p.u("uMove"), 0, 0, 0, 0);
    gl.uniform4f(p.u("uSpan"), 0, 0, 1, 1);
    gl.uniform2f(p.u("uHalf"), meta.W / 2, meta.H / 2);
    gl.uniform3fv(p.u("uAccent"), look.accent);
  }
  function bind(p: Program, sampler: string, unit: number, t: WebGLTexture) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(p.u(sampler), unit);
  }
  function mesh(m: Mesh) {
    gl.bindVertexArray(m.vao);
    gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0);
  }
  /** `deep` is what its depth is made of: the same everywhere, by its height map, and by height. */
  function layer(p: Program, rect: Rect, off: Iterable<number>, deep: Iterable<number>, m = quad) {
    gl.uniform4fv(p.u("uRect"), rect);
    gl.uniform3fv(p.u("uOff"), off);
    gl.uniform3fv(p.u("uDeep"), deep);
    mesh(m);
  }
  function copies(m: Many, data: Float32Array) {
    gl.bindVertexArray(m.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.drawElementsInstanced(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0, data.length / m.floats);
  }

  function drawBits(loose: readonly Bit[]) {
    if (!loose.length) return;
    const data = new Float32Array(loose.length * bits.floats);
    loose.forEach(({ x, y, size, angle = 0, color, alpha, kind, stretch = 1 }, i) =>
      data.set([x, y, size, angle, ...color, alpha, kind, stretch], i * bits.floats),
    );
    begin(gear.programs.bits);
    copies(bits, data);
  }
  /** Carries a speck on the card to where it is on the screen. */
  function seen(b: Speck): Bit {
    const [qx, qy, k] = throughEye(lens, b.x, b.y, b.z);
    const [x, y] = onScreen(lens, qx, qy);
    return { ...b, x, y, size: b.size * k * lens.view[2] };
  }

  // --- the light

  function tints(p: Program, f: Frame) {
    gl.uniform3fv(p.u("uTintL"), look.tint.l);
    gl.uniform3fv(p.u("uTintR"), look.tint.r);
    gl.uniform3fv(p.u("uTintC"), look.tint.c);
    gl.uniform3f(p.u("uLamps"), f.lampL, f.lampR, f.lampC);
    gl.uniform1f(p.u("uDx"), f.dx);
    gl.uniform4f(p.u("uLampAt"), lamps[0], lamps[1], lamps[2], lamps[3]);
    gl.uniform2f(p.u("uLampC"), lamps[4], lamps[5]);
    gl.uniform4f(p.u("uLampX"), lamps[0] + 9, lamps[2] - 4, look.dark ? 110 : 70, 0);
    gl.uniform1f(p.u("uTime"), f.t);
  }
  function lights(p: Program, f: Frame) {
    tints(p, f);
    const [r, g, b] = f.ambientColor;
    gl.uniform3f(p.u("uAmb"), f.ambient * r, f.ambient * g, f.ambient * b);
    gl.uniform4fv(p.u("uGrade"), f.grade);
    gl.uniform4f(p.u("uPool"), f.pool.x, f.pool.y, f.pool.r, f.pool.k);
    gl.uniform1f(p.u("uPoolY"), f.pool.shape ?? 1.9);
    gl.uniform3fv(p.u("uPoolCol"), act.open.warm ?? WARM);
    spots(p, f.t);
    const its = act.open.glow;
    gl.uniform4fv(p.u("uGlowAt"), its?.at ?? [0, 0, 1, 1]);
    gl.uniform3fv(p.u("uGlowCol"), its ? its.color.map((v) => v * f.glow) : BLACK);
    gl.uniform1f(p.u("uReal"), f.real);
    gl.uniform1f(p.u("uFootY"), meta.win[3] - 51);
    gl.uniform1f(p.u("uFoot"), 0);
    gl.uniform1f(p.u("uOwn"), 0);
    gl.uniform1f(p.u("uAlpha"), 1);
    gl.uniform1f(p.u("uShade"), 1);
    gl.uniform1f(p.u("uCut"), 1e5);
    gl.uniform4f(p.u("uHole"), 0, 0, 0, 0);
    gl.uniform3f(p.u("uWipe"), 0, 0, 0);
    gl.uniform1i(p.u("uBends"), 0);
  }
  /** The light in front of them. */
  function keyLight({ key, keyLight: { k, color, from, way, round } }: Frame) {
    gl.uniform1f(lit.u("uKey"), key);
    gl.uniform3f(lit.u("uKeyCol"), color[0] * k, color[1] * k, color[2] * k);
    gl.uniform3fv(lit.u("uKeyFrom"), from);
    gl.uniform3fv(lit.u("uKeyWay"), way);
    gl.uniform3fv(lit.u("uKeyRound"), round ?? BLACK);
  }
  /** The lights an opening brings along, four of them at a time; one with no edge is not there. */
  function spots(p: Program, t: number) {
    const at = new Float32Array(16);
    const colors = new Float32Array(16);
    const lit = (act.spots?.(t) ?? []).filter((s) => s.k > 0.004);
    for (const [i, s] of lit.slice(0, 4).entries()) {
      at.set([s.x, s.y, Math.max(s.r, 0.1), s.shape], i * 4);
      colors.set([...s.color.map((v) => v * s.k), s.edge], i * 4);
    }
    gl.uniform4fv(p.u("uSpot[0]"), at);
    gl.uniform4fv(p.u("uSpotCol[0]"), colors);
  }
  /** Ready to draw something with no relief of its own. */
  function plain(t: WebGLTexture, f: Frame) {
    begin(lit);
    lights(lit, f);
    bind(lit, "uTex", 0, t);
    bind(lit, "uNorm", 1, tex["player-n"]);
    bind(lit, "uHeightTex", 2, tex["player-z"]);
    gl.uniform1i(lit.u("uHeightCh"), -1);
    gl.uniform1f(lit.u("uHasNorm"), 0);
    keyLight(f);
  }

  // --- the place, and everything in it

  /** The clock on the scoreboard, while there is an opening for it to run in. */
  function clockAt(t: number): Opening["digits"] {
    return t < (show?.from ?? T.boom[2] - 0.02) && t > 0 ? act.open.digits : undefined;
  }
  function drawPlace(f: Frame) {
    const clock = clockAt(f.t);
    if (clock) gear.setClock(clock.text(f.t));
    begin(plate);
    lights(plate, f);
    bind(plate, "uTex", 0, tex.plate);
    bind(plate, "uSoft", 1, tex["plate-soft"]);
    bind(plate, "uAux", 2, tex["plate-aux"]);
    bind(plate, "uHeightTex", 2, tex["plate-aux"]);
    bind(plate, "uDigits", 3, gear.digits);
    gl.uniform1i(plate.u("uHeightCh"), 2);
    gl.uniform1f(plate.u("uBlur"), f.blur);
    gl.uniform1f(plate.u("uEdge"), look.edge);
    gl.uniform1f(plate.u("uStrings"), f.strings);
    gl.uniform3fv(plate.u("uBulb"), look.bulb ?? BULB);
    gl.uniform1f(plate.u("uBoard"), f.board);
    gl.uniform3fv(plate.u("uBoardCol"), meta.board?.color ?? BLACK);
    gl.uniform1f(plate.u("uCount"), clock ? 1.15 * smooth(ramp(f.t, 0.02, 0.14)) : 0);
    if (clock) gl.uniformMatrix3fv(plate.u("uDigitsAt"), false, onto(clock.quad));
    gl.uniform4f(plate.u("uSpan"), -0.15, -0.35, 1.15, 1.15);
    gl.uniform2fv(plate.u("uSides"), placeSides(meta));
    layer(plate, meta.plate, BLACK, [-620, 575, 0], slab);
  }

  /** How much of their depth they are drawn with; what they hold goes with them. */
  const depthNow = (f: Frame) =>
    show ? depthOf(lens, meta.player, f.player.at[2], 150 * (look.reach ?? 1)) : 1;

  function drawPlayer(f: Frame) {
    begin(lit);
    lights(lit, f);
    bind(lit, "uTex", 0, tex.player);
    bind(lit, "uNorm", 1, tex["player-n"]);
    bind(lit, "uHeightTex", 2, tex["player-z"]);
    gl.uniform1i(lit.u("uHeightCh"), 0);
    gl.uniform1f(lit.u("uHasNorm"), 1);
    keyLight(f);
    const { turn, sx, sy, alpha, shade, pivot, real } = f.figure;
    gl.uniform1f(lit.u("uReal"), real);
    gl.uniformMatrix2fv(lit.u("uTurn"), false, turned(turn, sx, sy));
    gl.uniform4f(lit.u("uMove"), pivot[0], pivot[1], pivot[0], pivot[1]);
    gl.uniform1f(lit.u("uAlpha"), alpha);
    gl.uniform1f(lit.u("uShade"), shade);
    gl.uniform1f(lit.u("uPop"), f.pop);
    // stored -0.6..1.1; a hand held out reaches 150
    const reach = (look.reach ?? 1) * depthNow(f);
    layer(lit, meta.player, f.player.at, [-60 - 90 * reach, 255 * reach, 0], fine);
  }

  function drawTable(f: Frame) {
    if (!tex.table || !meta.table) return;
    plain(tex.table, f);
    gl.uniform1f(lit.u("uFoot"), +(f.t < (show?.from ?? T.boom[0])));
    layer(lit, meta.table, BLACK, [-25, 0, 0.7 * meta.table[3]], slab);
  }

  function shadowOf(s: NonNullable<Thing["shadow"]>, f: Frame): Bit {
    const alpha = s.k * Math.min(1, f.opening ? f.pool.k : 0);
    return seen({ ...s, color: [0, 0, 0], alpha, kind: 5, stretch: 2.7 });
  }

  function pieceOf(o: Thing) {
    if (o.prop === "fx") return { rect: meta.fx, t: tex.fx };
    const i = o.prop ?? -1;
    return { rect: meta.props[i], t: tex.props[i] };
  }
  /** Where something they hold is, however they are turned and squashed. */
  function carried({ x, y }: Thing, { figure: { turn, sx, sy, pivot } }: Frame) {
    const [a = 1, b = 0, c = 0, d = 1] = turned(turn, sx, sy);
    const dx = x - pivot[0];
    const dy = y - pivot[1];
    return [pivot[0] + a * dx + c * dy, pivot[1] + b * dx + d * dy] as const;
  }
  /** How much of the light reaches it. */
  function shadeOf({ shade, held, behind }: Thing, f: Frame, real: number) {
    if (shade !== undefined) return mix(shade, 1, real);
    // hanging from their hand: as dark as they are until the light has climbed to them
    if (held && behind) return f.figure.shade * mix(0.04, 1, Math.max(f.key ** 2, real));
    // in front of them, about halfway up: the light is there sooner
    if (held && show && f.t >= show.from)
      return mix(0.08, 1, Math.max(clamp((f.key - 0.2) / 0.45), real));
    return 1;
  }
  /** Its soft places, one row of numbers each. */
  function bendIt(bend: readonly Bend[] = []) {
    if (!bend.length) return;
    gl.uniform1i(lit.u("uBends"), bend.length);
    gl.uniform4fv(lit.u("uBendAt[0]"), new Float32Array(bend.flatMap((b) => [...b.at, ...b.by])));
    gl.uniform4fv(lit.u("uBendReach[0]"), new Float32Array(bend.flatMap((b) => b.reach)));
    gl.uniform4fv(
      lit.u("uBendSway[0]"),
      new Float32Array(bend.flatMap((b) => [...b.sway, ...b.way])),
    );
    gl.uniform2fv(lit.u("uBendMore[0]"), new Float32Array(bend.flatMap((b) => [b.core, b.phase])));
  }
  function drawPiece(o: Thing, f: Frame) {
    const { rect, t } = pieceOf(o);
    if (!rect || !t) return;
    const { scale = 1, sx = 1, sy = 1, turn = 0, alpha = 1, light = 0 } = o;
    plain(t, f);
    gl.uniformMatrix2fv(
      lit.u("uTurn"),
      false,
      turned(turn + (o.held ? f.figure.turn : 0), scale * sx, scale * sy),
    );
    const [x, y] = o.held ? carried(o, f) : [o.x, o.y];
    gl.uniform4f(lit.u("uMove"), rect[0] + rect[2] / 2, rect[1] + rect[3] / 2, x, y);
    gl.uniform1f(lit.u("uAlpha"), alpha);
    // What they hold or throw is seen in the same light as they are.
    const real = o.behind && !o.held ? f.real : f.figure.real;
    gl.uniform1f(lit.u("uShade"), shadeOf(o, f, real));
    gl.uniform1f(lit.u("uReal"), o.asPrinted ? 1 : real);
    gl.uniform1f(lit.u("uOwn"), light * (1 - real));
    if (o.hole) gl.uniform4fv(lit.u("uHole"), o.hole);
    if (o.cut) gl.uniform1f(lit.u("uCut"), o.cut);
    if (o.wipe) {
      gl.uniform3f(lit.u("uWipe"), o.wipe.k, o.wipe.soft, 0);
      gl.uniform2fv(lit.u("uWay"), o.wipe.way);
    }
    bendIt(o.bend);
    const z = o.held ? mix(-60, o.z, depthNow(f)) : o.z;
    layer(lit, rect, o.held ? f.player.at : BLACK, [z, 0, 0]);
  }

  /** The front lip of the cup it is going into hides it. */
  function ballHole(o: Thing): Rect {
    if (!o.hole) return [0, 0, 0, 0];
    const [x, y, k] = throughEye(lens, o.hole[0], o.hole[1], o.z - 15);
    return [x, y, o.hole[2] * k, o.hole[3] * k];
  }
  function ballLight(o: Thing, { pool, lights: left }: Frame) {
    if (o.ball !== "basket") return Math.max(0, Math.min(1.05, pool.k * 1.15));
    const d = Math.hypot(o.x - pool.x, (o.y - pool.y) * 0.8) / (pool.r * 1.35);
    return Math.max(0.05 * left, Math.min(1.05, pool.k * 1.15 * Math.exp(-d * d)));
  }
  function drawBall(o: Thing, f: Frame) {
    const { r = 0, dir = [0, 0], sy = 1, turn = 0 } = o;
    const [x, y, k] = throughEye(lens, o.x, o.y, o.z);
    begin(ball);
    gl.uniform4f(ball.u("uBall"), x, y, r * k, sy);
    gl.uniform2f(ball.u("uDir"), dir[0], dir[1]);
    gl.uniform4fv(ball.u("uClip"), ballHole(o));
    gl.uniform1f(ball.u("uBasket"), +(o.ball === "basket"));
    gl.uniform1f(ball.u("uSpin"), turn);
    gl.uniform1f(ball.u("uLight"), ballLight(o, f));
    mesh(quad);
  }

  /** Draws them in order. The air behind a ball that is still to be drawn is given back. */
  function drawThings(things: readonly Thing[], f: Frame): Bit[] {
    const wake: Bit[] = [];
    for (const o of things) {
      if (o.shadow && o.shadow.k > 0) drawBits([...wake.splice(0), shadowOf(o.shadow, f)]);
      if (o.ball && o.light === -1)
        wake.push(
          seen({
            x: o.x,
            y: o.y,
            z: o.z,
            size: o.r ?? 0,
            color: [0.9, 0.96, 1],
            alpha: (o.alpha ?? 1) * f.pool.k,
            kind: 0,
          }),
        );
      else if (o.ball) drawBall(o, f);
      else drawPiece(o, f);
    }
    return wake;
  }

  // --- the air, the dark, the card and the name

  function drawAir(f: Frame, front: number) {
    begin(air);
    bind(air, "uNoise", 0, gear.noise);
    tints(air, f);
    gl.uniform2fv(air.u("uTilt"), f.tilt);
    gl.uniform1f(air.u("uSmoke"), f.smoke);
    gl.uniform1f(air.u("uFront"), front);
    gl.uniform1f(air.u("uShift"), (lens.eye[0] - lens.home[0]) * 0.3);
    mesh(quad);
  }

  /**
   * The part of the picture that is not dark: sides, softness and corners. An iris opens as far as
   * the place itself and no further, or a wide screen would show where the place ends.
   */
  function opening({ iris, dx }: Frame): [number, number, number, number, number, number] {
    const [L, T, R, B] = [darkL + dx, darkT, darkR + dx, darkB];
    if (!iris) return [L, T, R, B, 116, 60];
    const [l, t, r, b, soft, round] = iris;
    const past = clamp(Math.min(L - l, T - t, r - R, b - B) / 60);
    const sides = [Math.max(l, L), Math.max(t, T), Math.min(r, R), Math.min(b, B)] as const;
    return [...sides, mix(soft, 116, past), mix(round, 60, past)];
  }

  /** Where it gets dark below them, wherever they stand by now: from there, all of it there, how much. */
  function below({ t, player }: Frame): [number, number, number] {
    if (!show?.low) return [0, 1, 0];
    const { from, to, k } = show.low;
    const [, y, z] = player.at;
    const [, eye, far] = lens.eye;
    const seenAt = (row: number) => eye + ((row + y - eye) * far) / Math.max(far - z, 60);
    return [seenAt(from), seenAt(to), trackAt(k, t)];
  }

  /**
   * The card's own edge on its way in. Nothing of the place is seen past it, and the place keeps its
   * soft sides until it is there. Gives back how near it is: 1 is in its place.
   */
  function rim(t: number): number {
    const edge = show?.pieces[0];
    gl.uniform1f(dark.u("uShut"), edge ? trackAt(edge.alpha, t) : 0);
    if (!edge) return 1;
    const turn = trackAt(edge.turn, t);
    const [sx, sy] = [trackAt(edge.sx, t) || 1, trackAt(edge.sy, t) || 1];
    const [c, n] = [Math.cos(turn), Math.sin(turn)];
    const [x, y] = edge.pivot;
    gl.uniformMatrix2fv(dark.u("uEdgeTurn"), false, [c / sx, -n / sx, n / sy, c / sy]);
    gl.uniform4f(dark.u("uEdge"), x, y, x + trackAt(edge.x, t), y + trackAt(edge.y, t));
    gl.uniform2f(dark.u("uCard"), meta.W, meta.H);
    return 1 - clamp((Math.max(sx, sy) - 1) / 0.3);
  }

  function drawDark(f: Frame, shuts: boolean) {
    begin(dark);
    const k = shuts ? Math.min(clamp(f.closing * 1.25), rim(f.t)) : 0;
    if (!shuts) gl.uniform1f(dark.u("uShut"), 0);
    const [l, t, r, b, soft, round] = opening(f);
    gl.uniform4f(dark.u("uHole"), mix(l, 0, k), mix(t, 0, k), mix(r, meta.W, k), mix(b, meta.H, k));
    gl.uniform1f(dark.u("uSoft"), mix(soft, 0, k));
    gl.uniform1f(dark.u("uRound"), mix(round, 24, k));
    gl.uniform3fv(dark.u("uLow"), below(f));
    gl.uniform1f(dark.u("uGrain"), f.grain);
    gl.uniform1f(dark.u("uFlash"), f.flash);
    gl.uniform3fv(dark.u("uFlashCol"), f.flashColor);
    gl.uniform1f(dark.u("uLines"), f.lines);
    gl.uniform1f(dark.u("uTime"), f.t);
    gl.uniform1f(dark.u("uVig"), f.vig);
    gl.uniform3f(dark.u("uRoom"), 0.028 * f.closing, 0.052 * f.closing, 0.064 * f.closing);
    mesh(quad);
  }

  /** Takes light from everything drawn so far, whatever it is. */
  function dim(left: number) {
    begin(dark);
    gl.blendColor(left, left, left, 1);
    gl.blendFunc(gl.ZERO, gl.CONSTANT_COLOR);
    mesh(quad);
  }

  /** The last thing done to a picture, and the only one that lets the page show through it. */
  function drawLeaving({ gone, keep, round, kept }: Leaving) {
    const p = gear.programs.leave;
    begin(p);
    bind(p, "uWas", 0, gear.was);
    gl.uniform4fv(p.u("uKeep"), keep);
    gl.uniform1f(p.u("uRound"), round);
    gl.uniform1f(p.u("uGone"), gone);
    if (kept > 0) {
      gl.uniform1f(p.u("uKept"), kept);
      mesh(quad);
    }
    gl.uniform1f(p.u("uKept"), 0);
    gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
    mesh(quad);
  }

  function drawFrame(f: Frame) {
    const p = gear.programs.frame;
    begin(p);
    bind(p, "uTex", 0, tex.frame);
    bind(p, "uId", 1, tex["frame-id"]);
    bind(p, "uName", 2, tex.name);
    bind(p, "uHeightTex", 3, tex["player-z"]);
    if (tex.blank) bind(p, "uBlank", 4, tex.blank);
    gl.uniform1f(p.u("uHasBlank"), +!!tex.blank);
    gl.uniform1i(p.u("uHeightCh"), -1);
    gl.uniform4fv(p.u("uNameRect"), meta.name);
    gl.uniform1f(p.u("uPrinted"), f.printed);
    for (const { id, off, turn, sx, sy, pivot, alpha, glow } of piecesAt(f.t, scene)) {
      gl.uniform1f(p.u("uPiece"), id);
      gl.uniform1f(p.u("uAlpha"), alpha);
      gl.uniform1f(p.u("uGlow"), glow);
      gl.uniformMatrix2fv(p.u("uTurn"), false, turned(turn, sx, sy));
      gl.uniform4f(p.u("uMove"), pivot[0], pivot[1], pivot[0], pivot[1]);
      layer(p, whole, off, BLACK);
    }
  }
  function drawSweep(f: Frame) {
    if (f.sweep <= 0 || f.sweep >= 1) return;
    const p = gear.programs.sweep;
    begin(p);
    gl.uniform1i(p.u("uHeightCh"), -1);
    bind(p, "uHeightTex", 3, tex["player-z"]);
    gl.uniform1f(p.u("uSweep"), smooth(f.sweep));
    layer(p, whole, BLACK, BLACK);
  }

  function drawName(f: Frame) {
    const rows = nameGlyphs(f, scene, lens);
    if (!rows.length) return;
    begin(name);
    bind(name, "uName", 0, tex.name);
    bind(name, "uTex", 1, tex.frame);
    gl.uniform1f(name.u("uInk"), look.ink ?? 0);
    gl.uniform4fv(name.u("uFace"), look.face ? [...look.face, 1] : [0, 0, 0, 0]);
    gl.uniform1f(name.u("uFine"), meta.fine ?? 1);
    gl.uniform4fv(name.u("uNameRect"), meta.name);
    const [, stands] = beats.names;
    gl.uniform1f(name.u("uGleam"), mix(1.7, 3.9, ramp(f.t, stands + 0.25, stands + 1.35)));
    const [one, other] = show?.letters.kinds ?? [0, 0];
    gl.uniform3i(name.u("uKinds"), one, other, meta.letters.filter((l) => l[4] === 0).length);
    gl.uniform3fv(name.u("uColors[0]"), show?.letters.colors.flat() ?? new Float32Array(6));
    gl.uniform2f(name.u("uTilt"), 0, 0.05 * Math.sin(f.t * 1.7));
    copies(glyphs, new Float32Array(rows));
  }

  return function draw(t: number, leaving?: Leaving) {
    // A film that leaves while it runs does not go dark round its card first: the page is what
    // comes in there, and its light and paper go on until it has.
    const shuts = !leaving || t >= beats.end;
    const f = shuts ? frameOf(t, scene) : { ...frameOf(t, scene), closing: 0 };
    aim(lens, f, meta);
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const things = act.things(t, f);

    drawPlace(f);
    const wake = drawThings(
      things.filter((o) => o.behind && !o.held),
      f,
    );
    const [far, near]: [Bit[], Bit[]] = [[], []];
    act.bits?.(t, f, (b) => (b.behind ? far : near).push(seen(b)));
    drawBits([...wake, ...cameraFlashes(f, scene, lens)]);
    // the lamps and what hangs in the air
    if (f.lampL + f.lampR + f.lampC + f.smoke > 0.004) drawAir(f, 0);
    const nameBehind = t < (show?.letters.behind ?? 0);
    if (nameBehind) drawName(f);
    drawBits(far);
    // what they hold hangs in front of the lamps' air, as they do
    const swung = drawThings(
      things.filter((o) => o.behind && o.held),
      f,
    );
    if (f.player.on) drawPlayer(f);

    // what stands in front of them
    drawTable(f);
    const loose = drawThings(
      things.filter((o) => !o.behind),
      f,
    );
    drawBits([...swung, ...loose, ...near]);
    if (f.lampL + f.lampR > 0.004) drawAir(f, 1);

    drawDark(f, shuts);
    if (t > beats.close[0]) {
      drawFrame(f);
      drawSweep(f);
    }
    drawBits(nameSparks(f, scene, lens));
    if (!nameBehind) drawName(f);
    const seam = seamAt(t, scene);
    if (seam < 1) dim(seam);
    if (leaving) drawLeaving(leaving);
  };
}
