import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { BoughtPullReveal } from "@/components/bought-pull-reveal";
import { MascotPose } from "@/components/brand/brand-art";
import { FeedError, FeedLoading } from "@/components/feed-state";
import { FrontDoor } from "@/components/front-door";
import { PresentationMode } from "@/components/presentation-mode";
import { useActiveEvent } from "@/hooks/use-active-event";
import { usePackToday } from "@/hooks/use-pack-today";
import { usePartyCheckIn } from "@/hooks/use-party-check-in";
import { useEventCardBack } from "@/hooks/use-photo-urls";
import { universalBack } from "@/lib/collection-view";
import { isMemberIdentity } from "@/lib/identity";
import { heldHead, type PackStep } from "@/lib/pack";
import { mySecretsKey } from "@/lib/query-keys";
import type { OwnedSecret } from "@/lib/secret-cards";
import { getMySecrets } from "@/lib/secret-cards.functions";

export const Route = createFileRoute("/party")({
  validateSearch: (search: Record<string, unknown>): { pass?: string } => ({
    pass: typeof search["pass"] === "string" ? search["pass"] : undefined,
  }),
  head: () => ({
    meta: [
      { title: "You're Here — Nobody Famous" },
      { name: "description", content: "Get on the list." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PartyPage,
});

/** What the pack is good for at this moment, for somebody who has just got on the list. */
function packLine(step: PackStep): { line: string; go: string; to: "/players/pack" | "/players" } {
  const line = "The party's cards can be in any pack you open from now on.";
  switch (step.kind) {
    case "open":
      return { line, go: "Open today's pack", to: "/players/pack" };
    case "finish":
      return { line, go: "Finish today's pack", to: "/players/pack" };
    case "early":
      return { line: `${line} ${heldHead(step.opensAt).line}`, go: "To the pack", to: "/players/pack" }; // prettier-ignore
    case "spent":
      return { line: `${line} The next one is yours at midnight.`, go: "To your vault", to: "/players" }; // prettier-ignore
    default:
      return { line, go: "To the pack", to: "/players/pack" };
  }
}

/** The card that was missing from a pack they had already opened. */
function LateCard({ cardId, actor }: { cardId: string; actor: string }) {
  const qc = useQueryClient();
  const mySecretsFn = useServerFn(getMySecrets);
  const back = useEventCardBack(useActiveEvent().data?.id);
  const [shown, setShown] = useState<OwnedSecret | null>(null);

  const turn = useMutation({
    mutationFn: async () => {
      const mine = (await mySecretsFn()) as { cards: OwnedSecret[]; pulled: number };
      qc.setQueryData(mySecretsKey(actor), mine);
      const card = mine.cards.find((c) => c.id === cardId);
      if (!card) throw new Error("card missing from the shelf");
      return card;
    },
    onSuccess: setShown,
    onError: () => toast("Could not fetch it just now. It is in your vault already."),
  });

  return (
    <>
      <p className="text-muted-foreground">
        You had opened your pack before you got here, so the party&apos;s card was missing from it.
        Here it is.
      </p>
      <button
        type="button"
        className="nf-btn nf-btn-lg w-full"
        disabled={turn.isPending}
        onClick={() => turn.mutate()}
      >
        {turn.isPending ? "Fetching it…" : "Turn it over"}
      </button>
      {shown && (
        <>
          <PresentationMode active />
          <BoughtPullReveal
            card={shown}
            duplicate={shown.count > 1}
            universalBack={universalBack(back.data?.urls)}
            mark="From the party"
            label="Your card from the party"
            onDone={() => setShown(null)}
          />
        </>
      )}
    </>
  );
}

function OnTheList({ actor, lateCardId }: { actor: string; lateCardId: string | null }) {
  const pack = packLine(usePackToday(actor).step);
  return (
    <>
      <div className="space-y-5 text-center" role="status">
        <MascotPose pose="cheer" className="mx-auto w-[132px]" />
        <h1 className="nf-title">You&apos;re on the list</h1>
        {lateCardId ? (
          <LateCard cardId={lateCardId} actor={actor} />
        ) : (
          <p className="text-muted-foreground">{pack.line}</p>
        )}
        <Link
          to={pack.to}
          className={lateCardId ? "nf-btn nf-btn-alt w-full" : "nf-btn nf-btn-lg w-full"}
        >
          {pack.go}
        </Link>
      </div>
      {/* A camera opens the phone's browser, which is often not where somebody collects. */}
      {!isMemberIdentity(actor) && (
        <FrontDoor title="Tell the list who you are" next="/players/pack" className="mt-8">
          So far it only knows this browser. Put your name to it here, and the party&apos;s cards
          can be in your packs on any phone.
        </FrontDoor>
      )}
    </>
  );
}

function Said({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-4 text-center" role="status">
      <h1 className="nf-title">{title}</h1>
      <p className="text-muted-foreground">{children}</p>
      <Link to="/players/pack" className="nf-btn nf-btn-alt w-full">
        To the pack
      </Link>
    </div>
  );
}

function PartyPage() {
  const { pass } = Route.useSearch();
  const { actor, answer, failed, retry } = usePartyCheckIn(pass);

  return (
    <div className="card-bg min-h-[var(--page-min-h)]">
      <div className="mx-auto max-w-lg px-page-x py-8">
        {!pass ? (
          <Said title="Scan the code">
            Point your camera at the code at the party. It opens this page and puts you on the list.
          </Said>
        ) : answer?.ok && actor ? (
          <OnTheList actor={actor} lateCardId={answer.lateCardId} />
        ) : answer?.ok === false ? (
          answer.reason === "over" ? (
            <Said title="The list is closed">
              This code has stopped working. If you were there, ask the commissioner to add you.
            </Said>
          ) : (
            <Said title="Not one of our codes">
              Scan the printed one again. A photo of it works too.
            </Said>
          )
        ) : failed ? (
          <FeedError
            message="That did not go through. You are not on the list yet."
            onRetry={retry}
          />
        ) : (
          <FeedLoading label="Putting you on the list…" />
        )}
      </div>
    </div>
  );
}
