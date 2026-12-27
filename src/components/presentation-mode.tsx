import { useCallback, useEffect, useState, type ReactNode } from "react";
import { PresentationContext, usePresentationClaim } from "@/hooks/use-presentation";

export function PresentationProvider({ children }: { children: ReactNode }) {
  // How many screens want the device. Counted, because one can lie over another: an
  // introduction over the card viewer must not hand back the nav the viewer still covers.
  const [claims, setClaims] = useState(0);
  const claim = useCallback(() => {
    setClaims((n) => n + 1);
    return () => setClaims((n) => n - 1);
  }, []);
  return (
    <PresentationContext.Provider value={{ active: claims > 0, claim }}>
      {children}
    </PresentationContext.Provider>
  );
}

/**
 * Claim the screen while `active`, and give it back on unmount.
 *
 * Renders nothing itself: the room each screen is played in is that screen's own.
 */
export function PresentationMode({ active }: { active: boolean }) {
  const claim = usePresentationClaim();

  // The claim is given back on unmount as well. Navigating away mid-ceremony — a
  // back gesture out of the pack — would otherwise leave the nav faded out and
  // inert on every screen after it, with no way back to it.
  useEffect(() => (active ? claim() : undefined), [active, claim]);

  return null;
}
