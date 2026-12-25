import { useId, type ReactNode } from "react";
import { Clapperboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useIntroduce } from "@/hooks/use-introduce";
import { INTRODUCTIONS_ON_LIVE } from "@/lib/introductions";

type Entry = {
  id: string;
  participant_id: string;
  participation_status: string | null;
  participant: { name: string };
};

const WHERE = INTRODUCTIONS_ON_LIVE
  ? "on the TV page and on phones watching Live"
  : "on the TV page";

/**
 * "Introduce", and the line under it that says where it plays or why it cannot.
 *
 * Never the solid button, and it never holds up Start Timer: the introduction is for the
 * crowd, and the clock is what the commissioner is here for.
 */
export function IntroduceButton({
  eventId,
  participants,
  participantId,
  named = false,
  children,
}: {
  eventId: string | null;
  participants: readonly Entry[];
  /** `participant_id` of the athlete picked, or "" for nobody. */
  participantId: string;
  /** Say who on the button, where nothing beside it does. */
  named?: boolean;
  /** Another button to share the row with. */
  children?: ReactNode;
}) {
  const { introduce, sending, left } = useIntroduce();
  const noteId = useId();
  const athlete = participants.find((p) => p.participant_id === participantId);
  const onClock = participants.find((p) => p.participation_status === "running");
  const playing = left > 0;

  return (
    <div>
      <div className="flex gap-2">
        <Button
          size={named ? "default" : "sm"}
          variant="secondary"
          className="min-w-0 flex-1 tabular-nums"
          aria-describedby={noteId}
          disabled={!eventId || !athlete || !!onClock || sending || playing}
          onClick={() => {
            if (eventId && athlete) void introduce(eventId, athlete.id);
          }}
        >
          <Clapperboard />
          <IntroduceLabel
            name={named ? athlete?.participant.name : undefined}
            sending={sending}
            left={left}
          />
        </Button>
        {children}
      </div>
      {/* Read out when it changes, which the countdown on the button must not be. */}
      <p id={noteId} role="status" className="mt-1.5 text-label text-muted-foreground">
        {onClock
          ? `Not while ${onClock.participant.name} is on the clock.`
          : `${playing ? "Playing" : "Plays"} ${WHERE}.`}
      </p>
    </div>
  );
}

function IntroduceLabel({
  name,
  sending,
  left,
}: {
  name: string | undefined;
  sending: boolean;
  left: number;
}) {
  if (sending) return "Sending…";
  if (left > 0) {
    return (
      <>
        <span className="sr-only">Playing</span>
        <span aria-hidden>Playing · {left}</span>
      </>
    );
  }
  return <span className="truncate">{name ? `Introduce ${name}` : "Introduce"}</span>;
}
