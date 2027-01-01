// Secret card art is handed out as a link into this app, never as a storage URL.
// A storage URL works for anybody until it expires, so it went on showing a card
// after a trade had taken it away. This link is checked on every download: the
// request has to come from the person it was made for, and they have to be
// allowed to see that card right now.
import { createHash } from "node:crypto";
import { getRequestHeader, setCookie } from "@tanstack/react-start/server";
import { adminDb } from "./admin-db.server";
import type { CardLayers } from "./media";
import { cardIntroPath, cardLayerPaths, launchIntroPath, signPath } from "./media-sign.server";
import { actorColumn, memberFromToken, type Actor } from "./require-auth.server";
import { hmac, timingSafeEq, verifyGuestToken } from "./session.server";
import { TOKEN_HEADERS } from "./token-format";

const LINK_BASE = "/api/card-art/";
/** An <img> sends no headers of ours, so the device's pass rides in this. */
export const ART_COOKIE = "wwbh_art";
const COOKIE_MAX_AGE_S = 90 * 24 * 60 * 60;
/** How long a phone may show its own copy before it has to ask again. */
const BROWSER_CACHE_S = 5 * 60;

type ArtLink = {
  kind: Actor["kind"];
  viewer: string;
  cardId: string;
  path: string;
  width: number | undefined;
};

function linkSignature(payload: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  // Prefixed so this signature can never stand in for a pass of any kind.
  return hmac(`art.${payload}`, secret);
}

/**
 * The address of one secret card file for one person. It carries no expiry: what
 * ends it is losing the card, and a stable address is one a phone can cache.
 */
export function secretArtUrl(
  viewer: Actor,
  cardId: string,
  path: string | null,
  width?: number,
): string | null {
  if (!path) return null;
  const payload = Buffer.from(
    JSON.stringify([viewer.kind, viewer.id, cardId, path, width ?? 0]),
  ).toString("base64url");
  return `${LINK_BASE}${payload}~${linkSignature(payload)}`;
}

function readArtLink(value: string): ArtLink | null {
  const [payload, signature] = value.split("~");
  if (!payload || !signature || !timingSafeEq(signature, linkSignature(payload))) return null;
  const [kind, viewer, cardId, path, width] = JSON.parse(
    Buffer.from(payload, "base64url").toString(),
  ) as [Actor["kind"], string, string, string, number];
  return { kind, viewer, cardId, path, width: width || undefined };
}

/** A card's two depth layers, as links for this viewer. */
export function secretLayers(
  viewer: Actor,
  cardId: string,
  artPath: string | null,
  layers: CardLayers | undefined,
): CardLayers | undefined {
  if (!layers || !artPath) return undefined;
  const files = cardLayerPaths(artPath);
  const maps = secretArtUrl(viewer, cardId, files.maps);
  const backdrop = secretArtUrl(viewer, cardId, files.backdrop);
  return maps && backdrop ? { maps, backdrop } : undefined;
}

/** A card's introduction film, as a link. `signed` says which of the two files was found. */
export function secretIntro(
  viewer: Actor,
  cardId: string,
  artPath: string | null,
  signed: string | undefined,
): string | undefined {
  if (!signed || !artPath) return undefined;
  const path = signed.includes(".intro-launch.webp")
    ? launchIntroPath(artPath)
    : cardIntroPath(artPath);
  return secretArtUrl(viewer, cardId, path) ?? undefined;
}

/**
 * Leave this device's own pass where its image requests can carry it. Call it
 * from any handler that hands out art links. Sent to the art route and nowhere
 * else, and unreadable to scripts.
 */
export function keepArtPass(viewer: Actor): void {
  const header = viewer.kind === "member" ? TOKEN_HEADERS.member : TOKEN_HEADERS.guest;
  const token = getRequestHeader(header);
  if (!token) return;
  setCookie(ART_COOKIE, token, {
    path: LINK_BASE,
    httpOnly: true,
    secure: true,
    // The editor preview shows the app in a frame on another site.
    sameSite: "none",
    partitioned: true,
    maxAge: COOKIE_MAX_AGE_S,
  });
}

