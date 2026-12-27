import { forwardRef } from "react";
import { formatTime, initialsOf } from "@/lib/format";
import { urlFromSet } from "@/lib/media";
import type { ImageUrlSet } from "@/lib/media";
import { SHARE_INK, SHARE_MARK, SHARE_ROOM, SHARE_TITLE } from "@/lib/share-look";

/**
 * 1080x1350 shareable graphic for a single player's trading card.
 *
 * Styles are inline on purpose: html-to-image rasterises this node offscreen and
 * inline styles are the only reliable way to get every rule into the snapshot.
 * Same constraint as src/components/result-card.tsx — do not convert to Tailwind.
 */

export type ShareCardData = {
  eventName: string;
  eventYear?: number | null;
  name: string;
  fantasyTeam?: string | null;
  quote?: string | null;
  rarityLabel: string;
  rarityColor: string;
  /** The metal of the finish, for the inner frame. Null on a standard finish. */
  frameColor?: string | null;
  cardUrl?: ImageUrlSet | string | null;
  photoUrl?: ImageUrlSet | string | null;
  runningOrder: number;
  draftPick?: number | null;
  timeMs?: number | null;
  rank?: number | null;
};

export const ShareCard = forwardRef<HTMLDivElement, { data: ShareCardData }>(function ShareCard(
  { data },
  ref,
) {
  const art = urlFromSet(data.cardUrl) ?? urlFromSet(data.photoUrl) ?? null;
  return (
    <div
      ref={ref}
      style={{
        width: 1080,
        height: 1350,
        ...SHARE_ROOM,
        padding: 64,
        display: "flex",
        flexDirection: "column",
        gap: 32,
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <div
            style={{
              fontSize: 20,
              ...SHARE_MARK,
            }}
          >
            Nobody Famous
          </div>
          <div style={{ fontSize: 48, ...SHARE_TITLE }}>Draft Combine {data.eventYear ?? ""}</div>
        </div>
        <div
          style={{
            border: `2px solid ${data.rarityColor}`,
            color: data.rarityColor,
            borderRadius: 999,
            padding: "10px 24px",
            fontSize: 22,
            fontWeight: 900,
            textTransform: "uppercase",
            letterSpacing: "0.25em",
            whiteSpace: "nowrap",
          }}
        >
          {data.rarityLabel}
        </div>
      </div>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          // Standard 2.5 x 3.5 card, so the exported image shows the same
          // proportions the app does.
          aspectRatio: "5 / 7",
          alignSelf: "center",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 28,
          border: `3px solid ${data.rarityColor}`,
          // The finish's metal, printed inside the tier's frame exactly as the
          // card wears it — an inset shadow rather than a second element,
          // because html-to-image is happier with one box than with two.
          boxShadow: data.frameColor
            ? `inset 0 0 0 12px ${data.frameColor}, 0 0 60px -20px ${data.frameColor}`
            : undefined,
          background: SHARE_INK.panel,
          overflow: "hidden",
          position: "relative",
        }}
      >
        {art ? (
          <img
            src={art}
            alt=""
            crossOrigin="anonymous"
            style={{ width: "100%", height: "100%", objectFit: "contain" }}
          />
        ) : (
          <div style={{ fontSize: 220, fontWeight: 900, color: "rgba(255,255,255,0.15)" }}>
            {initialsOf(data.name)}
          </div>
        )}
      </div>

      <div>
        <div style={{ fontSize: 76, ...SHARE_TITLE }}>{data.name}</div>
        {data.fantasyTeam && (
          <div
            style={{
              fontSize: 28,
              color: SHARE_INK.muted,
              textTransform: "uppercase",
              marginTop: 6,
              letterSpacing: "0.1em",
            }}
          >
            {data.fantasyTeam}
          </div>
        )}
        {data.quote && (
          <div
            style={{
              fontSize: 26,
              color: SHARE_INK.muted,
              fontStyle: "italic",
              marginTop: 12,
              lineHeight: 1.3,
            }}
          >
            “{data.quote}”
          </div>
        )}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12 }}>
        <ShareStat label="Order" value={`#${data.runningOrder}`} />
        <ShareStat label="Pick" value={data.draftPick != null ? `#${data.draftPick}` : "—"} />
        <ShareStat label="Time" value={data.timeMs != null ? formatTime(data.timeMs) : "—"} />
        <ShareStat label="Rank" value={data.rank != null ? `#${data.rank}` : "—"} />
      </div>

      <div
        style={{
          fontSize: 18,
          letterSpacing: "0.3em",
          color: SHARE_INK.muted,
          textTransform: "uppercase",
          textAlign: "center",
          fontWeight: 700,
        }}
      >
        {data.eventName}
      </div>
    </div>
  );
});

function ShareStat({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        borderRadius: 14,
        background: SHARE_INK.panel,
        border: `1px solid ${SHARE_INK.line}`,
        padding: "14px 10px",
        textAlign: "center",
      }}
    >
      <div
        style={{
          fontSize: 16,
          ...SHARE_MARK,
        }}
      >
        {label}
      </div>
      <div style={{ fontSize: 42, fontWeight: 900, color: SHARE_INK.gold, lineHeight: 1.1 }}>
        {value}
      </div>
    </div>
  );
}
