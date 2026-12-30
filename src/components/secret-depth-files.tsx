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
import { assertPicture, snapshotFile, untouchedDataUrl } from "@/lib/image-encode";
import { INTRO_PROBLEM, readIntroUpload } from "@/lib/intro-upload";
import { unpack } from "@/lib/new-cards";
import { secretCardsKey } from "@/lib/query-keys";
import { saveBlob } from "@/lib/save-blob";
import {
  getSecretArtFiles,
  uploadSecretCardArt,
  uploadSecretCardIntro,
  uploadSecretCardLayers,
} from "@/lib/secret-cards.functions";
import {
  sortCardFiles,
  zipArt,
  type DepthPair,
  type IntroUpload,
  type Problem,
  type Replacement,
} from "@/lib/secret-depth";

/** "Depth on 3 of 12 cards · Introductions on 1", or nothing when storage could not be asked. */
function extrasCount(cards: SecretCardAdminRow[]): string | null {
  const withArt = cards.filter((card) => card.hasArt);
  const unknown = withArt.some((card) => card.hasDepth === null || card.hasIntro === null);
  if (withArt.length === 0 || unknown) return null;
  const deep = withArt.filter((card) => card.hasDepth).length;
  const films = withArt.filter((card) => card.hasIntro).length;
  return `Depth on ${deep} of ${plural(withArt.length, "card")} · Introductions on ${films}`;
}

/** What went up: "depth to 3 cards and 4 introductions". Empty when nothing did. */
function addedText({ art, depth, intros }: Added): string {
  return [
    art > 0 ? `new art to ${plural(art, "card")}` : [],
    depth > 0 ? `depth to ${plural(depth, "card")}` : [],
    intros > 0 ? plural(intros, "introduction") : [],
  ]
    .flat()
    .join(" and ");
}

type Upload = DepthPair | IntroUpload | Replacement;
/** How many of each went up. A replacement counts as art, whatever it brought along. */
type Added = { art: number; depth: number; intros: number };

function countOf(upload: Upload): keyof Added {
  if ("art" in upload) return "art";
  return "film" in upload ? "intros" : "depth";
}

/** The same upload with its bytes in memory. Throws when they cannot be read or played. */
async function readUpload(upload: Upload): Promise<Upload> {
  if ("art" in upload) {
    const art = await snapshotFile(upload.art);
    const { maps, backdrop } = await readDepth(upload);
    const film = await readFilm(upload);
    // Before anything is sent, because the new art takes the old depth and film away with it.
    await assertPicture(art, "the new art");
    await assertPicture(maps, "the depth map");
    await assertPicture(backdrop, "the backdrop");
    return { ...upload, art, maps, backdrop, film };
  }
  if ("film" in upload) return { ...upload, film: await readFilm(upload) };
  return { ...upload, ...(await readDepth(upload)) };
}

async function readFilm(upload: IntroUpload): Promise<File> {
  const film = await snapshotFile(upload.film);
  const { intro } = await readIntroUpload(film);
  if (intro !== "ready") throw new Error(INTRO_PROBLEM[intro ?? "stripped"]);
  return film;
}

async function readDepth(upload: DepthPair) {
  const [maps, backdrop] = await Promise.all([
    snapshotFile(upload.maps),
    snapshotFile(upload.backdrop),
  ]);
  return { maps, backdrop };
}

/**
 * Every upload's bytes, copied before the first of them is sent. Android can take a picked
 * file back at any moment, and the last card of a long batch waits behind all the others.
 */
async function readUploads(uploads: Upload[]) {
  const unreadable: Problem[] = [];
  const read: Upload[] = [];
  for (const upload of uploads) {
    try {
      read.push(await readUpload(upload));
    } catch (e) {
      unreadable.push(problemWith(upload, errorMessage(e, "unreadable")));
    }
  }
  return { read, unreadable };
}

/** A card can be in the list twice, for its depth and for its film. */
function problemWith(upload: Upload, text: string): Problem {
  const key = countOf(upload) === "intros" ? `${upload.id} film` : upload.id;
  return { key, text: `${upload.name}: ${text}` };
}

