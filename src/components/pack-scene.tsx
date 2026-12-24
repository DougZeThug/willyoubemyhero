import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FoilOpening } from "@/components/foil-opening";
import { PackOpening } from "@/components/pack-opening";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { packKey } from "@/lib/foil-ceremony";
import { urlFromSet } from "@/lib/media";

type Pack = "plain" | "foil";

/** The plain pack springs shut in 280ms, and is left to finish before it goes. */
const SPRINGS_SHUT_MS = 300;

/** Whether a finger is on the pack, or has only just come off it. */
function useHeld() {
  const [held, setHeld] = useState(false);
  const down = useRef(new Set<number>());

  useEffect(() => {
    if (!held) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const lift = (e: PointerEvent) => {
      down.current.delete(e.pointerId);
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (down.current.size === 0) setHeld(false);
      }, SPRINGS_SHUT_MS);
    };
    // On the window: a finger does not have to lift where it landed.
    window.addEventListener("pointerup", lift);
    window.addEventListener("pointercancel", lift);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerup", lift);
      window.removeEventListener("pointercancel", lift);
    };
  }, [held]);

  return {
    held,
    press: (e: React.PointerEvent) => {
      down.current.add(e.pointerId);
      setHeld(true);
    },
  };
}

/**
 * Today's pack: a piece of foil where the browser can draw one, and the plain pack
 * everywhere else.
 *
 * The plain one is on screen from the first render and can be torn at once. The foil
 * gets ready behind it and takes its place in one commit, so there is always exactly
 * one pack. Whichever of the two is torn is the pack from then on.
 */
export function PackScene(props: React.ComponentProps<typeof PackOpening>) {
  const { seed, artUrl, slots, onTear, onDone } = props;
  const reduced = usePrefersReducedMotion();
  const sceneRef = useRef<HTMLDivElement>(null);
  const focusedRef = useRef(false);
  const [torn, setTorn] = useState<Pack | null>(null);
  const [failed, setFailed] = useState(false);
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const { held, press } = useHeld();

  const art = urlFromSet(artUrl);
  const key = packKey(seed, art);
  const foils = !!art && !reduced && !failed;
  // Never swapped under a finger, which would be left holding nothing.
  const shown = torn ?? (foils && readyKey === key && !held ? "foil" : "plain");

  // Said of the foil that is going, and not true of the next one, even for the same pack.
  // In a layout effect, so no frame is painted on its word.
  useLayoutEffect(() => () => setReadyKey(null), [key, foils]);

  const tear = (pack: Pack) => () => {
    const dealt = onTear();
    if (dealt) setTorn(pack);
    return dealt;
  };

  // The pack that had the keyboard is gone from the page, and its focus with it.
  useLayoutEffect(() => {
    if (!focusedRef.current) return;
    const pack = sceneRef.current?.querySelector<HTMLElement>('[aria-label="Tear the pack open"]');
    pack?.focus({ preventScroll: true });
  }, [shown]);

  return (
    <div
      ref={sceneRef}
      // The gaps of the column it stands in, which used to space the pack and its Skip.
      className="relative flex w-full flex-col items-center gap-3 sm:gap-5"
      onPointerDownCapture={shown === "plain" ? press : undefined}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onBlur={() => {
        focusedRef.current = false;
      }}
    >
      {shown === "plain" && <PackOpening {...props} onTear={tear("plain")} />}
      {(torn ? torn === "foil" : foils) && (
        <FoilOpening
          seed={seed}
          artUrl={artUrl}
          slots={slots}
          standby={shown === "plain"}
          onTear={tear("foil")}
          onDone={onDone}
          onReady={() => setReadyKey(key)}
          onFail={() => setFailed(true)}
        />
      )}
    </div>
  );
}
