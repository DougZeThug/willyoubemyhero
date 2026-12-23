import { toast } from "sonner";
import { plural } from "@/components/plural";
import { readExportName } from "@/lib/art-export";

/**
 * Take a secret card's own files out of a drop, and say where they go instead.
 *
 * Both boxes that turn a pile of images into cards need it. In one, a depth file would
 * become a new secret card called "Gary Maps". In the other it could match a player by
 * name, and a roster card's files are open to anybody: a secret, shown to people who
 * have not pulled it. Answers with the files that may stay.
 */
export function leaveOutExports(files: File[]): File[] {
  const marks = files.map((file) => readExportName(file.name));
  const depth = marks.filter((mark) => mark?.layer).length;
  const art = marks.filter((mark) => mark && !mark.layer).length;
  if (depth > 0) {
    toast.error(`${plural(depth, "depth file")} left out. Use Add depth files in Secret Cards`);
  }
  if (art > 0) {
    toast.error(
      `${plural(art, "file")} left out: art of a secret card you already have. Edit that card and use Replace art`,
    );
  }
  return files.filter((_, index) => !marks[index]);
}

/** "danielo-cancela-maps.webp", also as a second download names it: "... (1).webp". */
const ROSTER_DEPTH = /[-_](?:maps|backdrop)(?:\s*\(\d+\))?\.[a-z0-9]+$/i;

/**
 * Take a player card's depth files out of a drop meant for new secret cards.
 *
 * They carry no card id, so `leaveOutExports` lets them through, and the two boxes sit one
 * above the other. Only a hyphen or underscore counts: a card really called
 * "Treasure Maps" keeps its name by using a space.
 */
export function leaveOutRosterDepth(files: File[]): File[] {
  const rest = files.filter((file) => !ROSTER_DEPTH.test(file.name));
  const depth = files.length - rest.length;
  if (depth > 0) {
    toast.error(
      `${plural(depth, "depth file")} left out. Player cards take them in Bulk Card Upload`,
    );
  }
  return rest;
}
