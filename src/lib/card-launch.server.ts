import type { SupabaseClient } from "@supabase/supabase-js";
import { adminDb } from "./admin-db.server";
import { isOut } from "./card-launch";
import { removePaths } from "./media-store.server";

/** The generated types have not met the launch tables, which are added by hand in production. */
export async function launchDb(): Promise<SupabaseClient> {
  return await adminDb();
}

export type CardLaunchRow = {
  goes_live_at: string | null;
  back_event_id: string | null;
  back_path: string | null;
  back_path_thumb: string | null;
  back_path_medium: string | null;
};

/** The planned launch. Null when none ever was, or when its table is not there yet. */
export async function readLaunch(): Promise<CardLaunchRow | null> {
  const db = await launchDb();
  const { data } = await db.from("card_launch").select("*").maybeSingle<CardLaunchRow>();
  return data;
}

const waitingBack = (launch: CardLaunchRow) => ({
  card_back_path: launch.back_path,
  card_back_path_thumb: launch.back_path_thumb,
  card_back_path_medium: launch.back_path_medium,
});

/**
 * The universal card back of an event, with the one that waited for the launch put in place
 * first, if its time has come.
 *
 * On a read, because nothing runs at 12:01 AM by itself. Whoever looks first does the swap, in
 * one statement that only the first of them can win, and the events row it writes is what tells
 * every phone that is already open. The launch is read first: the other way round, a phone that
 * looked while another one did the swap would answer with the old back, whose files are gone.
 */
export async function readUniversalBack(eventId: string) {
  const db = await adminDb();
  const read = () =>
    db
      .from("events")
      .select("card_back_path, card_back_path_thumb, card_back_path_medium")
      .eq("id", eventId)
      .maybeSingle();
  const launch = await readLaunch();
  if (!launch?.back_path || !launch.goes_live_at || !isOut(launch.goes_live_at)) return read();

  const { data, error } = await (await launchDb()).rpc("take_launch_card_back");
  if (error) {
    console.error("[readUniversalBack] the waiting card back was not put in place", error);
    // Its time has come all the same, and its files are there: show it from where it waits.
    if (launch.back_event_id === eventId) return { data: waitingBack(launch), error: null };
  }
  const replaced = data as string[] | null;
  if (replaced) await removePaths(db, replaced);
  return read();
}
