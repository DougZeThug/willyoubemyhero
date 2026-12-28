import { useState, type Dispatch, type SetStateAction } from "react";
import { secretCardsKey } from "@/lib/query-keys";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { UploadCloud, X } from "lucide-react";
import {
  createSecretCards,
  uploadSecretCardIntro,
  uploadSecretCardLayers,
} from "@/lib/secret-cards.functions";
import { isOut, launchLabel, type CardLaunch } from "@/lib/card-launch";
import { encodeUploadImage, snapshotFile, untouchedDataUrl } from "@/lib/image-encode";
import { nameFromFile, newCardId, sortNewCards, unpack, type NewCard } from "@/lib/new-cards";
import type { Problem } from "@/lib/secret-depth";
import { errorMessage } from "@/lib/errors";
import type { SecretCollection } from "@/lib/secret-cards";
import { plural } from "@/components/plural";
import { ImageDropZone } from "@/components/admin/image-drop-zone";
import { leaveOutExports, leaveOutRosterExtras } from "@/components/admin/leave-out-exports";
import { isUploadImage, MAX_IMAGE_BYTES, MAX_IMAGE_MB } from "@/components/admin/image-limits";
import type { useAdminAction } from "@/hooks/use-admin-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const MAX_FLAVOUR = 240;

export type Draft = {
  /** The id the card will have, worked out from its file. See `newCardId`. */
  id: string;
  name: string;
  flavour: string;
  collection: string | null;
  file: File;
  maps?: File;
  backdrop?: File;
  film?: File;
  previewUrl: string;
};

/** What comes with a staged card, in words. Nothing for a face on its own. */
function extrasOf({ maps, backdrop, film }: Draft): string | null {
  const parts = [maps && backdrop ? ["depth"] : [], film ? ["introduction"] : []].flat();
  return parts.length > 0 ? `With its ${parts.join(" and ")}` : null;
}

const SELECT_CLASS =
  "min-h-11 w-full min-w-0 rounded border border-border-strong bg-background px-1.5 text-base text-foreground pointer-fine:min-h-0 pointer-fine:text-xs";

/**
 * The drop zone and the staged cards waiting to be named and saved. The staged
 * list is owned by the panel (it also decides whether to say "no cards yet"), the
 * rest of the upload — the sticky set, reading the files, the save — lives here.
 */
