// What the reveal stand shows for the slot it is on, worked out in one place.
//
// pack-stand.tsx used to decide all of this inline, in the same function that
// owns the effects and the gesture, which left the one component carrying every
// branch of every screen state at once. None of it needs React: it is a slot in
// and a handful of facts out, so it lives here where a test can exhaust it.
import type { Variants } from "motion/react";
import type { Edition } from "@/lib/card-edition";
import { FILM_SITS_MS, FILM_TURN } from "@/lib/film-landing";
import { rarityStyle, type Rarity } from "@/lib/card-rarity";
import type { PackSlot } from "@/lib/pack";
import { restingDeckOffset } from "@/lib/pack-handoff";
import type { CopyNow, HeldCopy, KeptCopy } from "@/lib/pack-now";
import { upgradeLabel, type PackOutcome } from "@/lib/pack-outcome";

export type StandParticipant = {
  id: string;
  participant_id: string;
  running_order: number;
  bib_number: number | null;
  selected_draft_position: number | null;
  participant?: { name?: string | null; trash_talk_quote?: string | null } | null;
};

/**
 * One slot of the pack, resolved for the stand and the summary.
 *
 * The route builds these: it is the only thing that holds the roster bundle,
 * the reconciled collection, the dust switch and the secrets query together,
 * and every number here is a decision it has already made. The stand prints
 * and never guesses — a slot missing a count gets no ribbon rather than NEW.
 */
export type StandSlot = {
  slot: PackSlot;
  /**
   * Which card of which pack this is. What the stage goes by when it is held up: the print's own
   * name says neither, and the copy somebody has of it today can be another one.
   */
  place: string;
  /** The tier for a roster card; `secretFoil(...)` for a secret. */
  rarity: Rarity;
  /** The finish Postgres minted. Null is "not decided", never "standard". */
  edition: Edition | null;
  outcome: PackOutcome;
  /**
   * Copies held once this one lands, or null when nobody can say. A fact about THIS
   * pull, which a later sale or trade does not undo, so a duplicate is never shown as
   * a first. Never said to be held now: that is the next one.
   */
  copies: number | null;
  /**
   * Copies held right now, or null when that is not known. What the stand and the
   * receipt call "held". Absent where the phone's own count is all there is, and then
   * `copies` is the answer.
   */
  held?: number | null;
  /**
   * The copies of this card that stay when the one in the slot goes, or null while nobody can
   * say. No sale is on offer then: a sale is final, and what it would leave is the question.
   */
  others?: KeptCopy[] | null;
  /** Every copy of it they hold, the plainest first and this one among them, or null like `others`. */
  all?: HeldCopy[] | null;
  /** Where the very copy in this slot is today, or null for a slot that names none. */
  now: CopyNow | null;
  /** What it would fetch as the spare it was, or null for nothing to say. Whether it can go is `now`. */
  sellValue: number | null;
  /** The roster row behind a roster slot. Null on a secret. */
  ep: StandParticipant | null;
};

/** A roster card turns over at the house speed. */
export const FLIP_MS = 500;
/**
 * A secret takes more than twice as long.
 *
 * It is the one card on the screen nobody has seen before, and the only one
 * whose turn is the payoff rather than a way of getting at the stats on the back.
 */
export const SECRET_FLIP_MS = 1100;

/**
 * How long a secret's impact lasts.
 *
 * Short. A flash and a shake are punctuation, and anything long enough to watch
 * stops being an impact and becomes an effect — the confetti afterwards is what
 * carries the celebration.
 */
export const SLAM_MS = 460;

/**
 * How far into the turn the face has actually arrived.
 *
 * Not a new number: it is the fraction the landing burst has always used, named
 * here because the second beat has to be measured from the same instant. A card
 * is front-on well before the rotation stops, and a beat measured from the flip's
 * full length would begin a quarter-second after the moment it is punctuating.
 */
export const FACE_LANDS_AT = 0.86;

/**
 * The beat a special pull is held on before its metal comes up.
 *
 * Long enough to read as two events — the card, and then what it turned out to
 * be — and short enough that nobody standing in a garden thinks it has stalled.
 */
export const BEAT_MS = 250;

/** Beat one holds the face at 60%; beat two lets it go. */
export type StandBeat = "none" | "held" | "bloomed";

/** How long a turn takes: the house speed, or the secret's own. */
export function flipMsFor(onSecret: boolean): number {
  return onSecret ? SECRET_FLIP_MS : FLIP_MS;
}

/**
 * The introduction over the card on the stand: it has the screen, or it has just shown
 * the card and is on its way down onto it. "feted" is landed too, with the film's own paper
 * still falling round it. Null for every other card.
 */
export type StandFilm = "up" | "landed" | "feted" | null;

/** Whether a film has shown this card already, so it does not land the way the others do. */
export const isFilmed = (film: StandFilm) => film === "landed" || film === "feted";

