import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Download, Layers } from "lucide-react";
import { plural } from "@/components/plural";
import { Button } from "@/components/ui/button";
import type { SecretCardAdminRow } from "@/components/secret-card-tile";
import { useAdminAction } from "@/hooks/use-admin-action";
import { errorMessage } from "@/lib/errors";
import { snapshotFile, untouchedDataUrl } from "@/lib/image-encode";
import { secretCardsKey } from "@/lib/query-keys";
import { saveBlob } from "@/lib/save-blob";
import { getSecretArtFiles, uploadSecretCardLayers } from "@/lib/secret-cards.functions";
import { pairDepthFiles, zipArt, type DepthPair, type Problem } from "@/lib/secret-depth";

/** "Depth on 3 of 12 cards", or nothing when storage could not be asked. */
function depthCount(cards: SecretCardAdminRow[]): string | null {
  const withArt = cards.filter((card) => card.hasArt);
  if (withArt.length === 0 || withArt.some((card) => card.hasDepth === null)) return null;
  const deep = withArt.filter((card) => card.hasDepth).length;
  return `Depth on ${deep} of ${plural(withArt.length, "card")}`;
}

/**
 * Every pair's bytes, copied before the first upload. Android can take a picked file back
 * at any moment, and the last card of a long batch waits behind all the others.
 */
async function readPairs(pairs: DepthPair[]) {
  const unreadable: Problem[] = [];
  const read: DepthPair[] = [];
  for (const pair of pairs) {
    try {
      const [maps, backdrop] = await Promise.all([
        snapshotFile(pair.maps),
        snapshotFile(pair.backdrop),
      ]);
      read.push({ ...pair, maps, backdrop });
    } catch (e) {
      unreadable.push({ key: pair.id, text: `${pair.name}: ${errorMessage(e, "unreadable")}` });
    }
  }
  return { read, unreadable };
}

/**
 * Art out, depth files back in, for the whole set at once.
 *
 * The files are made somewhere else, by hand, so this is the two ends of that trip and
 * nothing in between. One request per card: a pair that fails costs only itself.
 */
export function SecretDepthFiles({ cards }: { cards: SecretCardAdminRow[] }) {
  const qc = useQueryClient();
  const artFn = useServerFn(getSecretArtFiles);
  const layersFn = useServerFn(uploadSecretCardLayers);
  const { busy, run } = useAdminAction();
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<string | null>(null);
  // Kept on screen rather than only in a toast: a list of files to go and fix has to
  // outlast the few seconds a toast does.
  const [problems, setProblems] = useState<Problem[]>([]);
  const count = depthCount(cards);
  // Also true while the list is loading, when no file could be matched to a card.
  const nothingToDo = !cards.some((card) => card.hasArt);

  async function downloadArt() {
    setProblems([]);
    setProgress("Finding the art…");
    await run("Download failed", async () => {
      const files = await artFn();
      const { zip, saved, failed } = await zipArt(files, (done) =>
        setProgress(`Downloading ${done} of ${files.length}`),
      );
      if (zip) saveBlob(zip, "secret-card-art.zip");
      if (failed.length === 0) return `Saved the art of ${plural(saved, "card")}`;
      setProblems(failed);
      toast.error(`${plural(failed.length, "card")} missing from the download`);
      return undefined;
    });
    setProgress(null);
  }

  async function addDepth(files: File[]) {
    const { pairs, problems: leftOut } = pairDepthFiles(files, cards);
    setProblems(leftOut);
    // Its own list: adding to the one React is holding would change it under a render.
    const found = [...leftOut];
    await run("Upload failed", async () => {
      let added = 0;
      try {
        const { read, unreadable } = await readPairs(pairs);
        found.push(...unreadable);
        for (const [index, pair] of read.entries()) {
          setProgress(`Uploading ${index + 1} of ${read.length}`);
          try {
            await layersFn({
              data: {
                id: pair.id,
                version: pair.version,
                maps: await untouchedDataUrl(pair.maps),
                backdrop: await untouchedDataUrl(pair.backdrop),
              },
            });
            added += 1;
          } catch (e) {
            found.push({ key: pair.id, text: `${pair.name}: ${errorMessage(e, "upload failed")}` });
          }
        }
      } finally {
        // Whatever happened. A list that has gone stale is one of the reasons a file's
        // card cannot be found.
        await qc.invalidateQueries({ queryKey: secretCardsKey() });
      }
      setProblems(found);
      if (found.length === 0) return `Added depth to ${plural(added, "card")}`;
      toast.error(
        added > 0
          ? `Added depth to ${plural(added, "card")}, but not everything went up`
          : "No depth was added",
      );
      return undefined;
    });
    setProgress(null);
  }

  return (
    <div className="mt-3 rounded-lg border border-white/10 p-3">
      <p className="text-meta leading-snug text-muted-foreground">
        Depth files make a card&apos;s subject stand out from its background. Download the art, make
        a <code>-maps</code> and a <code>-backdrop</code> WebP for each card, and keep the rest of
        the filename as it is.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          className="flex-1 sm:flex-none"
          disabled={busy || nothingToDo}
          onClick={() => {
            downloadArt().catch(() => undefined);
          }}
        >
          <Download aria-hidden />
          Download art
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="flex-1 sm:flex-none"
          disabled={busy || nothingToDo}
          onClick={() => inputRef.current?.click()}
        >
          <Layers aria-hidden />
          Add depth files
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".webp,image/webp"
          aria-label="Depth files"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length > 0) addDepth(files).catch(() => undefined);
          }}
        />
        {count && <span className="text-label text-muted-foreground">{count}</span>}
      </div>
      <div role="status" className="text-meta leading-snug">
        {progress && <p className="mt-2 text-muted-foreground">{progress}</p>}
        {problems.length > 0 && (
          <ul className="mt-2 space-y-1 break-words text-warn">
            {problems.map(({ key, text }) => (
              <li key={key}>{text}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
