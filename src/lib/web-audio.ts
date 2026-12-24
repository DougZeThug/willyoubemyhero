/** The browser's AudioContext, or undefined. Old Safari has only the prefixed one, jsdom neither. */
export function webAudio(): typeof AudioContext | undefined {
  const win = window as unknown as Partial<
    Record<"AudioContext" | "webkitAudioContext", typeof AudioContext>
  >;
  return win.AudioContext ?? win.webkitAudioContext;
}
