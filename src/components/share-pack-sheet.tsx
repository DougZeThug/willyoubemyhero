import { useEffect, useRef, useState } from "react";
import { Download, RotateCw, Share2 } from "lucide-react";
import { MarketSheet } from "@/components/quote-panel";
import { SharePack, type SharePackCard } from "@/components/share-pack-graphic";
import { Switch } from "@/components/ui/switch";
import {
  canShareFile,
  renderCardPng,
  saveFile,
  shareFile,
  waitForPaint,
  type ShareOutcome,
} from "@/lib/share-card";
import { cn } from "@/lib/utils";

const FILE_NAME = "nobody-famous-pack.png";

/** What the last press came to. Changing your mind comes to nothing, so it is not in here. */
const SAID = {
  shared: "Shared.",
  saved: "Saved on this device.",
  unsupported: "This browser can't hand a picture to another app. Save it instead.",
  failed: "The share sheet didn't take it. Save it instead.",
} satisfies Record<Exclude<ShareOutcome, "cancelled"> | "saved", string>;

/**
 * The picture of a pack, looked at before it goes anywhere.
 *
 * The button used to draw the picture and send it in one press, so the first person to see
 * what was on it was whoever got it. A pack can hold a print somebody would rather keep to
 * themselves, or one that would spoil it for a friend who has not opened theirs. So the
 * actual file is on screen here, each print has a switch, and nothing leaves without a second
 * press that says what it does.
 */
export function SharePackSheet({
  open,
  onClose,
  cards,
  eventYear,
  progress,
}: {
  open: boolean;
  onClose: () => void;
  /** Only prints that have been turned over. */
  cards: readonly SharePackCard[];
  eventYear: number | null;
  progress: { collected: number; total: number } | null;
}) {
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const [said, setSaid] = useState<keyof typeof SAID | null>(null);
  const kept = cards.filter((card) => !leftOut.has(card.id));
  const { graphic, picture, drawing, failed, retry } = usePicture(
    open && kept.length > 0,
    // All that is on it, not only which prints: after a reload the sheet can be open before
    // the artwork and the roster count are here, and the picture stayed as it was without them.
    JSON.stringify([kept, eventYear, progress]),
  );
  const labels = labelsOf(cards);
  const canShare = open && canShareFile(new File([], FILE_NAME, { type: "image/png" }));

  // A second tap while the phone is still putting its sheet up is refused by the browser,
  // and that came out as "the share sheet didn't take it" over a sheet that had.
  const offering = useRef(false);
  async function share() {
    if (!picture || offering.current) return;
    offering.current = true;
    const outcome = await shareFile(picture.file);
    offering.current = false;
    setSaid(outcome === "cancelled" ? null : outcome);
  }

  const save = (
    <button
      type="button"
      disabled={!picture}
      onClick={() => {
        if (!picture) return;
        saveFile(picture.file);
        setSaid("saved");
      }}
      className={cn("nf-btn w-full disabled:opacity-55", canShare && "nf-btn-ghost")}
    >
      <Download aria-hidden className="h-4 w-4" />
      Save image
    </button>
  );

  return (
    <>
      <MarketSheet
        open={open}
        onClose={() => {
          setSaid(null);
          onClose();
        }}
        title="Share this pack"
        description="This is the picture that goes out, and nothing else does."
      >
        <div className="nf-share-preview" aria-busy={drawing}>
          {picture && (
            <img
              src={picture.url}
              alt={`Your pack: ${kept.map((card) => labels.get(card.id)).join("; ")}`}
            />
          )}
          {(drawing || failed || kept.length === 0) && (
            <p role="status" className="nf-share-wait">
              {kept.length === 0
                ? "Keep at least one print in."
                : failed
                  ? "Couldn't draw the picture."
                  : "Drawing your picture…"}
              {failed && (
                <button type="button" onClick={retry} className="nf-btn nf-btn-alt nf-btn-sm">
                  <RotateCw aria-hidden className="h-4 w-4" />
                  Try again
                </button>
              )}
            </p>
          )}
        </div>

        <ul className="mt-3">
          {cards.map((card) => (
            <li key={card.id}>
              <label className="flex min-h-11 items-center justify-between gap-4">
                <span className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">
                  {labels.get(card.id)}
                </span>
                <Switch
                  aria-label={`Show ${labels.get(card.id)}`}
                  checked={!leftOut.has(card.id)}
                  onCheckedChange={(on) => {
                    setSaid(null);
                    setLeftOut((prev) => {
                      const next = new Set(prev);
                      if (on) next.delete(card.id);
                      else next.add(card.id);
                      return next;
                    });
                  }}
                />
              </label>
            </li>
          ))}
        </ul>

        <div className="mt-3 grid gap-1">
          {canShare && (
            <button
              type="button"
              disabled={!picture}
              onClick={() => void share()}
              className="nf-btn w-full disabled:opacity-55"
            >
              <Share2 aria-hidden className="h-4 w-4" />
              Share
            </button>
          )}
          {save}
        </div>
        <p
          role="status"
          className="mt-2 min-h-5 text-center text-meta font-medium text-muted-foreground"
        >
          {said ? SAID[said] : ""}
        </p>
      </MarketSheet>

      {/* What the picture is drawn from. Laid out off the side of the page, because
          html-to-image cannot rasterise a node the browser has not laid out, and only while
          somebody is looking at the sheet: the page above already says all of this once. */}
      {open && (
        <div aria-hidden inert className="pointer-events-none fixed -left-[9999px] top-0">
          <SharePack ref={graphic} data={{ eventYear, cards: kept, progress }} />
        </div>
      )}
    </>
  );
}

