import { useEffect, useState } from "react";

/** A picture that has not come by now is not worth standing in anybody's way for. */
const PRINT_WAIT_MS = 2500;

/**
 * Whether a picture is as good as it is going to get: here, or not coming.
 *
 * Failed counts and so does too slow. This is for holding back a control until the thing it
 * belongs to can be seen, and a missing file must not be able to take the control with it.
 */
export function usePrintSettled(url: string): boolean {
  const [settled, setSettled] = useState<string | null>(null);

  useEffect(() => {
    const done = () => setSettled(url);
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.addEventListener("load", done);
    image.addEventListener("error", done);
    image.src = url;
    const timer = setTimeout(done, PRINT_WAIT_MS);
    return () => {
      image.removeEventListener("load", done);
      image.removeEventListener("error", done);
      clearTimeout(timer);
    };
  }, [url]);

  return settled === url;
}
