import { forwardRef } from "react";
import { formatFullDay, initialsOf } from "@/lib/format";
import { urlFromSet } from "@/lib/media";
import { sharePackWidth, SHARE_H, SHARE_PER_LINE, SHARE_W } from "@/lib/share-pack-layout";
import type { ImageUrlSet } from "@/lib/media";
import type { PackIssue } from "@/lib/pack";
import { SHARE_INK, SHARE_MARK, SHARE_ROOM, SHARE_TITLE } from "@/lib/share-look";

/**
 * 1080x1350 shareable graphic for a whole pack.
 *
 * Styles are inline on purpose: html-to-image rasterises this node offscreen and
 * inline styles are the only rules reliably captured. Same constraint as
 * share-card-graphic.tsx and result-card.tsx — do not convert to Tailwind. It
 * fails silently, producing an unstyled PNG rather than an error.
 *
 * A pack, not a card. The per-card export already exists and is the right thing
 * for showing off one pull; this is the thing you put in the group chat to say
 * what you opened, so every card is in it, one as big as the other and in the order it is
 * given them. It used to sort the players to the top, and the switches and the words that
 * describe the picture named them in another order than the picture had.
 */

export type SharePackCard = {
  /** The dealt slot's own id, which is what keys the row: names and positions are not identity. */
  id: string;
  name: string;
  rarityLabel: string;
  rarityColor: string;
  artUrl?: ImageUrlSet | string | null;
  /** Not a player. The roster count under the picture is about players only. */
  secret?: boolean;
  /** The set it is out of, as this person already sees it. Null where it has none. */
  set?: string | null;
};

type SharePackData = {
  /** Which pack this was: a picture is looked at long after the day it was sent. */
  issue: PackIssue;
  cards: SharePackCard[];
  /** How much of the roster this person has, after the pack. Null while it is unknown. */
  progress: { collected: number; total: number } | null;
};

/** One card of the pack. */
function Slot({ card, width }: { card: SharePackCard; width: number }) {
  const art = urlFromSet(card.artUrl);
  const nameSize = 30;
  return (
    <div style={{ width, display: "flex", flexDirection: "column", gap: 12 }}>
      <div
        style={{
          width,
          // Standard 2.5 x 3.5, so the exported image shows the same proportions
          // the app does.
          height: width * 1.4,
          borderRadius: 18,
          border: `3px solid ${card.rarityColor}`,
          background: SHARE_INK.panel,
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {art ? (
          <img
            src={art}
            alt=""
            crossOrigin="anonymous"
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        ) : (
          <div style={{ fontSize: width * 0.4, fontWeight: 900, color: "rgba(255,255,255,0.15)" }}>
            {initialsOf(card.name)}
          </div>
        )}
      </div>
      <div style={{ textAlign: "center" }}>
        <div
          style={{
            fontSize: nameSize,
            fontWeight: 900,
            textTransform: "uppercase",
            lineHeight: 1.05,
            // Two lines and no more: the caption budget in share-pack-layout is
            // for two, and a third would push the counter off the clipped canvas.
            // maxHeight rather than line-clamp, which the image exporter does not
            // reliably rasterise.
            maxHeight: 2 * nameSize * 1.05,
            overflow: "hidden",
            overflowWrap: "anywhere",
          }}
        >
          {card.name}
        </div>
        <div
          style={{
            fontSize: 18,
            fontWeight: 800,
            textTransform: "uppercase",
            letterSpacing: "0.2em",
            color: card.rarityColor,
            lineHeight: 1,
            marginTop: 4,
          }}
        >
          {card.rarityLabel}
        </div>
      </div>
    </div>
  );
}

/**
 * The canvas has room for one line of title, and the name of a day can be any length. The
 * letters are about half as wide as they are high.
 */
const titleSize = (title: string) =>
  Math.min(62, Math.floor((SHARE_W - 2 * 64) / (title.length * 0.55)));

export const SharePack = forwardRef<HTMLDivElement, { data: SharePackData }>(function SharePack(
  { data },
  ref,
) {
  const { cards } = data;
  const width = sharePackWidth(cards.length);
  const title = data.issue.title ?? "Daily Pack";

  return (
    <div
      ref={ref}
      style={{
        width: SHARE_W,
        height: SHARE_H,
        ...SHARE_ROOM,
        padding: 64,
        display: "flex",
        flexDirection: "column",
        gap: 28,
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div style={{ textAlign: "center" }}>
        <div
          style={{
            fontSize: 20,
            ...SHARE_MARK,
          }}
        >
          Nobody Famous · {formatFullDay(data.issue.day)}
        </div>
        <div style={{ fontSize: titleSize(title), whiteSpace: "nowrap", ...SHARE_TITLE }}>
          {title}
        </div>
      </div>

      {/* The cards stand in the middle of what is left. One row of three used to hang under
          the title with half a picture of nothing below it. */}
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "center",
            gap: 28,
            // A fourth card starts a second line.
            maxWidth: SHARE_PER_LINE * width + (SHARE_PER_LINE - 1) * 28,
          }}
        >
          {cards.map((card) => (
            <Slot key={card.id} card={card} width={width} />
          ))}
        </div>
      </div>

      {/* The receipt's own rule: under a picture of secrets this count is about cards that
          are not in it. */}
      {cards.some((card) => !card.secret) && data.progress && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: `2px dashed ${SHARE_INK.line}`,
            paddingTop: 22,
          }}
        >
          <div
            style={{
              fontSize: 24,
              fontWeight: 800,
              textTransform: "uppercase",
              letterSpacing: "0.25em",
              color: SHARE_INK.muted,
            }}
          >
            Roster progress
          </div>
          <div style={{ fontSize: 44, fontWeight: 900, color: SHARE_INK.gold, lineHeight: 1 }}>
            {data.progress.collected} / {data.progress.total}
          </div>
        </div>
      )}
    </div>
  );
});
