import { cardUrlsKey } from "@/lib/query-keys";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { plural } from "@/components/plural";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Upload, X, CheckCircle2, AlertTriangle } from "lucide-react";
import { uploadCardLayers, uploadParticipantCardsBulk } from "@/lib/media.functions";
import { MAX_LAYER_BYTES, MAX_LAYER_MB, type CardLayers, type CardSide } from "@/lib/media";
import type { LayerKind } from "@/lib/art-export";
import {
  encodeUploadImageVariants,
  snapshotFile,
  untouchedDataUrl,
  type EncodedImageSizes,
} from "@/lib/image-encode";
import { AdminSection } from "@/components/admin-section";
import { ImageDropZone } from "@/components/admin/image-drop-zone";
import { leaveOutExports } from "@/components/admin/leave-out-exports";
import { isUploadImage, MAX_IMAGE_BYTES, MAX_IMAGE_MB } from "@/components/admin/image-limits";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/errors";

const LAYER_LABEL: Record<LayerKind, string> = { maps: "Depth map", backdrop: "Backdrop" };
const OTHER_LAYER: Record<LayerKind, LayerKind> = { maps: "backdrop", backdrop: "maps" };

type Candidate = {
  id: string;
  file: File;
  previewUrl: string;
  eventParticipantId: string | null;
  side: CardSide;
  /** Which depth file this is, or null for a card face. See `detectLayer`. */
  layer: LayerKind | null;
  /** True when the filename matched a player automatically. */
  autoMatched: boolean;
  oversize: boolean;
};

export type BulkTarget = { id: string; name: string; nickname?: string | null };

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * "tom-maps (1).webp" and "ryan-pham-backdrop.webp" are a card's depth files.
 *
 * Looser than the names we hand out ("tomMaps2", "tom-back-drop"), because the two
 * mistakes are not equal: a layer file taken for a card face replaces the player's
 * real art, which deletes it, while a face held back as a layer costs a rename.
 */
const LAYER_WORD = /back[^a-z0-9]*drops?|maps?/;

function detectLayer(filename: string): { layer: LayerKind | null; rest: string } {
  const name = filename.toLowerCase();
  const word = LAYER_WORD.exec(name)?.[0];
  if (!word) return { layer: null, rest: normalize(filename) };
  return {
    layer: word.startsWith("back") ? "backdrop" : "maps",
    rest: normalize(name.replace(word, " ")),
  };
}

/** Filenames like "josh-eden-back.png" or "herr_b.jpg" declare which face they are. */
function detectSide(normalized: string): { side: CardSide; rest: string } {
  const tokens = normalized.split(" ").filter(Boolean);
  const last = tokens[tokens.length - 1];
  if (last === "back" || last === "b" || last === "rear") {
    return { side: "back", rest: tokens.slice(0, -1).join(" ") };
  }
  if (last === "front" || last === "f") {
    return { side: "front", rest: tokens.slice(0, -1).join(" ") };
  }
  return { side: "front", rest: normalized };
}

/**
 * Score a filename against a player. Token overlap rather than exact equality so
 * "DSC_ryan-marquart-final" still lands on Ryan Marquart.
 */
function scoreMatch(fileTokens: string[], target: BulkTarget): number {
  const nameTokens = normalize(target.name).split(" ").filter(Boolean);
  const nickTokens = target.nickname ? normalize(target.nickname).split(" ").filter(Boolean) : [];
  const candidates = [...nameTokens, ...nickTokens];
  if (candidates.length === 0) return 0;

  let score = 0;
  for (const token of candidates) {
    if (token.length < 2) continue;
    if (fileTokens.includes(token)) score += token.length >= 4 ? 2 : 1;
    else if (fileTokens.some((f) => f.length >= 4 && (f.includes(token) || token.includes(f)))) {
      score += 1;
    }
  }
  // Both parts of a full name matching is a much stronger signal than one.
  const surname = nameTokens[nameTokens.length - 1];
  if (nameTokens.length > 1 && surname && fileTokens.includes(surname)) score += 2;
  return score;
}

