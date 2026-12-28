import { cardLaunchKey, cardUrlsKey } from "@/lib/query-keys";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { plural } from "@/components/plural";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Upload, X, CheckCircle2, AlertTriangle } from "lucide-react";
import {
  uploadCardIntro,
  uploadCardLayers,
  uploadParticipantCardsBulk,
} from "@/lib/media.functions";
import {
  MAX_INTRO_BYTES,
  MAX_INTRO_MB,
  MAX_LAYER_BYTES,
  MAX_LAYER_MB,
  type CardLayers,
  type CardSide,
  type CardUrls,
} from "@/lib/media";
import { INTRO_PROBLEM, readIntroUpload, type IntroState } from "@/lib/intro-upload";
import { unpack, type PickedFile } from "@/lib/new-cards";
import { useCardLaunch } from "@/hooks/use-card-launch";
import { useEventCardUrls } from "@/hooks/use-photo-urls";
import type { LayerKind } from "@/lib/art-export";
import {
  encodeUploadImageVariants,
  snapshotFile,
  untouchedDataUrl,
  type EncodedImageSizes,
} from "@/lib/image-encode";
import { AdminSection } from "@/components/admin-section";
import { CardCoverage } from "@/components/card-coverage";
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
  /** What became of an introduction film, or null for a file that never was one. */
  intro: IntroState | null;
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

