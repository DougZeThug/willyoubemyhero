import { forwardRef, type CSSProperties } from "react";
import { formatTime } from "@/lib/format";
import { urlFromSet } from "@/lib/media";
import {
  FOOTER_H,
  GRID_GAP,
  HEADER_H,
  HERO_H,
  RESULT_GAP,
  RESULT_H,
  RESULT_PAD,
  RESULT_W,
  shareResultLayout,
} from "@/lib/share-result-layout";
import type { ResultCardData } from "@/lib/result-card-data";
import { SHARE_INK, SHARE_MARK, SHARE_ROOM, SHARE_TITLE } from "@/lib/share-look";

export const ResultCard = forwardRef<HTMLDivElement, { data: ResultCardData }>(function ResultCard(
  { data },
  ref,
) {
  const photoUrl = urlFromSet(data.photoUrl);
  const hasPenalty = (data.penaltyMs ?? 0) > 0;
  // The canvas is fixed and clips, so how the splits sit is a height budget, not
  // a style choice. Every text block below carries an explicit lineHeight because
  // that budget is exact only if "normal" is not what sets a height.
  const layout = shareResultLayout(data.splits.length, hasPenalty);
  const cell: CSSProperties = {
    boxSizing: "border-box",
    height: layout.rowH,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    padding: "0 20px",
    borderRadius: 12,
    background: SHARE_INK.panel,
    border: `1px solid ${SHARE_INK.line}`,
  };
  return (
    <div
      ref={ref}
      style={{
        width: RESULT_W,
        height: RESULT_H,
        ...SHARE_ROOM,
        padding: RESULT_PAD,
        display: "flex",
        flexDirection: "column",
        gap: RESULT_GAP,
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          height: HEADER_H,
        }}
      >
        <div>
          <div
            style={{
              fontSize: 22,
              lineHeight: 1.2,
              ...SHARE_MARK,
            }}
          >
            Nobody Famous
          </div>
          <div style={{ fontSize: 56, ...SHARE_TITLE }}>Draft Combine {data.eventYear ?? ""}</div>
        </div>
        {data.rank != null && (
          <div
            style={{
              boxSizing: "border-box",
              width: HEADER_H,
              height: HEADER_H,
              flexShrink: 0,
              borderRadius: 999,
              border: `3px solid ${SHARE_INK.gold}`,
              display: "grid",
              placeItems: "center",
              fontSize: 60,
              fontWeight: 900,
              color: SHARE_INK.gold,
            }}
          >
            #{data.rank}
          </div>
        )}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 32, height: HERO_H }}>
        <div
          style={{
            boxSizing: "border-box",
            flexShrink: 0,
            width: HERO_H,
            height: HERO_H,
            borderRadius: 24,
            overflow: "hidden",
            background: "linear-gradient(135deg, oklch(0.42 0.18 295), oklch(0.24 0.1 293))",
            display: "grid",
            placeItems: "center",
            fontSize: 90,
            fontWeight: 900,
            border: `4px solid ${SHARE_INK.gold}`,
          }}
        >
          {photoUrl ? (
            <img
              src={photoUrl}
              alt=""
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          ) : (
            data.participantName
              .split(" ")
              .map((s) => s[0])
              .join("")
              .slice(0, 2)
              .toUpperCase()
          )}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: 84,
              ...SHARE_TITLE,
              // Two lines and no more, so a long name cannot outgrow the 220px hero.
              // maxHeight rather than line-clamp, which the image exporter does not
              // reliably rasterise.
              maxHeight: 2 * 84,
              overflow: "hidden",
            }}
          >
            {data.participantName}
          </div>
          {data.fantasyTeam && (
            <div
              style={{
                fontSize: 32,
                lineHeight: 1.2,
                color: SHARE_INK.muted,
                textTransform: "uppercase",
                marginTop: 8,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {data.fantasyTeam}
            </div>
          )}
        </div>
      </div>

      <div
        style={{
          borderRadius: 24,
          border: `1px solid ${SHARE_INK.line}`,
          background: SHARE_INK.panel,
          padding: 40,
          textAlign: "center",
        }}
      >
        <div
          style={{
            fontSize: 22,
            lineHeight: 1.2,
            ...SHARE_MARK,
          }}
        >
          Official Time
        </div>
        <div
          style={{
            fontFamily: "'Barlow Condensed', sans-serif",
            fontSize: 200,
            fontWeight: 900,
            color: SHARE_INK.gold,
            letterSpacing: "-0.02em",
            lineHeight: 1,
          }}
        >
          {formatTime(data.totalMs)}
        </div>
        {hasPenalty ? (
          <div style={{ fontSize: 24, lineHeight: 1.2, color: SHARE_INK.gold, marginTop: 8 }}>
            + {formatTime(data.penaltyMs)} penalty
          </div>
        ) : null}
      </div>

      {data.splits.length > 0 && (
        <div>
          <div
            style={{
              fontSize: 22,
              lineHeight: 1.2,
              ...SHARE_MARK,
              marginBottom: 16,
            }}
          >
            Station Splits
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
              gridAutoRows: layout.rowH,
              gap: GRID_GAP,
            }}
          >
            {data.splits.slice(0, layout.shown).map((s) => (
              <div key={s.id} style={cell}>
                <span
                  style={{
                    fontSize: layout.labelPx,
                    lineHeight: 1.2,
                    textTransform: "uppercase",
                    fontWeight: 700,
                    // Long station names give way to an ellipsis rather than
                    // pushing the time out of its cell.
                    minWidth: 0,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {s.label}
                </span>
                <span
                  style={{
                    fontSize: layout.timePx,
                    lineHeight: 1.2,
                    color: SHARE_INK.gold,
                    fontWeight: 800,
                    flexShrink: 0,
                  }}
                >
                  {formatTime(s.ms)}
                </span>
              </div>
            ))}
            {layout.hidden > 0 && (
              <div style={{ ...cell, justifyContent: "center", color: SHARE_INK.muted }}>
                <span
                  style={{
                    fontSize: layout.labelPx,
                    lineHeight: 1.2,
                    textTransform: "uppercase",
                    fontWeight: 700,
                  }}
                >
                  …and {layout.hidden} more
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      <div
        style={{
          marginTop: "auto",
          height: FOOTER_H,
          fontSize: 20,
          lineHeight: 1.2,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          letterSpacing: "0.3em",
          color: SHARE_INK.muted,
          textTransform: "uppercase",
          textAlign: "center",
          fontWeight: 700,
        }}
      >
        willyoubemyhero.com · {data.eventName}
      </div>
    </div>
  );
});