export function SecretUploadDrafts({
  drafts,
  setDrafts,
  pickerSets,
  launch,
  busy,
  run,
}: {
  drafts: Draft[];
  setDrafts: Dispatch<SetStateAction<Draft[]>>;
  pickerSets: SecretCollection[];
  /** What is planned, or undefined while that is not known. Nothing goes up before it is. */
  launch: CardLaunch | undefined;
  busy: boolean;
  run: ReturnType<typeof useAdminAction>["run"];
}) {
  const qc = useQueryClient();
  const createFn = useServerFn(createSecretCards);
  const layersFn = useServerFn(uploadSecretCardLayers);
  const introFn = useServerFn(uploadSecretCardIntro);
  const [progress, setProgress] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const launchesAt = launch?.goesLiveAt && !isOut(launch.goesLiveAt) ? launch.goesLiveAt : null;
  // Which set new uploads are filed into. Sticky across drops, because the whole
  // point is dumping twelve WAGs in one go.
  const [uploadCollection, setUploadCollection] = useState<string | null>(null);

  // A hidden set stops being an option, but the ids held in state do not know
  // that: the sticky target and any staged draft would keep pointing at it while
  // every <select> fell back to showing "Unsorted", and the next batch would be
  // filed into a set the admin can no longer see as chosen. Clamped where it is
  // read rather than reset from an effect, so showing the set again restores the
  // choice instead of having quietly forgotten it.
  const activeIds = new Set(pickerSets.map((c) => c.id));
  const activeOrNull = (id: string | null) => (id && activeIds.has(id) ? id : null);
  const effectiveUpload = activeOrNull(uploadCollection);
  const setNamed = (label: string | null) =>
    pickerSets.find((c) => c.label.toLowerCase() === label?.trim().toLowerCase())?.id ?? null;

  async function stage({ file, folder, ...extras }: NewCard): Promise<Draft | null> {
    if (!isUploadImage(file)) {
      toast.error(`${file.name}: card art must be a PNG, JPEG, or WebP`);
      return null;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      toast.error(`${file.name}: card art is over ${MAX_IMAGE_MB} MB`);
      return null;
    }
    // Read the bytes now, while the OS handle is still alive. One unreadable
    // file is rejected on its own so the rest of the batch stays staged.
    try {
      const [staged, maps, backdrop, film] = await Promise.all(
        [file, extras.maps, extras.backdrop, extras.film].map((f) => f && snapshotFile(f)),
      );
      if (!staged) return null;
      return {
        id: await newCardId(staged),
        name: nameFromFile(file.name, folder),
        flavour: "",
        // A folder in a zip is the set its cards go in, by the name the set has here.
        collection: setNamed(folder) ?? effectiveUpload,
        file: staged,
        maps,
        backdrop,
        film,
        // Revoked in clearDrafts / removeDraft, and after a successful save.
        previewUrl: URL.createObjectURL(staged),
      };
    } catch (e) {
      toast.error(errorMessage(e, `Couldn't read ${file.name}`));
      return null;
    }
  }

  function addFiles(files: File[]) {
    return run("Couldn't read those files", async () => {
      setProblems([]);
      const picked = await unpack(files);
      const allowed = new Set(leaveOutExports(picked.map((p) => p.file)));
      const sorted = sortNewCards(picked.filter((p) => allowed.has(p.file)));
      const faces = new Set(
        leaveOutRosterExtras([...sorted.cards.map((c) => c.file), ...sorted.rest]),
      );
      const next: Draft[] = [];
      for (const card of sorted.cards.filter((c) => faces.has(c.file))) {
        const draft = await stage(card);
        if (draft) next.push(draft);
      }
      const unknown = new Set(
        sorted.cards.flatMap((c) => (c.folder && !setNamed(c.folder) ? [c.folder] : [])),
      );
      for (const folder of unknown) toast.error(`There is no set called ${folder}`);
      setDrafts((prev) => {
        const all = [...prev];
        for (const d of next) {
          const at = all.findIndex((x) => x.id === d.id);
          const staged = all[at];
          if (!staged) {
            all.push(d);
            continue;
          }
          // The same picture twice is one card, as it was typed. What came with it this time counts:
          // that is how somebody brings the half of the depth that was missing.
          const { maps = staged.maps, backdrop = staged.backdrop, film = staged.film } = d;
          all[at] = { ...staged, maps, backdrop, film };
          URL.revokeObjectURL(d.previewUrl);
        }
        return all;
      });
    });
  }

  /** One card and what goes with it. Answers whether it was there before. */
  async function send(draft: Draft): Promise<boolean> {
    const { results } = await createFn({
      data: {
        waits: launchesAt !== null,
        cards: [
          {
            id: draft.id,
            name: draft.name.trim(),
            // Wording stays optional and editable later. The art gets uploaded at
            // 11pm; the jokes get written on the train. A form that refuses to save
            // without wording guarantees seven unfinished cards.
            flavour: draft.flavour.trim() || undefined,
            collection: activeOrNull(draft.collection) ?? undefined,
            dataUrl: await encodeUploadImage(draft.file),
          },
        ],
      },
    });
    const added = results[0];
    if (!added?.ok) throw new Error(added?.error ?? "upload failed");
    const { maps, backdrop, film } = draft;
    if (!maps && !backdrop && !film) return added.already;
    const { id, version } = added;
    if (!version) throw new Error("its art was replaced since, so its depth was left out");
    if (maps && backdrop) {
      const [mapsUrl, backdropUrl] = [await untouchedDataUrl(maps), await untouchedDataUrl(backdrop)]; // prettier-ignore
      await layersFn({ data: { id, version, maps: mapsUrl, backdrop: backdropUrl } });
    }
    if (film) await introFn({ data: { id, version, file: await untouchedDataUrl(film) } });
    if (!maps !== !backdrop) throw new Error("only half of its depth is there");
    return added.already;
  }

  function saveDrafts() {
    if (drafts.length === 0) return;
    if (drafts.some((d) => !d.name.trim())) {
      toast.error("Give the card a name");
      return;
    }
    return run("Upload failed", async () => {
      const failed: Problem[] = [];
      let added = 0;
      let before = 0;
      // One request per card. A batch of ninety is far more than one request can carry, and this
      // way one that fails costs only itself: it stays staged, and Add tries it again.
      for (const [index, draft] of drafts.entries()) {
        setProgress(`Uploading ${index + 1} of ${drafts.length}`);
        try {
          if (await send(draft)) before += 1;
          else added += 1;
          removeDraft(draft.id);
        } catch (e) {
          failed.push({
            key: draft.id,
            text: `${draft.name}: ${errorMessage(e, "upload failed")}`,
          });
        }
      }
      setProgress(null);
      setProblems(failed);
      await qc.invalidateQueries({ queryKey: secretCardsKey() });
      if (failed.length > 0) toast.error(`${plural(failed.length, "card")} failed to upload`);
      if (added + before === 0) return;
      const there = before > 0 ? `, ${before} already there` : "";
      return `${added} added to the set${there}`;
    });
  }

  function clearDrafts() {
    setDrafts((prev) => {
      prev.forEach((d) => URL.revokeObjectURL(d.previewUrl));
      return [];
    });
  }

  function removeDraft(id: string) {
    setDrafts((prev) => {
      prev.filter((d) => d.id === id).forEach((d) => URL.revokeObjectURL(d.previewUrl));
      return prev.filter((d) => d.id !== id);
    });
  }

  function patchDraft(index: number, patch: Partial<Draft>) {
    setDrafts((prev) => prev.map((x, j) => (index === j ? { ...x, ...patch } : x)));
  }

  const actions = (
    <div className="flex gap-2">
      <Button
        size="sm"
        variant="secondary"
        onClick={clearDrafts}
        disabled={busy}
        className="min-h-11 flex-1 sm:min-h-0 sm:flex-none"
      >
        Cancel
      </Button>
      <Button
        size="sm"
        onClick={() => void saveDrafts()}
        disabled={busy || !launch?.ready}
        className="min-h-11 flex-1 sm:min-h-0 sm:flex-none"
      >
        {busy ? (progress ?? "One moment…") : `Add ${drafts.length} to the set`}
      </Button>
    </div>
  );

  return (
    <>
      <ImageDropZone
        onFiles={(files) => void addFiles(files)}
        multiple
        zips
        busy={busy}
        className="mt-3 p-5"
      >
        <UploadCloud className="mx-auto h-8 w-8 text-primary/70" aria-hidden />
        <p className="mt-2 text-sm font-semibold text-foreground">
          {busy ? (
            (progress ?? "Reading the files…")
          ) : (
            <span className="max-sm:hidden">Drop card art here</span>
          )}
          {!busy && <span className="sm:hidden">Add card art</span>}
        </p>
        <p className="mt-1 text-meta leading-snug text-muted-foreground">
          The filename becomes the card&apos;s name. PNG, JPEG or WebP, up to {MAX_IMAGE_MB} MB.
          Portrait, roughly 5:7. Or a zip of cards with their depth and introductions.
        </p>
        {/* The whole box is a drop target, but on a phone there is nothing to
            drop from — an explicit button is the affordance that reads as tappable. */}
        <Button
          size="sm"
          variant="secondary"
          type="button"
          className="mt-3 min-h-11 sm:min-h-0"
          disabled={busy}
        >
          Browse files
        </Button>
        {drafts.length > 0 && (
          <p className="mt-2 text-label font-semibold text-primary">{drafts.length} staged</p>
        )}
        {/* Filed on the way in, so a batch of twelve is one pick rather than
            twelve. Stops the click from reaching the drop target behind it. */}
        <label
          className="mx-auto mt-3 flex max-w-xs items-center gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="shrink-0 text-label text-muted-foreground">Add to</span>
          <select
            value={effectiveUpload ?? ""}
            onChange={(e) => setUploadCollection(e.target.value || null)}
            className={SELECT_CLASS}
            aria-label="Set for new uploads"
          >
            <option value="">Unsorted</option>
            {pickerSets.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      </ImageDropZone>

      {/* Said before anything is sent, because a card somebody has pulled cannot be taken back. */}
      <p className={cn("mt-2 text-meta leading-snug", launchesAt ? "text-primary" : "text-warn")}>
        {!launch
          ? "Checking when new cards go into packs…"
          : !launch.ready
            ? "Run the launch script in Lovable first. Until then a new card would go straight into packs, so nothing can be added."
            : launchesAt
              ? `New cards wait, and go into packs on ${launchLabel(launchesAt)}, New York time.`
              : "No launch is planned. New cards go into packs as soon as they are added."}
      </p>
      {problems.length > 0 && (
        <ul role="alert" className="mt-2 space-y-0.5 text-meta leading-snug text-destructive">
          {problems.map((p) => (
            <li key={p.key}>{p.text}</li>
          ))}
        </ul>
      )}

      {drafts.length > 0 && (
        <div className="mt-3 space-y-2">
          {/* Over a long list as well: the end of ninety cards is a long way down a phone. */}
          {drafts.length > 6 && actions}
          {drafts.map((d, i) => (
            <div key={d.id} className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
              <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3">
                <img
                  src={d.previewUrl}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="aspect-[5/7] w-16 shrink-0 rounded-md border border-white/10 object-cover"
                />
                <div className="min-w-0 space-y-1.5">
                  <Input
                    value={d.name}
                    placeholder="Gary the Grill"
                    maxLength={60}
                    aria-label={`Name for ${d.file.name}`}
                    onChange={(e) => patchDraft(i, { name: e.target.value })}
                  />
                  <Input
                    value={d.flavour}
                    placeholder="Lit at 11am. Still going at 11pm."
                    maxLength={MAX_FLAVOUR}
                    aria-label={`Wording for ${d.file.name}`}
                    onChange={(e) => patchDraft(i, { flavour: e.target.value })}
                  />
                  <p className="text-meta leading-snug text-muted-foreground">
                    One line, printed on the back. This is the whole joke — keep it short.
                  </p>
                  {extrasOf(d) && (
                    <p className="text-meta font-semibold text-primary">{extrasOf(d)}</p>
                  )}
                  <label className="flex items-center gap-2">
                    <span className="shrink-0 text-label text-muted-foreground">Set</span>
                    <select
                      value={activeOrNull(d.collection) ?? ""}
                      aria-label={`Set for ${d.file.name}`}
                      onChange={(e) => patchDraft(i, { collection: e.target.value || null })}
                      className={SELECT_CLASS}
                    >
                      <option value="">Unsorted</option>
                      {pickerSets.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <button
                  onClick={() => removeDraft(d.id)}
                  aria-label={`Remove ${d.file.name}`}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border-strong text-muted-foreground transition-colors hover:border-destructive hover:text-destructive"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
          {actions}
        </div>
      )}
    </>
  );
}
