import { useState, type ReactNode } from "react";
import type { ViewerCard } from "@/components/card-viewer";
import { MascotPose } from "@/components/brand/brand-art";
import { DisplayEdited } from "@/components/display-saved";
import { QuietStage } from "@/components/quiet-stage";
import { ShowcaseSheet } from "@/components/showcase-sheet";
import { favouriteIdOf } from "@/components/viewer-cards";
import type { DisplayEdit } from "@/hooks/use-display-change";
import type { useQuietStage } from "@/hooks/use-quiet-stage";
import type { StageEditor } from "@/hooks/use-stage";
import { featuredSpot } from "@/lib/showcase";

type Props = {
  quiet: ReturnType<typeof useQuietStage>;
  /** What is on the display right now, in its owner's order. */
  cards: readonly ViewerCard[];
  /** Everything they could put there, and what they have. */
  stage: StageEditor;
  /** Why some of what they pinned is not in `cards`, if it is not. */
  missing: StageEditor["late"];
  /** Saving another display, and what was last done to it. */
  edit: DisplayEdit;
  /** Whether that is an answer: still coming, or one that never came. */
  read: "waiting" | "failed" | "known";
  /** Read again whatever would not come. */
  onRetry: () => void;
};

/**
 * The Showcase: the display on the quiet stage, one print as big as the screen lets it be and
 * the others small underneath.
 *
 * It lies over the vault and the vault is still there, so what somebody had searched for and
 * how far down they were is waiting when they put it away.
 */
export function ShowcaseDisplay(props: Props) {
  // Mounted with the stage, so a sheet left open goes when Back takes the stage away.
  return props.quiet.open?.showcase ? <Showcase {...props} standing={props.quiet.open.id} /> : null;
}

function Showcase({
  quiet,
  cards,
  stage,
  missing,
  edit: change,
  read,
  onRetry,
  standing,
}: Props & { standing: string }) {
  const [editing, setEditing] = useState(false);
  const at = cards.findIndex((card) => favouriteIdOf(card) === standing);
  const edit = stage.held.length > 0 && stage.start ? () => setEditing(true) : undefined;
  return (
    <QuietStage
      cards={cards}
      // The one in front to begin with, and again when the one that stood here has left it.
      index={at < 0 ? featuredSpot(cards.length) : at}
      onStep={(next) => {
        const card = cards[next];
        // Turned to the next one, they are showing it by now, and an Undo is not part of that.
        change.forget();
        if (card) quiet.step(favouriteIdOf(card));
      }}
      onClose={quiet.close}
      line={stage.line}
      showcase={{
        onEdit: edit,
        covered: editing,
        edited: <DisplayEdited edit={change} />,
        empty: (
          <NothingUp
            read={missing === "failed" ? "failed" : read}
            onEdit={missing ? undefined : edit}
            onRetry={onRetry}
            onBack={quiet.close}
            edited={<DisplayEdited edit={change} />}
          />
        ),
        editor: (surface) => (
          <ShowcaseSheet
            open={editing}
            onOpenChange={setEditing}
            stage={stage}
            onSave={change.onSave}
            onRetry={onRetry}
            container={surface}
          />
        ),
      }}
    />
  );
}

function NothingUp({
  read,
  onEdit,
  onRetry,
  onBack,
  edited,
}: {
  read: Props["read"];
  onEdit?: () => void;
  onRetry: () => void;
  onBack: () => void;
  edited: ReactNode;
}) {
  if (read === "waiting") {
    return (
      <p role="status" className="relative text-muted-foreground">
        Getting your cards out…
      </p>
    );
  }
  // Something they can choose from is an answer, whatever else is missing: see `missing`.
  const failed = read === "failed" && !onEdit;
  const [title, line] = onEdit
    ? ["An empty stage", "Up to three of your cards stand here."]
    : failed
      ? ["Couldn't get your cards out", "They still have their places here."]
      : ["Nothing to show yet", "Your first cards will stand here."];
  return (
    <div className="nf-quiet-empty">
      <MascotPose pose="cards" className="mx-auto w-[132px]" />
      <h2 className="nf-heading mt-4">{title}</h2>
      <p className="mt-1 text-muted-foreground">{line}</p>
      {edited}
      <div className="mt-5 grid gap-2">
        {onEdit && (
          <button type="button" onClick={onEdit} className="nf-btn">
            Choose cards
          </button>
        )}
        {failed && (
          <button type="button" onClick={onRetry} className="nf-btn">
            Try again
          </button>
        )}
        <button type="button" onClick={onBack} className="nf-btn nf-btn-alt">
          Back to your vault
        </button>
      </div>
    </div>
  );
}
