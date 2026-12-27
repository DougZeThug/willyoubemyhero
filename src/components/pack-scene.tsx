import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { FoilOpening } from "@/components/foil-opening";
import { PackLight } from "@/components/pack-light";
import { PackOpening } from "@/components/pack-opening";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { packKey } from "@/lib/foil-ceremony";
import { PACK_FOIL } from "@/lib/brand";
import { cn } from "@/lib/utils";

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
export function PackScene({
  head,
  foot,
  wrapUrl = PACK_FOIL,
  ...props
}: Omit<React.ComponentProps<typeof PackOpening>, "openRef" | "wrapUrl"> & {
  /** What stands over the pack, and what is said under its button. */
  head?: ReactNode;
  foot?: ReactNode;
  wrapUrl?: string;
}) {
  const { seed, backUrl, slots, onTear, onDone } = props;
  const openRef = useRef<(() => void) | null>(null);
  const reduced = usePrefersReducedMotion();
  const sceneRef = useRef<HTMLDivElement>(null);
  const focusedRef = useRef(false);
  const [torn, setTorn] = useState<Pack | null>(null);
  const [failed, setFailed] = useState(false);
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const { held, press } = useHeld();

  const key = packKey(seed, wrapUrl);
  const foils = !reduced && !failed;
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
      className="nf-pack-scene"
      onPointerDownCapture={shown === "plain" ? press : undefined}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onBlur={() => {
        focusedRef.current = false;
      }}
    >
      {head}
      <PackLight />
      {shown === "plain" && (
        <PackOpening {...props} wrapUrl={wrapUrl} openRef={openRef} onTear={tear("plain")} />
      )}
      {(torn ? torn === "foil" : foils) && (
        <FoilOpening
          seed={seed}
          wrapUrl={wrapUrl}
          backUrl={backUrl}
          openRef={openRef}
          slots={slots}
          standby={shown === "plain"}
          onTear={tear("foil")}
          onDone={onDone}
          onReady={setReadyKey}
          onFail={() => setFailed(true)}
        />
      )}
      {/* Its place is kept once it is used, so nothing under the pack moves while it opens. */}
      <div className={cn("nf-pack-foot", torn && "invisible")}>
        <button
          type="button"
          onClick={() => openRef.current?.()}
          className="nf-btn nf-btn-lg w-full"
        >
          Tear open <ArrowRight aria-hidden className="h-5 w-5" />
        </button>
        {foot}
      </div>
    </div>
  );
}
