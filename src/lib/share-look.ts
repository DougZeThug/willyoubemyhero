// The look of the pictures people send to the group chat, for the three graphics that draw
// one. Plain style objects and not classes: html-to-image only reliably captures what is
// inline, and it cannot resolve a custom property that lives on the page.
import type { CSSProperties } from "react";

export const SHARE_INK = {
  paper: "oklch(0.957 0.0531 89)",
  gold: "oklch(0.871 0.146 86)",
  text: "oklch(0.983 0.00947 299)",
  muted: "oklch(0.798 0.0324 282)",
  line: "oklch(0.375 0.0586 277)",
  panel: "oklch(0.225 0.0464 278 / 78%)",
} as const;

/** The pack's own room: a violet pool of light on ink, with a few rays in it. */
export const SHARE_ROOM: CSSProperties = {
  background: [
    "radial-gradient(ellipse 78% 60% at 50% 42%, oklch(0.45 0.19 292 / 62%), transparent)",
    "repeating-conic-gradient(from 4deg at 50% 42%, oklch(0.9 0.06 312 / 7%) 0deg 5deg, transparent 5deg 14deg)",
    "oklch(0.158 0.0337 279)",
  ].join(", "),
  color: SHARE_INK.text,
  fontFamily: "'Barlow Condensed', system-ui, sans-serif",
};

/** A page title or a name: the leaning condensed face, on paper. */
export const SHARE_TITLE: CSSProperties = {
  color: SHARE_INK.paper,
  fontWeight: 900,
  fontStyle: "italic",
  textTransform: "uppercase",
  lineHeight: 1,
  textShadow: "2px 4px 0 oklch(0.19 0.06 300)",
};

/** The small typewritten label over a thing. */
export const SHARE_MARK: CSSProperties = {
  color: SHARE_INK.gold,
  fontFamily: "'DM Mono', ui-monospace, monospace",
  fontWeight: 500,
  letterSpacing: "0.14em",
  textTransform: "uppercase",
};