function bestMatch(filename: string, targets: BulkTarget[]) {
  const { layer, rest: name } = detectLayer(filename);
  const { side, rest } = detectSide(name);
  const tokens = rest.split(" ").filter(Boolean);
  let best: { id: string; score: number } | null = null;
  // Two Weidensauls and two Ryans on this roster, so `weidensaul-back.png` scores
  // identically for both. Keeping the first one would hand the card to whoever
  // happens to sit earlier in the running order — a match that silently changes
  // when the commissioner reorders the combine. A tie means "ask the human".
  let tied = false;
  for (const t of targets) {
    const score = scoreMatch(tokens, t);
    if (score <= 0) continue;
    if (!best || score > best.score) {
      best = { id: t.id, score };
      tied = false;
    } else if (score === best.score) {
      tied = true;
    }
  }
  // Require a real signal — a single weak token match is a guess, not a match.
  return { side, layer, id: best && !tied && best.score >= 2 ? best.id : null };
}

/** A layer goes up as it is, so it gets less room than a face, which is re-encoded first. */
function sizeCap(layer: LayerKind | null): { bytes: number; mb: number } {
  return layer
    ? { bytes: MAX_LAYER_BYTES, mb: MAX_LAYER_MB }
    : { bytes: MAX_IMAGE_BYTES, mb: MAX_IMAGE_MB };
}

/**
 * Why a layer file cannot go up yet, or null when it can.
 *
 * The server takes both halves together, because a map without its own backdrop is
 * worse than no depth at all, so a row's answer depends on the others.
 */
function layerProblem(item: Candidate, layer: LayerKind, items: Candidate[]): string | null {
  if (item.file.type !== "image/webp") return "Has to be a WebP file";
  if (!item.eventParticipantId) return null;
  const theirs = items.filter((i) => i.eventParticipantId === item.eventParticipantId);
  const half = (kind: LayerKind) => theirs.filter((i) => i.layer === kind);
  const other = OTHER_LAYER[layer];
  const partners = half(other);
  if (half(layer).length > 1) return `Two ${LAYER_LABEL[layer].toLowerCase()} files. Remove one`;
  if (partners.length === 0) return `Missing its ${LAYER_LABEL[other].toLowerCase()} file`;
  if (partners.length > 1 || partners.some((p) => p.oversize || p.file.type !== "image/webp")) {
    return `Fix the ${LAYER_LABEL[other].toLowerCase()} file first`;
  }
  // Depth drawn for the new art must not land on the old art it is replacing, and an
  // unmatched face could be anybody's.
  if (theirs.some((i) => !i.layer && i.oversize)) return "Fix this player's card file first";
  if (items.some((i) => !i.layer && !i.eventParticipantId)) return "Match the card files first";
  return null;
}

type Matched = Candidate & { eventParticipantId: string };

function isReady(item: Candidate, items: Candidate[]): item is Matched {
  if (!item.eventParticipantId || item.oversize) return false;
  return item.layer === null || layerProblem(item, item.layer, items) === null;
}

type FaceUpload = { eventParticipantId: string; side: CardSide; dataUrls: EncodedImageSizes };
type FaceResult = { eventParticipantId: string; side: CardSide; ok: boolean; error?: string };
type LayerUpload = { eventParticipantId: string } & CardLayers;

type Outcome = {
  /** The rows that are on the server and can leave the list. */
  sent: Set<string>;
  failures: string[];
};

