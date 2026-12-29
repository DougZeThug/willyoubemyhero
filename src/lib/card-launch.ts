// The next launch, as the admin screens see it: cards that are uploaded and waiting, and the day
// whose pack is made from them. Postgres decides when a card is out; this only puts it in words.
import { LEAGUE_TIME_ZONE, leagueTime } from "./league-day";

/** A day whose pack is not the ordinary three cards. */
export type SpecialPack = {
  /** `YYYY-MM-DD`, in the league's zone. */
  day: string;
  cardCount: number;
  /** The set every pack that day holds a card of, and how many of them at least. */
  promisedSet: string | null;
  promisedCount: number;
  /** That set is a party's: its guests are promised one, and everybody else gets the other sets. */
  forGuests: boolean;
  /** The sets its other cards come from. */
  sets: string[];
  title: string | null;
  /**
   * Until when it stays shut, from `pack_held_until` in Postgres, which is what holds it: a time,
   * "infinity" while no card of the promised set is on its way, null when nothing holds it.
   */
  heldUntil: string | null;
};

export type CardLaunch = {
  /**
   * False while the database has nowhere to keep a waiting card. The migration is run by hand and
   * can be days behind the code, and until it is, a new card goes straight into packs.
   */
  ready: boolean;
  /** When the waiting cards come out. Null with nothing planned, and once it has been. */
  goesLiveAt: string | null;
  /** The universal card back that takes over with them. */
  backUrl: string | null;
  packs: SpecialPack[];
  /**
   * Introductions that wait with them, for cards that are out already: which players', by roster
   * row, and how many secret cards'. One for a card that is waiting itself is not in either.
   */
  films: { players: string[]; secrets: number };
};

/** Has a card with this time come out? The same rule as `card_is_out` in Postgres. */
export function isOut(goesLiveAt: string | null | undefined, now = Date.now()): boolean {
  return !goesLiveAt || Date.parse(goesLiveAt) <= now;
}

/** "January 1, 2027 at 12:01 AM", by the league's clock and not the phone's. */
export function launchLabel(goesLiveAt: string): string {
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: LEAGUE_TIME_ZONE,
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(new Date(goesLiveAt));
  return `${day} at ${leagueTime(goesLiveAt)}`;
}

/** "January 1", for a league day. */
export function dayLabel(day: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
  }).format(new Date(`${day}T00:00:00Z`));
}

/** What a date-and-time field holds for this moment: the league's wall clock, no zone. */
export function newYorkField(at: string): string {
  // Swedish writes a date and time the way the field does, but for the space.
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: LEAGUE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
    .format(new Date(at))
    .replace(" ", "T");
}
