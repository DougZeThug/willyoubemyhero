import { toast } from "sonner";
import { plural } from "@/components/plural";
import { readExportName } from "@/lib/art-export";

/** One line per kind of file, however many there are of it. */
function sayLeftOut(depth: number, intros: number, where: string, newArt = 0) {
  if (newArt > 0) toast.error(`${plural(newArt, "new picture")} left out. ${where}`);
  if (depth > 0) toast.error(`${plural(depth, "depth file")} left out. ${where}`);
  if (intros > 0) toast.error(`${plural(intros, "introduction")} left out. ${where}`);
}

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
  const intros = marks.filter((mark) => mark?.kind === "intro").length;
  const art = marks.filter((mark) => mark?.kind === null).length;
  const newArt = marks.filter((mark) => mark?.kind === "newArt").length;
  const depth = marks.filter(Boolean).length - intros - art - newArt;
  sayLeftOut(depth, intros, "Use Add files in Secret Cards", newArt);
  if (art > 0) {
    toast.error(
      `${plural(art, "file")} left out: art of a secret card you already have. Edit that card and use Replace art`,
    );
  }
  return files.filter((_, index) => !marks[index]);
}

/** "danielo-cancela-maps.webp", also as a second download names it: "... (1).webp". */
const ROSTER_EXTRA = /[-_](maps|backdrop|introduction)(?:\s*\(\d+\))?\.[a-z0-9]+$/i;

/**
 * Take a player card's depth files and introduction out of a drop meant for new secret cards.
 *
 * They carry no card id, so `leaveOutExports` lets them through, and the two boxes sit one
 * above the other. Only a hyphen or underscore counts: a card really called
 * "Treasure Maps" keeps its name by using a space.
 */
export function leaveOutRosterExtras(files: File[]): File[] {
  const words = files.map((file) => ROSTER_EXTRA.exec(file.name)?.[1]?.toLowerCase());
  const intros = words.filter((word) => word === "introduction").length;
  const depth = words.filter(Boolean).length - intros;
  sayLeftOut(depth, intros, "Player cards take them in Bulk Card Upload");
  return files.filter((_, index) => !words[index]);
}
