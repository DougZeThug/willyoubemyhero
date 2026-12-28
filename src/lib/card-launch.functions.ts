import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminDb } from "./admin-db.server";
import { isOut, type CardLaunch, type SpecialPack } from "./card-launch";
import { launchDb, readLaunch } from "./card-launch.server";
import { leagueDay } from "./league-day";
import { requireLeagueAdmin } from "./league-admin.server";
import { MAX_IMAGE_DATA_URL_LENGTH } from "./media";
import { signPath } from "./media-sign.server";
import { removePaths, uploadSized } from "./media-store.server";
import { noStore } from "./no-store.server";

type SpecialPackRow = {
  day: string;
  card_count: number;
  promised_set: string | null;
  sets: string[];
  title: string | null;
};

/** What is planned, for the admin screens alone: the date and the back are both a surprise. */
export const getCardLaunch = createServerFn({ method: "GET" }).handler(
  async (): Promise<CardLaunch> => {
    await requireLeagueAdmin();
    noStore();
    const db = await launchDb();
    const [launch, packs] = await Promise.all([
      readLaunch(),
      db
        .from("special_packs")
        .select("day, card_count, promised_set, sets, title")
        .gte("day", leagueDay())
        .order("day", { ascending: true })
        .returns<SpecialPackRow[]>(),
    ]);
    const goesLiveAt = launch?.goes_live_at ?? null;
    return {
      // The table missing is the only way this read fails with the rest of the database up.
      ready: !packs.error,
      goesLiveAt: isOut(goesLiveAt) ? null : goesLiveAt,
      backUrl: await signPath(launch?.back_path_medium ?? launch?.back_path ?? null),
      packs: (packs.data ?? []).map((row): SpecialPack => ({
        day: row.day,
        cardCount: row.card_count,
        promisedSet: row.promised_set,
        sets: row.sets,
        title: row.title,
      })),
    };
  },
);

/** Plan the launch, or move it. Every waiting card moves along; a card that is out never does. */
export const setCardLaunch = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    // A wall clock with no zone. Postgres reads it as New York's, whatever the phone's is.
    z.object({ newYorkTime: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/) }).parse(d),
  )
  .handler(async ({ data }) => {
    await requireLeagueAdmin();
    const db = await launchDb();
    const { data: answer, error } = await db.rpc("set_card_launch", {
      _new_york_time: data.newYorkTime,
    });
    if (error) throw new Error(error.message);
    if (!(answer as { ok: boolean }).ok) {
      throw new Error("That time has already been. Nothing was changed.");
    }
    return { ok: true as const };
  });

/** The switch by hand: every waiting card is in packs from now on. There is no way back. */
export const launchCardsNow = createServerFn({ method: "POST" }).handler(async () => {
  await requireLeagueAdmin();
  const db = await launchDb();
  const { data: answer, error } = await db.rpc("launch_cards_now");
  if (error) throw new Error(error.message);
  return { ok: true as const, cards: (answer as { cards: number }).cards };
});

const NO_BACK = {
  back_event_id: null,
  back_path: null,
  back_path_thumb: null,
  back_path_medium: null,
};

/** Point the launch at another card back, or none, and delete the files of the one it had. */
async function replaceWaitingBack(back: Record<keyof typeof NO_BACK, string | null>) {
  const db = await launchDb();
  const before = await readLaunch();
  const update = db
    .from("card_launch")
    .update(back)
    // Not one whose time has come: the next phone to look puts that in place, and an upload
    // that slipped in between would never be shown by anything.
    .gt("goes_live_at", new Date().toISOString());
  // Only the back that was just read. One that went live in between is the back in use now, and
  // deleting its files would leave every card without one.
  const waiting = before?.back_path;
  const { data: rows, error } = await (
    waiting ? update.eq("back_path", waiting) : update.is("back_path", null)
  ).select("back_path");
  if (error) throw error;
  if (rows.length === 0) return false;
  await removePaths(await adminDb(), [
    before?.back_path,
    before?.back_path_thumb,
    before?.back_path_medium,
  ]);
  return true;
}

/** A universal card back that waits for the launch. The one in use stays until then. */
export const uploadLaunchCardBack = createServerFn({ method: "POST" })
  .validator((d: unknown) => {
    const image = z.string().min(32).max(MAX_IMAGE_DATA_URL_LENGTH);
    return z.object({ dataUrls: z.object({ thumb: image, medium: image, large: image }) }).parse(d);
  })
  .handler(async ({ data }) => {
    const eventId = await requireLeagueAdmin();
    const db = await adminDb();
    const paths = await uploadSized(
      db,
      `cards/${eventId}/universal-back-${Date.now()}`,
      data.dataUrls,
    );
    const stored = await replaceWaitingBack({
      back_event_id: eventId,
      back_path: paths.large,
      back_path_thumb: paths.thumb,
      back_path_medium: paths.medium,
    });
    if (!stored) {
      await removePaths(db, [paths.large, paths.thumb, paths.medium]);
      throw new Error("No launch is planned, so there is nothing for this to wait for.");
    }
    return { ok: true as const };
  });

export const deleteLaunchCardBack = createServerFn({ method: "POST" }).handler(async () => {
  await requireLeagueAdmin();
  await replaceWaitingBack(NO_BACK);
  return { ok: true as const };
});