/** The faces of a batch. Also says whose failed, because their layers must wait. */
async function sendFaces(
  faces: Matched[],
  upload: (items: FaceUpload[]) => Promise<{ results: FaceResult[] }>,
): Promise<Outcome & { failedPlayers: Set<string> }> {
  if (faces.length === 0) return { sent: new Set(), failures: [], failedPlayers: new Set() };
  const items = await Promise.all(
    faces.map(async (i) => ({
      eventParticipantId: i.eventParticipantId,
      side: i.side,
      dataUrls: await encodeUploadImageVariants(i.file),
    })),
  );
  const { results } = await upload(items);
  const failed = results.filter((r) => !r.ok);
  const failedKeys = new Set(failed.map((f) => `${f.eventParticipantId}:${f.side}`));
  const ok = faces.filter((f) => !failedKeys.has(`${f.eventParticipantId}:${f.side}`));
  return {
    sent: new Set(ok.map((f) => f.id)),
    failures: failed.map((f) => f.error ?? ""),
    failedPlayers: new Set(failed.map((f) => f.eventParticipantId)),
  };
}

/** One request per player, so one bad pair costs only itself. */
async function sendLayers(
  layers: Matched[],
  upload: (pair: LayerUpload) => Promise<unknown>,
): Promise<Outcome> {
  const sent = new Set<string>();
  const failures: string[] = [];
  for (const maps of layers.filter((i) => i.layer === "maps")) {
    const backdrop = layers.find(
      (i) => i.layer === "backdrop" && i.eventParticipantId === maps.eventParticipantId,
    );
    if (!backdrop) continue;
    try {
      await upload({
        eventParticipantId: maps.eventParticipantId,
        maps: await untouchedDataUrl(maps.file),
        backdrop: await untouchedDataUrl(backdrop.file),
      });
      sent.add(maps.id).add(backdrop.id);
    } catch (e) {
      failures.push(errorMessage(e, "Depth upload failed"));
    }
  }
  return { sent, failures };
}

function uploadedMessage(cards: number, depths: number): string {
  const parts = [
    cards > 0 ? plural(cards, "card") : null,
    depths > 0 ? `depth for ${plural(depths, "card")}` : null,
  ];
  return `Uploaded ${parts.filter(Boolean).join(" and ")}`;
}