/**
 * Which of these secret cards the viewer may see right now: the ones they hold,
 * and for a member the ones in a trade offer still open with them. Throws when it
 * cannot tell, so that "could not ask" is never read as "yes".
 */
export async function viewableSecretIds(
  viewer: Actor,
  cardIds: readonly string[],
): Promise<Set<string>> {
  const ids = [...new Set(cardIds)];
  if (ids.length === 0) return new Set();
  const sb = await adminDb();
  const held = await sb
    .from("secret_card_pulls")
    .select("secret_card_id")
    .eq(actorColumn(viewer), viewer.id)
    .in("secret_card_id", ids);
  if (held.error) throw held.error;
  const may = new Set((held.data ?? []).map((row) => row.secret_card_id));
  if (viewer.kind !== "member" || ids.every((id) => may.has(id))) return may;

  // Both seats, asked one at a time: the test double does not model `.or()`.
  const seats = await Promise.all(
    (["proposer_id", "recipient_id"] as const).map((seat) =>
      sb.from("trade_offers").select("id").eq("status", "pending").eq(seat, viewer.id),
    ),
  );
  const failed = seats.find((seat) => seat.error);
  if (failed) throw failed.error;
  const offerIds = seats.flatMap((seat) => (seat.data ?? []).map((row) => row.id));
  if (offerIds.length === 0) return may;
  const items = await sb
    .from("trade_offer_items")
    .select("secret_pull_id")
    .in("offer_id", offerIds);
  if (items.error) throw items.error;
  const pullIds = (items.data ?? []).flatMap((row) => row.secret_pull_id ?? []);
  if (pullIds.length === 0) return may;
  const staked = await sb.from("secret_card_pulls").select("secret_card_id").in("id", pullIds);
  if (staked.error) throw staked.error;
  for (const row of staked.data ?? []) may.add(row.secret_card_id);
  return may;
}

function cookieValue(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key !== name) continue;
    try {
      return decodeURIComponent(rest.join("="));
    } catch {
      return null;
    }
  }
  return null;
}

/** Who the art cookie speaks for, or nobody. A replaced player pass is nobody. */
async function cookieViewer(request: Request): Promise<Actor | null> {
  const token = cookieValue(request, ART_COOKIE);
  if (!token) return null;
  try {
    const member = await memberFromToken(token);
    if (member) return { kind: "member", id: member.participantId };
  } catch {
    return null;
  }
  const guest = verifyGuestToken(token);
  return guest ? { kind: "guest", id: guest.guestId } : null;
}

const refused = (status: number) =>
  new Response(null, { status, headers: { "Cache-Control": "private, no-store" } });

export async function serveSecretArt(request: Request, value: string): Promise<Response> {
  const link = readArtLink(value);
  if (!link) return refused(404);
  const viewer = await cookieViewer(request);
  if (!viewer || viewer.kind !== link.kind || viewer.id !== link.viewer) return refused(403);
  const may = await viewableSecretIds(viewer, [link.cardId]);
  if (!may.has(link.cardId)) return refused(403);

  // The path carries the upload's time, so one path and width is always the same picture.
  const etag = `"${createHash("sha256")
    .update(`${link.path}@${link.width ?? 0}`)
    .digest("base64url")}"`;
  const headers = new Headers({
    "Cache-Control": `private, max-age=${BROWSER_CACHE_S}`,
    ETag: etag,
    Vary: "Cookie, Accept",
    "X-Content-Type-Options": "nosniff",
  });
  if (request.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers });
  }

  const source = await signPath(link.path, link.width);
  if (!source) return refused(404);
  // Accept goes along so storage can still answer with the smaller format.
  const accept = request.headers.get("accept");
  const file = await fetch(source, accept ? { headers: { accept } } : {});
  if (!file.ok) return refused(502);
  headers.set("Content-Type", file.headers.get("content-type") ?? "application/octet-stream");
  return new Response(file.body, { headers });
}
