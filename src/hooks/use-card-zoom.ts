import { useCallback, useEffect, useRef, useState } from "react";
import {
  DOUBLE_TAP_ZOOM,
  HOLD,
  MAX_ZOOM,
  MIN_ZOOM,
  anchorOffset,
  clampOffset,
  clampZoom,
  distance,
  midpoint,
  normalizeWheelDelta,
  swipeDirection,
  verticalSwipe,
  zoomFromWheel,
  type Point,
} from "@/lib/zoom";
import { nth } from "@/lib/utils";

/** A tap has to stay still and be over quickly, or it was a drag. */
const TAP = { move: 12, ms: 320, gap: 300 } as const;

/** The click a lift ends in carries the time of the lift. Any later one is somebody's own. */
const CLICK_MS = 500;

export type CardZoomOptions = {
  onSwipe?: (dir: -1 | 1) => void;
  /**
   * The same throw on the other axis: -1 flicked up, 1 pulled down.
   *
   * Read here rather than by a second gesture layer over the card. The frame
   * already claims `touch-action: none` and captures the pointer above 1x, so an
   * overlay wanting a pull-down would be asking for events this hook has taken —
   * which is the fight the header of zoom-pan-frame.tsx exists to avoid.
   */
  onVerticalSwipe?: (dir: -1 | 1) => void;
  /** Fired for a single tap that was neither a swipe nor part of a double tap. */
  onTap?: () => void;
  /** Turn the whole thing off, e.g. when there is nothing to look at yet. */
  enabled?: boolean;
};

/**
 * Pinch to zoom, drag to pan, swipe to move on.
 *
 * The transform is written straight to the node rather than rendered, because a
 * pinch produces a move event per frame per finger and React's render path is
 * the wrong place for that. `zoom` is mirrored into state only so callers can
 * react to *being* zoomed — suppressing the card's own tilt, showing a reset
 * button — not to drive the transform.
 */