export function CardBulkUpload({ eventId, targets }: { eventId: string; targets: BulkTarget[] }) {
  const qc = useQueryClient();
  const bulkFn = useServerFn(uploadParticipantCardsBulk);
  const layersFn = useServerFn(uploadCardLayers);
  const [items, setItems] = useState<Candidate[]>([]);
  const [busy, setBusy] = useState(false);

  const addFiles = useCallback(
    async (files: FileList | File[]) => {
      const rest = leaveOutExports(Array.from(files));
      // Already said why, and "no files found" on top of it would be wrong.
      if (rest.length === 0) return;
      const next: Candidate[] = [];
      for (const file of rest) {
        // Some browsers report an empty MIME type for dragged files, so fall
        // back to the extension rather than silently dropping the file.
        if (!isUploadImage(file)) continue;
        // Copy the bytes now: an Android gallery handle can be revoked between
        // staging and save, which is what surfaced the raw NotReadableError.
        let staged: File;
        try {
          staged = await snapshotFile(file);
        } catch (e) {
          toast.error(errorMessage(e, `Couldn't read ${file.name}`));
          continue;
        }
        const { side, layer, id } = bestMatch(file.name, targets);
        next.push({
          id: `${file.name}-${file.size}-${file.lastModified}`,
          file: staged,
          previewUrl: URL.createObjectURL(staged),
          eventParticipantId: id,
          side,
          layer,
          autoMatched: !!id,
          oversize: file.size > sizeCap(layer).bytes,
        });
      }
      if (next.length === 0) {
        toast.error("No PNG, JPEG, or WebP files found");
        return;
      }
      setItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const fresh = next.filter((n) => !seen.has(n.id));
        // Release preview URLs for files that were already staged.
        next.filter((n) => seen.has(n.id)).forEach((n) => URL.revokeObjectURL(n.previewUrl));
        return [...prev, ...fresh];
      });
    },
    [targets],
  );

  const removeItem = useCallback((id: string) => {
    setItems((prev) => {
      // Defensive: ids can repeat when the same file is dropped twice, so revoke
      // every url we are about to drop rather than just the first match.
      prev.filter((p) => p.id === id).forEach((p) => URL.revokeObjectURL(p.previewUrl));
      return prev.filter((p) => p.id !== id);
    });
  }, []);

  function clearAll() {
    items.forEach((i) => URL.revokeObjectURL(i.previewUrl));
    setItems([]);
  }

  // A blob url outlives the component that made it: it is scoped to the
  // document, and this app routes on the client, so walking off /admin with
  // files still staged pinned every one of them — and each pins a whole byte
  // copy, because addFiles snapshots the file before previewing it. Through a
  // ref and an empty dep list so this fires on unmount only; keyed on `items` it
  // would revoke the previews on the very render that added them.
  const itemsRef = useRef<Candidate[]>(items);
  useEffect(() => {
    itemsRef.current = items;
  });
  useEffect(() => () => itemsRef.current.forEach((i) => URL.revokeObjectURL(i.previewUrl)), []);

  const ready = useMemo(() => items.filter((i): i is Matched => isReady(i, items)), [items]);
  const unmatched = items.length - ready.length;

  async function onUpload() {
    if (ready.length === 0) return;
    setBusy(true);
    try {
      // Faces first: a new front has a new path, and layers are filed under whichever
      // front the row points at when they arrive.
      const faces = await sendFaces(
        ready.filter((i) => !i.layer),
        (items) => bulkFn({ data: { eventId, items } }),
      );
      const layers = await sendLayers(
        ready.filter((i) => i.layer && !faces.failedPlayers.has(i.eventParticipantId)),
        (pair) => layersFn({ data: { eventId, ...pair } }),
      );
      await qc.invalidateQueries({ queryKey: cardUrlsKey(eventId) });

      const failures = [...faces.failures, ...layers.failures];
      if (failures.length === 0) {
        toast.success(uploadedMessage(faces.sent.size, layers.sent.size / 2));
      } else {
        const tried = faces.sent.size + layers.sent.size / 2 + failures.length;
        toast.error(`${failures.length} of ${tried} failed: ${failures[0]}`);
      }
      // Only what is on the server leaves, so a failure, a skipped layer and a row
      // that was never ready are all still there to deal with. One predicate for
      // both halves, so the rows dropped and the previews released cannot drift apart.
      const done = (p: Candidate) => faces.sent.has(p.id) || layers.sent.has(p.id);
      setItems((prev) => {
        prev.filter(done).forEach((p) => URL.revokeObjectURL(p.previewUrl));
        return prev.filter((p) => !done(p));
      });
    } catch (e) {
      toast.error(errorMessage(e, "Bulk upload failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminSection
      icon={<Upload className="h-4 w-4 shrink-0" />}
      title="Bulk Card Upload"
      meta={items.length > 0 ? `${items.length} staged` : undefined}
    >
      <ImageDropZone onFiles={(files) => void addFiles(files)} multiple className="p-6">
        <p className="text-sm font-semibold text-foreground">
          <span className="max-sm:hidden">Drop card images here</span>
          <span className="sm:hidden">Tap to choose card images</span>
        </p>
        <p className="mt-1 text-meta text-muted-foreground">
          Names are matched automatically. Add <code>-front</code> or <code>-back</code> to a
          filename to set the side. The <code>-maps</code> and <code>-backdrop</code> files give a
          card depth, and go up as a pair.
        </p>
      </ImageDropZone>

      {items.length > 0 && (
        <>
          <div className="mt-4 max-h-[60dvh] space-y-1.5 overflow-auto pr-1 sm:max-h-80">
            {items.map((item) => (
              <div
                key={item.id}
                className={cn(
                  "flex flex-wrap items-center gap-2 rounded-md border px-2 py-1.5",
                  item.oversize
                    ? "border-destructive/40 bg-destructive/5"
                    : isReady(item, items)
                      ? "border-white/5 bg-white/[0.02]"
                      : "border-warn/40 bg-warn/5",
                )}
              >
                <img
                  src={item.previewUrl}
                  alt=""
                  className="h-11 w-8 shrink-0 rounded border border-white/10 object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-meta text-muted-foreground">{item.file.name}</div>
                  {item.oversize ? (
                    <div className="flex items-center gap-1 text-label font-semibold text-destructive">
                      {/* The number, from the constant, rather than a hand-typed one that had
    drifted: it read "Over 12 MB" against an 8.8 MB cap, so a 10 MB file
    was correctly rejected and then labelled with a number it is under. */}
                      <AlertTriangle className="h-3 w-3 shrink-0" /> Over {sizeCap(item.layer).mb}{" "}
                      MB
                    </div>
                  ) : (
                    // text-base below sm: anything under 16px makes iOS Safari
                    // zoom the viewport on focus and never zoom back out.
                    <select
                      value={item.eventParticipantId ?? ""}
                      aria-label={`Player for ${item.file.name}`}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((p) =>
                            p.id === item.id
                              ? { ...p, eventParticipantId: e.target.value || null }
                              : p,
                          ),
                        )
                      }
                      className="min-h-11 w-full rounded border border-border-strong bg-transparent px-1 py-0.5 text-base font-semibold text-foreground pointer-fine:min-h-0 pointer-fine:text-xs"
                    >
                      <option value="">— unmatched —</option>
                      {targets.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Side toggle and remove wrap to their own line on phones. */}
                <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
                  {item.layer ? (
                    <LayerNote item={item} layer={item.layer} items={items} />
                  ) : (
                    <SideToggle
                      side={item.side}
                      onChange={(side) =>
                        setItems((prev) => prev.map((p) => (p.id === item.id ? { ...p, side } : p)))
                      }
                    />
                  )}

                  {item.autoMatched && isReady(item, items) && (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary/70" />
                  )}
                  <button
                    onClick={() => removeItem(item.id)}
                    className="shrink-0 rounded p-2.5 text-muted-foreground hover:text-destructive sm:p-1"
                    aria-label={`Remove ${item.file.name}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-meta text-muted-foreground">
              {ready.length} ready
              {unmatched > 0 && <span className="text-warn"> · {unmatched} need attention</span>}
            </div>
            <div className="flex flex-1 gap-2 sm:flex-none">
              <Button
                size="sm"
                variant="secondary"
                onClick={clearAll}
                disabled={busy}
                className="min-h-11 flex-1 sm:min-h-0 sm:flex-none"
              >
                Clear
              </Button>
              <Button
                size="sm"
                onClick={onUpload}
                disabled={busy || ready.length === 0}
                className="min-h-11 flex-1 sm:min-h-0 sm:flex-none"
              >
                {busy ? "Uploading…" : `Upload ${ready.length}`}
              </Button>
            </div>
          </div>
        </>
      )}
    </AdminSection>
  );
}

function SideToggle({ side, onChange }: { side: CardSide; onChange: (side: CardSide) => void }) {
  return (
    <div className="flex shrink-0 overflow-hidden rounded border border-border-strong">
      {(["front", "back"] as const).map((option) => (
        <button
          key={option}
          onClick={() => onChange(option)}
          className={cn(
            "min-h-11 px-3 py-1 text-label font-semibold transition-colors sm:min-h-0 sm:px-2",
            side === option
              ? "bg-primary/20 text-primary"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

/** Stands where a face has its front/back toggle. A layer has no side to choose. */
function LayerNote({
  item,
  layer,
  items,
}: {
  item: Candidate;
  layer: LayerKind;
  items: Candidate[];
}) {
  const problem = item.oversize ? null : layerProblem(item, layer, items);
  return (
    <span className="mr-auto text-label font-semibold text-muted-foreground sm:mr-0">
      {LAYER_LABEL[layer]}
      {problem && <span className="text-warn"> · {problem}</span>}
    </span>
  );
}
