/** A browser can still be reading a big download long after the click returns. */
const RELEASE_MS = 60_000;

/** Hand a file made in the browser to the user's downloads. */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), RELEASE_MS);
}
