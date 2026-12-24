// The build-up before a card turns: light behind it that climbs one step at a
// time and stops at the card's own.
//
// Every climb starts the same and keeps the same time, so the only question while
// it plays is whether there is another step. It never climbs past the card and
// never pretends to stop: a step seen is a step earned.

import { EDITION_ORDER, editionStyle, toEdition } from "./card-edition";
import type { PackSlot } from "./pack";
import type { PackOutcome } from "./pack-outcome";
import { SECRET_TIER_ORDER, secretTierLevel, secretTierStyle } from "./secret-rarity";

/** What every card starts in, whatever it is. */
export const NEUTRAL_LIGHT = "oklch(0.86 0.015 230)";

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

/** The level accents and the finish accents, from the lowest rung up. */
const SECRET_STEPS = [...SECRET_TIER_ORDER].reverse().map((tier) => secretTierStyle(tier).accent);
const FINISH_STEPS = [...EDITION_ORDER].reverse().map((edition) => editionStyle(edition).accent);

/**
 * The build-up this card gets, or null when it turns straight over.
 *
 * A roster card climbs by its finish and a secret by its level: the two ladders
 * the server rolled. The tier is not on it. A champion is a fact about the player,
 * known before the pack was opened, and its own fanfare plays when it lands.
 *
 * A roster card no better than the one you hold gets none: watching a glow while
 * your friends look at their cards is a tax.
 */
export function ladderFor(slot: PackSlot, outcome: PackOutcome): Ladder | null {
  if (slot.kind === "roster" && outcome === "duplicate") return null;
  const rung =
    slot.kind === "secret"
      ? secretTierLevel(slot.card.tier)
      : EDITION_ORDER.length - EDITION_ORDER.indexOf(toEdition(slot.edition));
  const colours = slot.kind === "secret" ? SECRET_STEPS : FINISH_STEPS;
  return {
    steps: [NEUTRAL_LIGHT, ...colours.slice(1, rung)],
    ms: stepAt(rung),
  };
}
