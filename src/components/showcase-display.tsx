import { useState } from "react";
import type { ViewerCard } from "@/components/card-viewer";
import { MascotPose } from "@/components/brand/brand-art";
import { QuietStage } from "@/components/quiet-stage";
import { ShowcaseSheet } from "@/components/showcase-sheet";
import type { StageCard } from "@/components/showcase-stage";
import { favouriteIdOf } from "@/components/viewer-cards";
import type { useQuietStage } from "@/hooks/use-quiet-stage";
import { featuredSpot } from "@/lib/showcase";

type Props = {
  quiet: ReturnType<typeof useQuietStage>;
  /** What is on the display right now, in its owner's order. */
  cards: readonly ViewerCard[];
  /** Everything they could put there, and what they have. */
  held: readonly StageCard[];
  staged: readonly string[];
  onSave: (ids: string[]) => void;
  /** Whether that is an answer: still coming, or one that never came. */
  read: "waiting" | "failed" | "known";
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
  held,
  staged,
  onSave,
  read,
  standing,
}: Props & { standing: string }) {
  const [editing, setEditing] = useState(false);
  const at = cards.findIndex((card) => favouriteIdOf(card) === standing);
  const edit = held.length > 0 ? () => setEditing(true) : undefined;
  return (
    <QuietStage
      cards={cards}
      // The one in front to begin with, and again when the one that stood here has left it.
      index={at < 0 ? featuredSpot(cards.length) : at}
      onStep={(next) => {
        const card = cards[next];
        if (card) quiet.step(favouriteIdOf(card));
      }}
      onClose={quiet.close}
      showcase={{
        onEdit: edit,
        covered: editing,
        empty: <NothingUp read={read} onEdit={edit} onBack={quiet.close} />,
        editor: (surface) => (
          <ShowcaseSheet
            open={editing}
            onOpenChange={setEditing}
            held={held}
            staged={staged}
            onSave={onSave}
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
  onBack,
}: {
  read: Props["read"];
  onEdit?: () => void;
  onBack: () => void;
}) {
  if (read === "waiting") {
    return (
      <p role="status" className="relative text-muted-foreground">
        Getting your cards out…
      </p>
    );
  }
  const [title, line] = onEdit
    ? ["An empty stage", "Up to three of your cards stand here."]
    : read === "failed"
      ? ["Couldn't get your cards out", "Go back and try again from your vault."]
      : ["Nothing to show yet", "Your first cards will stand here."];
  return (
    <div className="nf-quiet-empty">
      <MascotPose pose="cards" className="mx-auto w-[132px]" />
      <h2 className="nf-heading mt-4">{title}</h2>
      <p className="mt-1 text-muted-foreground">{line}</p>
      <div className="mt-5 grid gap-2">
        {onEdit && (
          <button type="button" onClick={onEdit} className="nf-btn">
            Choose cards
          </button>
        )}
        <button type="button" onClick={onBack} className="nf-btn nf-btn-alt">
          Back to your vault
        </button>
      </div>
    </div>
  );
}
