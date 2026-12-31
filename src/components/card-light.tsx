import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { TiltListener } from "@/hooks/use-card-tilt";
import type { CardLightEngine, Pose } from "@/lib/card-light";
import type { Edition } from "@/lib/card-edition";
import type { Rarity } from "@/lib/card-rarity";
import { urlFromSet, type ImageUrlSet } from "@/lib/media";

/** Long enough for a phone to finish waking up before it is asked for a context again. */
const RELIGHT_MS = 1000;
/** A GPU that keeps dropping the context is telling us something. */
const MAX_RELIGHTS = 3;

/** Matches the `.card-light` fade in styles.css. The CSS foil is dropped once it is over. */
const FADE_MS = 400;

type CardLightProps = {
  /** The art to light, or null where the card is showing no art. */
  front: ImageUrlSet | string | null;
  /** What the visible <img> is loading. It can step down to a smaller file on an error. */
  shownSrc: string | null;
  imgRef: RefObject<HTMLImageElement | null>;
  rarity: Rarity;
  edition: Edition;
  /** False while the card is magnified or covered: the light goes out and stops drawing. */
  interactive: boolean;
  /** Whether the front is the face being looked at. */
  facing: boolean;
  /** Whether the card shows all of its art, also where that is not card shaped. */
  whole?: boolean;
  /** How long a turn takes. The depth is not loaded until one is over. */
  flipMs: number;
  /** Where this component leaves its listener for useCardTilt to call every frame. */
  tiltListenerRef: RefObject<TiltListener | null>;
  /** The CSS foil, shown exactly as it always was whenever the light is not on. */
  children: ReactNode;
};

/** Which art is on the GPU, and on whose. */
type Lit = { engine: CardLightEngine; key: string };

/** A copy a canvas may read, decoded. That needs CORS, which the visible <img> must not risk. */
async function readableCopy(url: string): Promise<HTMLImageElement> {
  const copy = new Image();
  copy.crossOrigin = "anonymous";
  copy.src = url;
  await copy.decode();
  return copy;
}

/** What the browser picked for the visible <img>, or null when that is the art itself. */
function sharperThan(art: string, img: HTMLImageElement | null): string | null {
  const shown = img?.currentSrc;
  if (!shown || shown === new URL(art, document.baseURI).href) return null;
  return shown;
}

/**
 * Depth for a card whose light is already up: the player stands in front of the scene.
 *
 * Never part of the light's own `key`. Layer urls can arrive with a later refetch, and
 * the light must not blink for them. Everything that can go wrong ends the same way,
 * with the flat light that was already there. Returns whether the depth is showing.
 */