/** From the start of a turn to its face being there, and to the turn being over. */
export function turnTimes(onSecret: boolean, filmed: boolean) {
  if (filmed) return { lands: FILM_SITS_MS, settles: FILM_SITS_MS };
  const ms = flipMsFor(onSecret);
  return { lands: ms * FACE_LANDS_AT, settles: ms + 40 };
}

/** What the card on the stand is told about its turn, and when its shine may sweep. */
export function turnOf(args: {
  onSecret: boolean;
  /** Its film has shown it, and nobody has turned it by hand since. */
  filmed: boolean;
  beat: StandBeat;
}): { flipMs: number; shineDelayMs?: number } {
  if (args.filmed) return FILM_TURN;
  const flipMs = flipMsFor(args.onSecret);
  if (args.beat === "none") return { flipMs };
  // A held pull sweeps when it blooms rather than when it lands: fired under the scrim,
  // the sweep would be spent on a card nobody can see.
  return { flipMs, shineDelayMs: Math.round(flipMs * FACE_LANDS_AT) + BEAT_MS };
}

/**
 * What a slot is, as the stand reads it.
 *
 * `current` is undefined only for an empty pack, which still has to render a
 * stand rather than throw.
 */
// eslint-disable-next-line complexity -- over the cap before the cap existed; split it rather than grow it
export function resolveStand(current?: StandSlot) {
  const onSecret = current?.slot.kind === "secret";
  const ep = current?.ep ?? null;
  const secret = current?.slot.kind === "secret" ? current.slot.card : null;
  const rarity = current?.rarity ?? rarityStyle("base");
  // A secret wears the prism ring and never an edition frame; a roster card
  // wears whatever Postgres minted, and standard until that is known.
  const edition: Edition | null = onSecret ? null : (current?.edition ?? null);
  const name = onSecret ? (secret?.name ?? "Secret") : (ep?.participant?.name ?? "—");
  const outcome = current?.outcome ?? "duplicate";
  const isDupe = outcome === "duplicate";
  /**
   * The numbers the ribbon goes by for whatever is on the mark.
   *
   * Null rather than 1 when the route has not answered: a stand that assumed
   * would stamp NEW on a card it knows nothing about, which is the one mistake
   * this ribbon must never make.
   */
  const standCopies = current?.copies ?? null;
  const standHeld = current?.held;
  const climbed = current && outcome === "upgrade" ? upgradeLabel(current.slot) : null;
  return { onSecret, ep, secret, rarity, edition, name, outcome, isDupe, standCopies, standHeld, climbed }; // prettier-ignore
}

/** How long a card takes to leave the stand. The next one is there from the first of it. */
export const STEP_OUT_MS = 340;

/**
 * Where the card starts when the ceremony has just gathered a deck onto this mark.
 *
 * It fades in on the spot: a card sliding in from off-screen would read as the
 * deck having been thrown away.
 *
 * Two functions rather than one that takes `gathered`. That flag is read off a
 * ref during render (the latch lives in PackStand), and a value derived from a
 * ref cannot be handed to a function without the compiler lint reading it as a
 * ref escaping — so the choice between them stays in the JSX, where it was.
 */
export function gatheredInitial(reduced: boolean) {
  return { opacity: 0, x: 0, y: 0, rotate: 0, scale: reduced ? 1 : 0.94 };
}

/**
 * Where the card starts when the sequence is stepping on: on the deck behind the last one,
 * where it has been lying all along. The card in front of it goes, and it straightens up.
 *
 * Solid from the first frame, so there is never a moment without a card on the stand. With no
 * box to measure the deck against, and with less motion, it fades in where it will stand.
 */
export function steppedInitial(reduced: boolean, width: number) {
  if (reduced || width <= 0) return { opacity: 0, x: 0, y: 0, rotate: 0, scale: 1 };
  return { opacity: 1, ...restingDeckOffset(0, width) };
}

/** What a card on its way out goes by. */
export type StepOut = {
  /** How wide the card is, which is how far it has to go to be off the next one. */
  width: number;
  /** A finger threw it, so it is moving already. From a button it has to get going first. */
  thrown: boolean;
};

/**
 * A variant, so the exit can read how the card was sent off.
 *
 * Off to the side it was thrown to and over the next card, which is already lying there, and
 * whole until it is nearly clear of it: two cards fading through each other are neither.
 */
export function exitVariants(reduced: boolean): Variants {
  return {
    out: ({ width, thrown }: StepOut) => {
      if (reduced || width <= 0) return { opacity: 0, transition: { duration: 0.18 } };
      return {
        // In front of the card that comes after it in the page.
        zIndex: 2,
        x: -1.16 * width,
        rotate: -7,
        opacity: [1, 1, 0],
        transition: {
          duration: STEP_OUT_MS / 1000,
          ease: thrown ? [0.25, 0.5, 0.5, 1] : [0.5, 0.05, 0.6, 1],
          opacity: { duration: STEP_OUT_MS / 1000, times: [0, 0.6, 1], ease: "linear" },
          zIndex: { duration: 0 },
        },
      };
    },
  };
}