export function useCardZoom({
  onSwipe,
  onVerticalSwipe,
  onTap,
  enabled = true,
}: CardZoomOptions = {}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const view = useRef({ zoom: MIN_ZOOM, x: 0, y: 0 });
  const [zoom, setZoom] = useState(MIN_ZOOM);

  const pointers = useRef(new Map<number, Point>());
  const drag = useRef<{
    id: number;
    from: Point;
    at: number;
    view: Point;
    /** Whether it rested on the card before it set off. Not known until it has. */
    held?: boolean;
    /** It went down on a card that has gone since, so whatever it was about to say is void. */
    over?: boolean;
  } | null>(null);
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);
  // A swipe or a double tap ends in a click the browser synthesises for us; the
  // card underneath must not also treat that as a tap. When the lift was, or null: a finger
  // that swiped makes no click, and one left waiting for would be the next press of a key.
  const swallowClick = useRef<number | null>(null);
  const lastTap = useRef<{ at: number; point: Point } | null>(null);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const size = useCallback(() => {
    const r = frameRef.current?.getBoundingClientRect();
    return { width: r?.width ?? 0, height: r?.height ?? 0 };
  }, []);

  const apply = useCallback(() => {
    const el = contentRef.current;
    if (!el) return;
    const v = view.current;
    el.style.transform = `translate3d(${v.x.toFixed(2)}px, ${v.y.toFixed(2)}px, 0) scale(${v.zoom.toFixed(3)})`;
  }, []);

  const commit = useCallback(
    (next: { zoom: number; x: number; y: number }) => {
      // Snapped onto MIN_ZOOM before either copy is written, because the dead
      // band below straddles it and every gesture branch tests it exactly.
      //
      // The ref used to take `next.zoom` as given while the state kept whatever
      // it had if the change was under 0.001, so the two could sit either side of
      // 1x. Both directions were reachable and both were sticky. A pinch ending
      // at 1.0004 left the ref above 1x and the state at it: `=== MIN_ZOOM`
      // stopped matching, so swipe-to-next and pull-down-to-close went dead with
      // nothing on screen saying the card was zoomed. And a pinch down to 1.0005
      // from a double tap left the STATE above 1x, where reset() writing an exact
      // 1 could no longer shift it — the frame stayed in its magnified chrome,
      // position counter hidden, at a card that was actually at 1x.
      //
      // One number for both readings is all it takes. Offsets need no matching
      // snap: clampOffset pins x and y to 0 at zoom 1 by its own arithmetic.
      const zoom = Math.abs(next.zoom - MIN_ZOOM) < 0.001 ? MIN_ZOOM : next.zoom;
      const clamped = clampOffset({ x: next.x, y: next.y }, zoom, size());
      view.current = { zoom, x: clamped.x, y: clamped.y };
      apply();
      setZoom((z) => (Math.abs(z - zoom) < 0.001 ? z : zoom));
    },
    [apply, size],
  );

  /** Zoom to `next`, keeping `point` (frame-local px) under the same content. */
  const zoomTo = useCallback(
    (next: number, point?: Point) => {
      const v = view.current;
      const target = clampZoom(next);
      const at = point ?? { x: size().width / 2, y: size().height / 2 };
      const off = anchorOffset({ x: v.x, y: v.y }, at, v.zoom, target);
      commit({ zoom: target, ...(target === MIN_ZOOM ? { x: 0, y: 0 } : off) });
    },
    [commit, size],
  );

  const reset = useCallback(() => commit({ zoom: MIN_ZOOM, x: 0, y: 0 }), [commit]);
  const zoomBy = useCallback((factor: number) => zoomTo(view.current.zoom * factor), [zoomTo]);

  const local = useCallback((e: { clientX: number; clientY: number }): Point => {
    const r = frameRef.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  }, []);

  // React attaches onWheel passively, so preventDefault there is ignored and the
  // page zooms behind the card. A trackpad pinch arrives here as ctrlKey.
  useEffect(() => {
    const el = frameRef.current;
    if (!el || !enabled) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && view.current.zoom === MIN_ZOOM) return;
      e.preventDefault();
      const dy = normalizeWheelDelta(e.deltaY, e.deltaMode);
      zoomTo(zoomFromWheel(view.current.zoom, dy), local(e));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [enabled, local, zoomTo]);

  /** Whatever a tap had started: the turn it is waiting to make, and its half of a double tap. */
  const dropTap = useCallback(() => {
    if (tapTimer.current) clearTimeout(tapTimer.current);
    tapTimer.current = null;
    lastTap.current = null;
  }, []);
  useEffect(() => dropTap, [dropTap]);

  /**
   * Another card is up. Nothing that was begun on the last one may end on this one.
   *
   * The click of a swipe that got here is still to come, so that is left to its own time.
   */
  const forget = useCallback(() => {
    dropTap();
    pinch.current = null;
    if (drag.current) drag.current.over = true;
  }, [dropTap]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (!enabled) return;
      swallowClick.current = null;
      const p = local(e);
      pointers.current.set(e.pointerId, p);
      if (pointers.current.size === 2) {
        const [a, b] = [...pointers.current.values()];
        if (!a || !b) return;
        pinch.current = { dist: distance(a, b), zoom: view.current.zoom };
        drag.current = null;
        return;
      }
      if (pointers.current.size === 1) {
        drag.current = {
          id: e.pointerId,
          from: p,
          at: e.timeStamp,
          view: { x: view.current.x, y: view.current.y },
        };
        // Only claim the pointer once we own the gesture outright; at 1x the card
        // underneath still wants it for its tilt.
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- jsdom has no pointer capture
        if (view.current.zoom > MIN_ZOOM) e.currentTarget.setPointerCapture?.(e.pointerId);
      }
    },
    [enabled, local],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!enabled || !pointers.current.has(e.pointerId)) return;
      const p = local(e);
      pointers.current.set(e.pointerId, p);

      if (pointers.current.size >= 2 && pinch.current) {
        const [a, b] = [...pointers.current.values()];
        if (!a || !b) return;
        const d = distance(a, b);
        if (!pinch.current.dist) return;
        zoomTo((pinch.current.zoom * d) / pinch.current.dist, midpoint(a, b));
        return;
      }

      const d = drag.current;
      if (!d || d.over || d.id !== e.pointerId) return;
      if (d.held === undefined && distance(d.from, p) >= HOLD.slop)
        d.held = e.timeStamp - d.at > HOLD.ms;
      if (view.current.zoom > MIN_ZOOM) {
        commit({
          zoom: view.current.zoom,
          x: d.view.x + (p.x - d.from.x),
          y: d.view.y + (p.y - d.from.y),
        });
      }
    },
    [commit, enabled, local, zoomTo],
  );

  const endPointer = useCallback(
    // eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it
    (e: React.PointerEvent, cancelled: boolean) => {
      const p = pointers.current.get(e.pointerId) ?? local(e);
      pointers.current.delete(e.pointerId);
      if (pointers.current.size < 2) pinch.current = null;
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- jsdom has no pointer capture
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }

      const d = drag.current;
      drag.current = null;

      // A pinch that ends with a finger still down should hand straight over to
      // panning; drag state was cleared when the pinch began, so rebuild it here
      // rather than making the user lift and touch again.
      if (pointers.current.size === 1 && view.current.zoom > MIN_ZOOM) {
        const [id, point] = nth([...pointers.current.entries()], 0);
        drag.current = {
          id,
          from: point,
          at: e.timeStamp,
          view: { x: view.current.x, y: view.current.y },
        };
        return;
      }

      if (cancelled || !d || d.id !== e.pointerId) return;
      if (d.over) {
        swallowClick.current = e.timeStamp;
        return;
      }

      const dx = p.x - d.from.x;
      const dy = p.y - d.from.y;
      const dt = e.timeStamp - d.at;

      // A throw ends whatever a tap had started. Without this the *previous*
      // tap's held-back `onTap` still fires 300ms later — on a surface where the
      // throw itself does nothing, flipping the card they meant to leave.
      const claimGesture = () => {
        dropTap();
        swallowClick.current = e.timeStamp;
      };

      // A swipe only means "next card" while the card is whole on screen. Zoomed
      // in, the same drag is a pan and must never navigate. Nor may one that rested on
      // the card first: it leaned the card all the way, and ending fast is not a throw.
      const throws = view.current.zoom === MIN_ZOOM && !d.held;
      if (throws && onSwipe) {
        const dir = swipeDirection(dx, dy, dt);
        if (dir) {
          claimGesture();
          onSwipe(dir);
          return;
        }
      }
      // Same rule on the other axis, and after it rather than before: the two are
      // mutually exclusive by their bias, so the order cannot change an answer —
      // but stepping between cards is the gesture people make constantly and
      // dismissing is the one they make once, so the common case is read first.
      if (throws && onVerticalSwipe) {
        const dir = verticalSwipe(dx, dy, dt);
        if (dir) {
          claimGesture();
          onVerticalSwipe(dir);
          return;
        }
      }

      const still = Math.hypot(dx, dy) <= TAP.move;
      // Letting go of a card that a mouse has leaned is a click on it as well, and would turn it
      // over. A finger that has moved clicks nothing.
      if (!still) swallowClick.current = e.pointerType === "mouse" ? e.timeStamp : null;
      if (!still || dt > TAP.ms) return;

      const prev = lastTap.current;
      const now = Date.now();
      if (prev && now - prev.at <= TAP.gap && distance(prev.point, p) <= 40) {
        claimGesture();
        if (view.current.zoom > MIN_ZOOM) reset();
        else zoomTo(DOUBLE_TAP_ZOOM, p);
        return;
      }

      claimGesture();
      lastTap.current = { at: now, point: p };
      // Held back so a double tap doesn't also flip the card on its way to zooming.
      tapTimer.current = setTimeout(() => {
        tapTimer.current = null;
        lastTap.current = null;
        onTap?.();
      }, TAP.gap);
    },
    [dropTap, local, onSwipe, onTap, onVerticalSwipe, reset, zoomTo],
  );

  const onPointerUp = useCallback((e: React.PointerEvent) => endPointer(e, false), [endPointer]);
  const onPointerCancel = useCallback((e: React.PointerEvent) => endPointer(e, true), [endPointer]);

  // The frame owns tapping, so the card underneath never sees a click.
  const onClickCapture = useCallback((e: React.MouseEvent) => {
    const lifted = swallowClick.current;
    swallowClick.current = null;
    if (lifted === null || e.timeStamp - lifted > CLICK_MS) return;
    e.preventDefault();
    e.stopPropagation();
  }, []);

  return {
    frameRef,
    contentRef,
    zoom,
    zoomed: zoom > MIN_ZOOM,
    canZoomIn: zoom < MAX_ZOOM,
    zoomBy,
    zoomTo,
    reset,
    forget,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onClickCapture,
    },
  };
}