/**
 * Art out, depth files and introductions back in, for the whole set at once.
 *
 * The files are made somewhere else, by hand, so this is the two ends of that trip and
 * nothing in between. One request per pair and per film: one that fails costs only itself.
 */
export function SecretDepthFiles({ cards }: { cards: SecretCardAdminRow[] }) {
  const qc = useQueryClient();
  const artFn = useServerFn(getSecretArtFiles);
  const newArtFn = useServerFn(uploadSecretCardArt);
  const layersFn = useServerFn(uploadSecretCardLayers);
  const introFn = useServerFn(uploadSecretCardIntro);
  const { busy, run } = useAdminAction();
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<string | null>(null);
  // Kept on screen rather than only in a toast: a list of files to go and fix has to
  // outlast the few seconds a toast does.
  const [problems, setProblems] = useState<Problem[]>([]);
  const count = extrasCount(cards);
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

  async function send(upload: Upload, added: Added) {
    if (!("art" in upload)) {
      await sendExtras(upload);
      added[countOf(upload)] += 1;
      return;
    }
    // First, because the rest is only taken for the art it was made from. Its own bytes, too: the
    // depth was cut from exactly this picture.
    const { id, version, art } = upload;
    await newArtFn({ data: { id, version, dataUrl: await untouchedDataUrl(art) } });
    // Counted here: it is up, whatever becomes of the rest.
    added.art += 1;
    try {
      await sendExtras(upload);
    } catch (e) {
      // The old depth and film went with the old art, so this card is worse off than before.
      const why = errorMessage(e, "upload failed");
      throw new Error(
        `its new art is up without all that goes with it. Add its files again: ${why}`,
        { cause: e },
      );
    }
  }

  async function sendExtras(upload: Upload) {
    const { id, version } = upload;
    if ("maps" in upload) {
      const maps = await untouchedDataUrl(upload.maps);
      const backdrop = await untouchedDataUrl(upload.backdrop);
      await layersFn({ data: { id, version, maps, backdrop } });
    }
    if ("film" in upload) {
      await introFn({ data: { id, version, file: await untouchedDataUrl(upload.film) } });
    }
  }

  async function addFiles(files: File[]) {
    setProgress("Checking the files…");
    await run("Upload failed", async () => {
      const unpacked = (await unpack(files)).map(({ file }) => file);
      const { replacements, pairs, intros, problems: leftOut } = sortCardFiles(unpacked, cards);
      setProblems(leftOut);
      const found = [...leftOut];
      const added: Added = { art: 0, depth: 0, intros: 0 };
      try {
        const { read, unreadable } = await readUploads([...replacements, ...pairs, ...intros]);
        found.push(...unreadable);
        // A film that is gone or broken is named before anything is sent. In a copy: adding
        // to the list React is holding would change it under a render.
        setProblems([...found]);
        for (const [index, upload] of read.entries()) {
          setProgress(`Uploading ${index + 1} of ${read.length}. Keep this page open.`);
          try {
            await send(upload, added);
          } catch (e) {
            found.push(problemWith(upload, errorMessage(e, "upload failed")));
          }
        }
      } finally {
        // Whatever happened. A list that has gone stale is one of the reasons a file's
        // card cannot be found.
        await qc.invalidateQueries({ queryKey: secretCardsKey() });
      }
      setProblems(found);
      const done = addedText(added);
      if (found.length === 0) return `Added ${done}`;
      toast.error(done ? `Added ${done}, but not everything went up` : "Nothing was added");
      return undefined;
    });
    setProgress(null);
  }

  return (
    <div className="mt-3 rounded-lg border border-white/10 p-3">
      <p className="text-meta leading-snug text-muted-foreground">
        Depth files make a card&apos;s subject stand out from its background. Download the art, make
        a <code>-maps</code> and a <code>-backdrop</code> WebP for each card, and keep the rest of
        the filename as it is. An <code>-introduction</code> file is the film of a card, and a{" "}
        <code>-new-art</code> file with all three, under a higher number, replaces the card. A zip
        of them works too.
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
          Add files
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".webp,image/webp,.zip,application/zip"
          aria-label="Depth files and introductions"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length > 0) addFiles(files).catch(() => undefined);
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