/**
 * What each print is called beside its switch. Its name; its set as well where another print in
 * the pack has that name, since somebody can be in one as a player and in two sets; and its
 * place in the picture where even that is the same twice.
 */
function labelsOf(cards: readonly SharePackCard[]): ReadonlyMap<string, string> {
  const inSet = cards.map((card) => {
    const twice = cards.some((other) => other !== card && other.name === card.name);
    return twice && card.set ? `${card.name}, ${card.set}` : card.name;
  });
  return new Map(
    cards.map((card, i) => {
      const label = inSet[i] ?? card.name;
      const same = inSet.filter((other) => other === label).length;
      const nth = inSet.slice(0, i + 1).filter((other) => other === label).length;
      return [card.id, same > 1 ? `${label} (${nth} of ${same})` : label];
    }),
  );
}

/**
 * The file behind the preview, redrawn whenever what is on it changes.
 *
 * Drawn ahead of the press and not on it. Safari only opens the share sheet for a tap it can
 * still remember, and drawing takes longer than its memory on a slow phone.
 */
function usePicture(wanted: boolean, of: string) {
  const graphic = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<{ of: string; file: File; url: string } | null>(null);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const node = graphic.current;
    if (!wanted || !node) return;
    let stale = false;
    const draw = async () => {
      try {
        await waitForPaint(node);
        const file = await renderCardPng(node, FILE_NAME);
        if (!stale) setDrawn({ of, file, url: URL.createObjectURL(file) });
      } catch {
        if (!stale) setFailedFor(of);
      }
    };
    void draw();
    return () => {
      stale = true;
    };
  }, [wanted, of, attempt]);

  useEffect(() => {
    if (!drawn) return;
    return () => URL.revokeObjectURL(drawn.url);
  }, [drawn]);

  const picture = wanted && drawn?.of === of ? drawn : null;
  const failed = wanted && !picture && failedFor === of;
  return {
    graphic,
    picture,
    failed,
    drawing: wanted && !picture && !failed,
    retry: () => {
      setFailedFor(null);
      setAttempt((n) => n + 1);
    },
  };
}