function useCardDepth({
  front,
  art,
  light,
  facing,
  flipMs,
  imgRef,
}: Pick<CardLightProps, "front" | "facing" | "flipMs" | "imgRef"> & {
  art: string | null;
  light: Lit | null;
}): boolean {
  // A turn is the busiest moment a card has, and a pack reveal is nothing but turns:
  // decoding and uploading three pictures in the middle of one would stall it.
  const [landed, setLanded] = useState(facing);
  useEffect(() => {
    if (!facing) return undefined;
    const timer = setTimeout(() => setLanded(true), flipMs);
    return () => {
      clearTimeout(timer);
      setLanded(false);
    };
  }, [facing, flipMs]);

  const layers = typeof front === "string" ? undefined : front?.layers;
  const maps = layers?.maps;
  const backdrop = layers?.backdrop;
  // Which depth the engine was handed, and in which light. A flip or a magnify leaves
  // it alone, because the engine keeps it too. The light by identity: uploading art
  // drops the depth, so stepping away and back must not count as still having it.
  // `shown` carries over to new files in the same light: the old depth is drawn until
  // the new one is, so the card is never flat in between.
  const [given, setGiven] = useState<{ light: Lit; files: string; shown: boolean } | null>(null);
  const files = `${maps} ${backdrop}`;
  const has = given !== null && given.light === light && given.files === files;

  useEffect(() => {
    if (!light || !art || !landed || has || !maps || !backdrop) return undefined;
    let stale = false;
    const load = async () => {
      // Read now, when the <img> has decoded and the browser has made its choice.
      const sharpUrl = sharperThan(art, imgRef.current);
      const [mapsCopy, backdropCopy, sharp] = await Promise.all([
        readableCopy(maps),
        readableCopy(backdrop),
        sharpUrl ? readableCopy(sharpUrl) : null,
      ]);
      if (stale) return;
      const taken = light.engine.setLayers({ maps: mapsCopy, backdrop: backdropCopy, sharp }, () =>
        setGiven((now) =>
          now?.light === light && now.files === files ? { ...now, shown: true } : now,
        ),
      );
      if (!taken) return;
      setGiven((was) => ({ light, files, shown: was?.light === light && was.shown }));
    };
    load().catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [light, art, landed, has, maps, backdrop, files, imgRef]);

  // Not `has`: until new files replace it, or new art drops it, the engine goes on
  // drawing the depth it was given, whether or not its urls are still around.
  return given !== null && given.light === light && given.shown;
}

/**
 * WebGL light over the front of a full-size card, with the CSS foil as its fallback.
 *
 * Everything that can go wrong (no WebGL2, art the browser will not let a canvas
 * read, a lost context) lands in the same place: `ready` is false and only
 * `children` render, which is the card as it was before this existed.
 */
export function CardLight({
  front,
  shownSrc,
  imgRef,
  rarity,
  edition,
  interactive,
  facing,
  whole = false,
  flipMs,
  tiltListenerRef,
  children,
}: CardLightProps) {
  // The medium file: about 145 KB, and more detail than the relief can use.
  const art = shownSrc ? urlFromSet(front, "medium") : null;
  const key = `${art} ${shownSrc}`;

  // Latched rather than followed. A card that has never been handleable (the
  // player page behind an open viewer) should not take a context at all, and one
  // that is only magnified for a moment should keep the one it has.
  const [armed, setArmed] = useState(interactive);
  if (interactive && !armed) setArmed(true);

  // Phones drop GPU contexts when the app goes to the background, and may only say
  // so once it is back. Without another try the card would stay on the CSS foil
  // until somebody closed and reopened it.
  const [lost, setLost] = useState(false);
  const relights = useRef(0);
  useEffect(() => {
    if (!lost || relights.current >= MAX_RELIGHTS) return undefined;
    const relight = () => {
      if (document.hidden) return;
      relights.current += 1;
      setLost(false);
    };
    const timer = setTimeout(relight, RELIGHT_MS);
    document.addEventListener("visibilitychange", relight);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", relight);
    };
  }, [lost]);
  const wanted = armed && art !== null && !lost;

  const [engine, setEngine] = useState<CardLightEngine | null>(null);
  useEffect(() => {
    if (!wanted || !("WebGL2RenderingContext" in window)) return undefined;
    let gone = false;
    let made: CardLightEngine | null = null;
    const start = async () => {
      const { createCardLight } = await import("@/lib/card-light");
      if (gone) return;
      made = createCardLight(() => {
        setEngine(null);
        setLost(true);
      }, whole);
      setEngine(made);
    };
    // A chunk that will not load is a card without the light, not a broken card.
    start().catch(() => undefined);
    return () => {
      gone = true;
      made?.dispose();
      setEngine(null);
    };
  }, [wanted, whole]);

  // Kept from the first render, not from when the engine arrives: the card can
  // already be leaning by the time the art is ready.
  const pose = useRef<Pose>({ x: 0, y: 0, active: 0 });
  useEffect(() => {
    engine?.lean(pose.current);
    tiltListenerRef.current = (px, py, active) => {
      pose.current = { x: px * 2 - 1, y: py * 2 - 1, active };
      engine?.lean(pose.current);
    };
    return () => {
      tiltListenerRef.current = null;
    };
  }, [engine, tiltListenerRef]);

  useEffect(() => engine?.setLook(rarity, edition), [engine, rarity, edition]);

  // Compared during render, so a new card hides the old card's light in the same
  // commit that swaps the picture.
  const [lit, setLit] = useState<Lit | null>(null);
  useEffect(() => {
    if (!engine || !art) return undefined;
    let stale = false;
    // Asked through a function: a bare check after the first one looks constant to
    // the compiler, which cannot see the cleanup run during an await.
    const isStale = () => stale;
    const load = async () => {
      // Its own copy, never the visible <img>. See preload.ts.
      const copy = await readableCopy(art);
      if (isStale() || !engine.setArt(copy)) return;
      // The browser keeps painting the previous picture until the next one has
      // decoded, and this card's light must not land on that one.
      await imgRef.current?.decode();
      if (!isStale()) setLit({ engine, key });
    };
    load().catch(() => undefined);
    return () => {
      stale = true;
      setLit(null);
    };
  }, [engine, art, key, imgRef]);

  const ready = engine !== null && lit?.engine === engine && lit.key === key;
  const live = ready && interactive;
  const layered = useCardDepth({
    front,
    art,
    light: ready ? lit : null,
    facing,
    flipMs,
    imgRef,
  });

  // Both are up for the length of the fade; dropping the foil at the start of it
  // would leave the card bare for a moment.
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    if (!live) return undefined;
    const timer = setTimeout(() => setArrived(true), FADE_MS);
    return () => {
      clearTimeout(timer);
      setArrived(false);
    };
  }, [live]);

  return (
    <>
      {ready && <LightLayer engine={engine} live={live} facing={facing} layered={layered} />}
      {!(live && arrived) && children}
    </>
  );
}

function LightLayer({
  engine,
  live,
  facing,
  layered,
}: {
  engine: CardLightEngine;
  live: boolean;
  facing: boolean;
  layered: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!hostRef.current) return undefined;
    return engine.mount(hostRef.current);
  }, [engine]);
  useLayoutEffect(() => {
    // Magnified, so this face stays in view while the canvas fades off it. A card
    // that turned away takes its canvas with it.
    if (!live && facing) engine.flatten();
    engine.setRunning(live && facing);
  }, [engine, live, facing]);

  return (
    <div
      ref={hostRef}
      className="card-light"
      data-testid="card-light"
      data-live={live || undefined}
      data-layered={layered || undefined}
      aria-hidden
    />
  );
}