/** `named` is the file's name without the word that says it is an introduction, if it is. */
function bestMatch(named: string, intro: IntroState | null, targets: BulkTarget[]) {
  const { layer, rest: name } = intro
    ? { layer: null, rest: normalize(named) }
    : detectLayer(named);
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

/** One of the two pictures of a card, and not something that goes with them. */
const isFace = (item: Candidate) => !item.layer && !item.intro;

/** Only a face is re-encoded first. The rest goes up as it is, so it gets less room. */
function sizeCap({ layer, intro }: Pick<Candidate, "layer" | "intro">) {
  if (intro) return { bytes: MAX_INTRO_BYTES, mb: MAX_INTRO_MB };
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
  return faceProblem(theirs, items);
}

/**
 * What a card's extras wait for. Made for the new art, they must not land on the old art
 * it is replacing, and an unmatched face could be anybody's.
 */
function faceProblem(theirs: Candidate[], items: Candidate[]): string | null {
  if (theirs.some((i) => isFace(i) && i.oversize)) return "Fix this player's card file first";
  if (items.some((i) => isFace(i) && !i.eventParticipantId)) return "Match the card files first";
  return null;
}

/** Why an introduction cannot go up yet, or null when it can. */
function introProblem(item: Candidate, items: Candidate[]): string | null {
  if (item.intro && item.intro !== "ready") return INTRO_PROBLEM[item.intro];
  if (!item.eventParticipantId) return null;
  const theirs = items.filter((i) => i.eventParticipantId === item.eventParticipantId);
  if (theirs.filter((i) => i.intro).length > 1) return "Two introductions. Remove one";
  return faceProblem(theirs, items);
}

/** What is in the way of a file that is not a face, whichever kind it is. */
function extraProblem(item: Candidate, items: Candidate[]): string | null {
  if (item.intro) return introProblem(item, items);
  return item.layer ? layerProblem(item, item.layer, items) : null;
}

/** What goes with the card this new front replaces, unless its successor is staged too. */
function lostWithCard(
  item: Candidate,
  items: Candidate[],
  cards: Record<string, CardUrls> | undefined,
  waitingFilms: string[],
): string | null {
  if (!isFace(item) || item.side !== "front" || !item.eventParticipantId) return null;
  const current = cards?.[item.eventParticipantId]?.front;
  const theirs = items.filter((i) => i.eventParticipantId === item.eventParticipantId);
  const lost = [
    current?.layers && !theirs.some((i) => i.layer) && "depth",
    (current?.intro || waitingFilms.includes(item.eventParticipantId)) &&
      !theirs.some((i) => i.intro) &&
      "introduction",
  ].filter(Boolean);
  return lost.length ? `Replacing this card also removes its ${lost.join(" and ")}.` : null;
}

type Matched = Candidate & { eventParticipantId: string };

function isReady(item: Candidate, items: Candidate[]): item is Matched {
  if (!item.eventParticipantId || item.oversize) return false;
  return extraProblem(item, items) === null;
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

/** One request each: together they would be over what the server takes in one. */
async function sendIntros(
  intros: Matched[],
  upload: (intro: { eventParticipantId: string; file: string }) => Promise<unknown>,
): Promise<Outcome> {
  const sent = new Set<string>();
  const failures: string[] = [];
  for (const { id, eventParticipantId, file } of intros) {
    try {
      await upload({ eventParticipantId, file: await untouchedDataUrl(file) });
      sent.add(id);
    } catch (e) {
      failures.push(errorMessage(e, "Introduction upload failed"));
    }
  }
  return { sent, failures };
}

function uploadedMessage(cards: number, depths: number, intros: number): string {
  const parts = [
    cards > 0 ? plural(cards, "card") : null,
    depths > 0 ? `depth for ${plural(depths, "card")}` : null,
    intros > 0 ? plural(intros, "introduction") : null,
  ].filter((part) => part !== null);
  const last = parts.pop();
  return `Uploaded ${parts.length ? `${parts.join(", ")} and ${last}` : last}`;
}

export function CardBulkUpload({ eventId, targets }: { eventId: string; targets: BulkTarget[] }) {
  const qc = useQueryClient();
  const bulkFn = useServerFn(uploadParticipantCardsBulk);
  const layersFn = useServerFn(uploadCardLayers);
  const introFn = useServerFn(uploadCardIntro);
  const cards = useEventCardUrls(eventId).data;
  const waitingFilms = useCardLaunch().data?.films.players ?? [];
  const [items, setItems] = useState<Candidate[]>([]);
  const [busy, setBusy] = useState(false);

  const addFiles = useCallback(
    async (files: FileList | File[]) => {
      let unpacked: PickedFile[];
      try {
        unpacked = await unpack(Array.from(files));
      } catch (e) {
        toast.error(errorMessage(e, "Couldn't read that zip"));
        return;
      }
      const rest = leaveOutExports(unpacked.map(({ file }) => file));
      // Already said why, and "no files found" on top of it would be wrong.
      if (rest.length === 0) return;
      // Out of a zip every file is as old as this moment, so two of one name and size in two folders
      // would be one row's worth of id.
      const placeOf = new Map(unpacked.map(({ file, place }) => [file, place]));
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
        // Off the bytes, before the name is asked anything: a film has a picture in it, and
        // taken for a card face it would replace the player's real art.
        const { intro, rest: named } = await readIntroUpload(staged);
        const { side, layer, id } = bestMatch(named, intro, targets);
        next.push({
          id: `${placeOf.get(file) ?? ""}/${file.name}-${file.size}-${file.lastModified}`,
          file: staged,
          previewUrl: URL.createObjectURL(staged),
          eventParticipantId: id,
          side,
          layer,
          intro,
          autoMatched: !!id,
          oversize: file.size > sizeCap({ layer, intro }).bytes,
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
      // Faces first: a new front has a new path, and layers and introductions are filed
      // under whichever front the row points at when they arrive.
      const faces = await sendFaces(ready.filter(isFace), (items) =>
        bulkFn({ data: { eventId, items } }),
      );
      const extras = ready.filter(
        (i) => !isFace(i) && !faces.failedPlayers.has(i.eventParticipantId),
      );
      const layers = await sendLayers(
        extras.filter((i) => i.layer),
        (pair) => layersFn({ data: { eventId, ...pair } }),
      );
      const intros = await sendIntros(
        extras.filter((i) => i.intro),
        (intro) => introFn({ data: { eventId, ...intro } }),
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: cardUrlsKey(eventId) }),
        qc.invalidateQueries({ queryKey: cardLaunchKey() }),
      ]);

      const failures = [...faces.failures, ...layers.failures, ...intros.failures];
      const counts = [faces.sent.size, layers.sent.size / 2, intros.sent.size] as const;
      if (failures.length === 0) {
        toast.success(uploadedMessage(...counts));
      } else {
        const tried = counts.reduce((sum, n) => sum + n, failures.length);
        toast.error(`${failures.length} of ${tried} failed: ${failures[0]}`);
      }
      // Only what is on the server leaves, so a failure, a skipped layer and a row
      // that was never ready are all still there to deal with. One predicate for
      // both halves, so the rows dropped and the previews released cannot drift apart.
      const done = (p: Candidate) => [faces, layers, intros].some(({ sent }) => sent.has(p.id));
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
      <ImageDropZone onFiles={(files) => void addFiles(files)} multiple zips className="p-6">
        <p className="text-sm font-semibold text-foreground">
          <span className="max-sm:hidden">Drop card images here</span>
          <span className="sm:hidden">Tap to choose card images</span>
        </p>
        <p className="mt-1 text-meta text-muted-foreground">
          Names are matched automatically. Add <code>-front</code> or <code>-back</code> to a
          filename to set the side. The <code>-maps</code> and <code>-backdrop</code> files give a
          card depth, and go up as a pair. An <code>-introduction</code> file is the film of a
          player. A zip of them works too.
        </p>
      </ImageDropZone>
      <CardCoverage cards={cards} targets={targets} waitingFilms={waitingFilms} />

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
                      <AlertTriangle className="h-3 w-3 shrink-0" /> Over {sizeCap(item).mb} MB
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
                  {isFace(item) ? (
                    <SideToggle
                      side={item.side}
                      onChange={(side) =>
                        setItems((prev) => prev.map((p) => (p.id === item.id ? { ...p, side } : p)))
                      }
                    />
                  ) : (
                    <ExtraNote item={item} items={items} />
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
                <LostNote text={lostWithCard(item, items, cards, waitingFilms)} />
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

/** Stands where a face has its front/back toggle. These have no side to choose. */
function ExtraNote({ item, items }: { item: Candidate; items: Candidate[] }) {
  const problem = item.oversize ? null : extraProblem(item, items);
  return (
    <span className="mr-auto min-w-0 text-label font-semibold text-muted-foreground sm:mr-0">
      {item.layer ? LAYER_LABEL[item.layer] : "Introduction"}
      {problem && <span className="text-warn"> · {problem}</span>}
    </span>
  );
}

function LostNote({ text }: { text: string | null }) {
  if (!text) return null;
  return <p className="w-full text-label font-semibold text-warn">{text}</p>;
}
