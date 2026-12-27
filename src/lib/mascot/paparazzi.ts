import { FLASH_AT } from "./stages";

/*
 * Sharing a card calls the photographer. The hook that makes the picture and the corner he comes
 * up in are at opposite ends of the app, so this is the one line between them.
 */

/** Puts him on, and says whether he came. */
type Appear = () => boolean;

let photographer: Appear | null = null;

/** The corner of the screen is his. Answers with what gives it back. */
export function standBy(appear: Appear): () => void {
  photographer = appear;
  return () => {
    if (photographer === appear) photographer = null;
  };
}

/** The flash and a breath after it. A share sheet lands on the corner he is standing in. */
const HOLD_MS = FLASH_AT * 1000 + 170;

/**
 * Calls him, and answers with the moment the share sheet may come up: once the flash has gone,
 * half a second after the tap. Making the picture nearly always takes longer than that, so it is
 * nearly never waited for. Where he isn't coming there is nothing to wait for at all.
 */
export function callPaparazzi(): Promise<void> {
  if (!photographer?.()) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, HOLD_MS));
}
