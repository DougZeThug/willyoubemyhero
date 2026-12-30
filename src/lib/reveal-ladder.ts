// The build-up before a card turns: light behind it that climbs one step at a
// time and stops at the card's own.
//
// Every climb starts the same and keeps the same time, so the only question while
// it plays is whether there is another step. It never climbs past the card and
// never pretends to stop: a step seen is a step earned.

import { EDITION_ORDER, editionStyle, toEdition } from "./card-edition";
import { rarityStyle, type Rarity } from "./card-rarity";
import type { PackSlot } from "./pack";
import type { PackOutcome } from "./pack-outcome";
import { SECRET_TIER_ORDER, secretTierLevel, secretTierStyle } from "./secret-rarity";
import { nth } from "./utils";

/** What every card starts in, whatever it is. */
export const NEUTRAL_LIGHT = "oklch(0.86 0.015 230)";

/**
 * What a face-down card is dressed in, whatever is on the other side of it.
 *
 * The bezel, the metal frame, the prism ring and the bloom are drawn on both faces,
 * so a card wearing its own would have given itself away before it was turned.
 */
export const FACE_DOWN: Rarity = {
  ...rarityStyle("base"),
  label: "Face-down",
  border: "oklch(0.86 0.015 230 / 40%)",
};

/** How far the light behind the card may reach past it, as a share of its width. */
export const LEAK_REACH = 0.62;

/** How long the first step lasts, and each one after it. */
export const FIRST_STEP_MS = 500;
export const STEP_MS = 420;

export type Ladder = {
  /** One colour a step, lowest first. The last is the card's own. */
  steps: readonly string[];
  /** From the tap to the turn. */
  ms: number;
};

/** The step a climb is on: which one, counted from 1, and its colour. Null at rest. */
export type LightStep = { step: number; colour: string } | null;

/** When step `i` begins, counted from the tap. */
export function stepAt(i: number): number {
  return i <= 0 ? 0 : FIRST_STEP_MS + (i - 1) * STEP_MS;
}

/**
 * Every climb there is, lowest rung first.
 *
 * Built once. A climb starts again when its steps are a different array, and the
 * stand's slots are rebuilt whenever a query behind them answers, which can be in the
 * middle of one.
 */
function climbs(accents: readonly string[]): readonly Ladder[] {
  return accents.map((_, i) => ({
    steps: [NEUTRAL_LIGHT, ...accents.slice(1, i + 1)],
    ms: stepAt(i + 1),
  }));
}

const SECRET_CLIMBS = climbs([...SECRET_TIER_ORDER].reverse().map((t) => secretTierStyle(t).accent)); // prettier-ignore
const FINISH_CLIMBS = climbs([...EDITION_ORDER].reverse().map((e) => editionStyle(e).accent));

/** The build-up a secret of this level gets, wherever it is turned over. */
export function secretLadder(tier: string | null | undefined): Ladder {
  return nth(SECRET_CLIMBS, secretTierLevel(tier) - 1);
}

/**
 * The build-up this card gets, or null when it turns straight over.
 *
 * A roster card climbs by its finish and a secret by its level: the two ladders
 * the server rolled. The tier is not on it. A champion is a fact about the player,
 * known before the pack was opened, and its own fanfare plays when it lands.
 *
 * A roster card no better than the one you hold gets none: watching a glow while
 * your friends look at their cards is a tax. One that is owed its film has a climb for it to rise
 * out of, and whoever turns the card leaves it out when no film is coming after all.
 */
export function ladderFor(slot: PackSlot, outcome: PackOutcome): Ladder | null {
  if (slot.kind === "secret") return secretLadder(slot.card.tier);
  if (outcome === "duplicate" && !slot.filmOwed) return null;
  const rung = EDITION_ORDER.length - EDITION_ORDER.indexOf(toEdition(slot.edition));
  return nth(FINISH_CLIMBS, rung - 1);
}
