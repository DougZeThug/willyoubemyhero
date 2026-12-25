// Whether the introduction now on its way was sent from here.
//
// The commissioner presses the button on /live and needs the timer next, not nine
// seconds of film over it. Kept in memory and so per tab, on purpose: a laptop can run
// the console in one window and the TV page in another, and the TV has to play.

/** Realtime can deliver after the server has answered. Longer than a slow phone takes to hear it. */
const QUIET_AFTER_MS = 15_000;

let sending = 0;
let quietUntil = 0;

/** Wraps the request, because the broadcast can arrive before the answer does. */
export async function sendFromHere<T>(send: () => Promise<T>): Promise<T> {
  sending += 1;
  try {
    return await send();
  } finally {
    sending -= 1;
    quietUntil = Date.now() + QUIET_AFTER_MS;
  }
}

export function sentFromHere(): boolean {
  return sending > 0 || Date.now() < quietUntil;
}
