import type { IntroFile, IntroOpening } from "../intro-file";
import type { Act, Make } from "../types";
import { bag } from "./bag";
import { can } from "./can";
import { cone } from "./cone";
import { crown } from "./crown";
import { cupSlide } from "./cup-slide";
import { dribble } from "./dribble";
import { flips } from "./flips";
import { footsteps } from "./footsteps";
import { headlights } from "./headlights";
import { paper } from "./paper";
import { playbook } from "./playbook";
import { rain } from "./rain";
import { along, reel } from "./reel";
import { rim } from "./rim";
import { sign } from "./sign";
import { sink } from "./sink";
import { slowFlip } from "./slow-flip";
import { sprint } from "./sprint";
import { swish } from "./swish";

/** A Record, so an opening a file may name cannot be left without one. */
export const OPENINGS: Record<Exclude<IntroOpening, "reel">, Make> = {
  paper,
  "cup-slide": cupSlide,
  rim,
  bag,
  swish,
  can,
  dribble,
  flips,
  sink,
  headlights,
  footsteps,
  "slow-flip": slowFlip,
  sprint,
  cone,
  crown,
  sign,
  playbook,
  rain,
};

/** What a file plays, or null where it names an opening and brings nothing to play it with. */
export function introAct(opening: IntroOpening, file: IntroFile): Act | null {
  if (opening !== "reel") return along(OPENINGS[opening](file.meta), file.show);
  return file.reel ? reel(file.reel) : null;
}
