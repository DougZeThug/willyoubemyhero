import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { BoughtPullReveal } from "@/components/bought-pull-reveal";
import { MascotPose } from "@/components/brand/brand-art";
import { FeedError, FeedLoading } from "@/components/feed-state";
import { FrontDoor } from "@/components/front-door";
import { PresentationMode } from "@/components/presentation-mode";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveEvent } from "@/hooks/use-active-event";
import { usePackToday } from "@/hooks/use-pack-today";
import { usePartyCheckIn } from "@/hooks/use-party-check-in";
import { useEventCardBack } from "@/hooks/use-photo-urls";
import { universalBack } from "@/lib/collection-view";
import { isMemberIdentity } from "@/lib/identity";
import { leagueDay } from "@/lib/league-day";
import { heldHead, type PackStep } from "@/lib/pack";
import { promiseLine, type PartyPromise } from "@/lib/party";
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
function packLine(
  step: PackStep,
  promise: PartyPromise | null,
): { line: string; go: string; to: "/players/pack" | "/players" } {
  const today = leagueDay();
  // The pack that is sure to hold some, before the ones that only may. Not once it has been opened:
  // then they have them.
  const sure =
    promise && promise.day >= today && !(promise.day === today && step.kind === "spent")
      ? `${promiseLine(promise, today)} They can be in any pack after it, too.`
      : null;
  const line = sure ?? "The party's cards can be in any pack you open from now on.";
  switch (step.kind) {
    case "open":
      return { line, go: "Open today's pack", to: "/players/pack" };
    case "finish":
      return { line, go: "Finish today's pack", to: "/players/pack" };
    case "early":
      return { line: `${line} ${heldHead(step.opensAt).line}`, go: "To the pack", to: "/players/pack" }; // prettier-ignore
    case "spent":
      return { line: sure ?? `${line} The next one is yours at midnight.`, go: "To your vault", to: "/players" }; // prettier-ignore
    default:
      return { line, go: "To the pack", to: "/players/pack" };
  }
}

/** The cards that were missing from a pack they had already opened, one after the other. */
function LateCards({ cardIds, actor }: { cardIds: string[]; actor: string }) {
  const qc = useQueryClient();
  const mySecretsFn = useServerFn(getMySecrets);
  const back = useEventCardBack(useActiveEvent().data?.id);
  /** The ones still to be put away, the one on show first. */
  const [left, setLeft] = useState<OwnedSecret[]>([]);
  const [shown] = left;
  const several = cardIds.length > 1;

  const turn = useMutation({
    mutationFn: async () => {
      const mine = (await mySecretsFn()) as { cards: OwnedSecret[]; pulled: number };
      qc.setQueryData(mySecretsKey(actor), mine);
      return cardIds.flatMap((id) => mine.cards.filter((c) => c.id === id));
    },
    onSuccess: (cards) => {
      if (cards.length === 0) toast("Nothing left to turn over. You have let go of what it was.");
      setLeft(cards);
    },
    onError: () => toast(`Could not fetch ${several ? "them" : "it"} just now. Try again.`),
  });

  return (
    <>
      <p className="text-muted-foreground">
        You had opened your pack before you got here, so{" "}
        {several
          ? `${cardIds.length} of the party's cards were missing from it. Here they are.`
          : "a card from the party was missing from it. Here it is."}
      </p>
      <button
        type="button"
        className="nf-btn nf-btn-lg w-full"
        // Not `disabled`: Chrome takes the focus off a button that is, and the room could not
        // give it back afterwards.
        aria-disabled={turn.isPending}
        onClick={() => !turn.isPending && turn.mutate()}
      >
        {turn.isPending
          ? several
            ? "Fetching them…"
            : "Fetching it…"
          : several
            ? "Turn them over"
            : "Turn it over"}
      </button>
      {shown && (
        <>
          <PresentationMode active />
          <BoughtPullReveal
            key={shown.id}
            card={shown}
            duplicate={shown.count > 1}
            universalBack={universalBack(back.data?.urls)}
            mark="From the party"
            label="Your card from the party"
            onDone={() => setLeft((cards) => cards.slice(1))}
          />
        </>
      )}
    </>
  );
}

function OnTheList({
  actor,
  lateCardIds,
  promise,
}: {
  actor: string;
  lateCardIds: string[];
  promise: PartyPromise | null;
}) {
  const pack = packLine(usePackToday(actor).step, promise);
  const late = lateCardIds.length > 0;
  return (
    <>
      <div className="space-y-5 text-center" role="status">
        <MascotPose pose="cheer" className="mx-auto w-[132px]" />
        <h1 className="nf-title">You&apos;re on the list</h1>
        {late ? (
          <LateCards cardIds={lateCardIds} actor={actor} />
        ) : (
          <p className="text-muted-foreground">{pack.line}</p>
        )}
        <Link
          to={pack.to}
          className={late ? "nf-btn nf-btn-alt w-full" : "nf-btn nf-btn-lg w-full"}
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

/**
 * For a code somebody read out, and for the app on a home screen: a camera opens the browser
 * instead, which on an iPhone shares nothing with it.
 */
function TypeTheCode({
  title,
  was = "",
  children,
}: {
  title: string;
  was?: string;
  children: ReactNode;
}) {
  const navigate = Route.useNavigate();
  const [code, setCode] = useState(was);
  // As it is printed, whatever spaces or dashes it was sent with.
  const pass = code.replace(/[^a-z0-9]/gi, "").toUpperCase();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (pass) void navigate({ search: { pass } });
  }

  return (
    <>
      <div className="space-y-4 text-center" role="status">
        <h1 className="nf-title">{title}</h1>
        <p className="text-muted-foreground">{children}</p>
      </div>
      <form onSubmit={submit} className="mt-6 space-y-4">
        <div>
          <Label htmlFor="party-code" className="mb-2 block text-label text-muted-foreground">
            Party code
          </Label>
          {/* Set as on /claim, where the reasons are. */}
          <Input
            id="party-code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            maxLength={64}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            inputMode="text"
            enterKeyHint="go"
            className="text-center font-mono text-2xl tracking-[0.2em] pointer-fine:text-2xl"
          />
        </div>
        <button type="submit" disabled={!pass} className="nf-btn nf-btn-lg w-full">
          Put me on the list
        </button>
      </form>
    </>
  );
}

function PartyPage() {
  const { pass } = Route.useSearch();
  const { actor, answer, failed, retry } = usePartyCheckIn(pass);

  return (
    <div className="card-bg min-h-[var(--page-min-h)]">
      <div className="mx-auto max-w-lg px-page-x py-8">
        {!pass ? (
          <TypeTheCode title="Got the code?">
            {/* What it is for, and no more than that: whose party, and what its cards are, is for
                whoever turns out to have been there. */}
            <span className="mb-2 block text-foreground">
              Check in to unlock party cards in your packs.
            </span>
            Type it in here, or point your camera at the printed one.
          </TypeTheCode>
        ) : answer?.ok && actor ? (
          <OnTheList actor={actor} lateCardIds={answer.lateCardIds} promise={answer.promise} />
        ) : answer?.ok === false ? (
          answer.reason === "over" ? (
            <Said title="The list is closed">
              This code has stopped working. If you were there, ask the commissioner to add you.
            </Said>
          ) : (
            <TypeTheCode key={pass} title="Not one of our codes" was={pass}>
              Check it letter by letter, or scan the printed one.
            </TypeTheCode>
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
