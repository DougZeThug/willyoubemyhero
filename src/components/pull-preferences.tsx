import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Bell, CircleDot, UserRound } from "lucide-react";
import { usePullDevice } from "@/hooks/use-pull-device";
import { stillReading } from "@/hooks/use-pull-activity";
import type { PullSummary } from "@/lib/pull-activity";
import { savePullPreference } from "@/lib/pull-activity.functions";
import { pullSummaryKey, readAfresh } from "@/lib/query-keys";
import { Mascot } from "./brand/brand-art";
import { LineButton, LineFact } from "./line-row";

const PUSH_STATUS = {
  unavailable: "Push alerts aren’t available here yet.",
  ios: "In Safari, tap Share, then Add to Home Screen. Open the app from there to turn on alerts.",
  denied:
    "Notifications are blocked. Allow them in your browser or device settings, then try again.",
  offline: "Reconnect to change alerts on this device.",
  pending: "Checking this device…",
  unbound: "Permission alone isn’t enough. This device still needs to be linked.",
  error: "Couldn’t confirm alerts on this device.",
  revokeFailed: "Couldn’t turn off alerts on this device.",
  on: "On for this device.",
  off: "",
};

function PullDevice({ member, close }: { member: string; close: () => void }) {
  const { status, enable, disable } = usePullDevice(member);
  const retry = status === "error" || status === "unbound" || status === "denied";
  return (
    <section aria-label="This device" className="mt-6">
      <h3 className="nf-mark text-mint">This device</h3>
      <LineFact
        icon={<Bell />}
        title="Someone pulled you"
        detail="At most once a day. No names or card details on your lock screen."
      />
      <p role="status" className="mt-3 text-meta text-muted-foreground">
        {PUSH_STATUS[status]}
      </p>
      {(status === "off" || retry) && (
        <>
          <div className="my-3 flex items-center gap-3 rounded-xl bg-secondary p-3">
            <Mascot className="w-8" />
            <div className="min-w-0">
              <p className="nf-mark text-muted-foreground">Example</p>
              <p className="text-label font-bold">Someone pulled you.</p>
              <p className="text-meta text-muted-foreground">See your latest activity in You.</p>
            </div>
          </div>
          <button type="button" className="nf-btn w-full" onClick={enable}>
            {retry ? "Try again" : "Turn on push alerts"}
          </button>
          <button
            type="button"
            className="nf-btn nf-btn-ghost mt-1 w-full text-mint"
            onClick={close}
          >
            Not now
          </button>
        </>
      )}
      {(status === "on" || retry || status === "revokeFailed") && (
        <button type="button" className="nf-btn nf-btn-alt mt-2 w-full" onClick={disable}>
          {status === "revokeFailed" ? "Try again" : "Turn off on this device"}
        </button>
      )}
    </section>
  );
}

type Choice = "showName" | "indicator";

export function PullPreferences({
  member,
  summary,
  close,
  nameOnly = false,
}: {
  member: string;
  summary: PullSummary;
  close: () => void;
  nameOnly?: boolean;
}) {
  const save = useServerFn(savePullPreference);
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState("");
  const eligible = summary.eligible && !nameOnly;
  async function change(key: Choice) {
    if (!stillReading(member) || saving) return;
    setSaving(true);
    setNote("Saving…");
    const value = !summary[key];
    try {
      await save({ data: { key, value } });
      if (!stillReading(member)) return;
      const queryKey = pullSummaryKey(member);
      // Don't let a late preview paint after the indicator was turned off.
      await qc.cancelQueries({ queryKey });
      if (!stillReading(member)) return;
      qc.setQueryData<PullSummary | null>(
        queryKey,
        (old) =>
          old && {
            ...old,
            [key]: value,
            unread: key === "indicator" ? false : old.unread,
          },
      );
      setNote("Saved.");
      await readAfresh(qc, queryKey);
    } catch {
      setNote("Couldn’t save. Try again.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="nf-pull-pad">
      {eligible && (
        <p className="mb-5 text-sm text-muted-foreground">
          Your history stays private and available with every alert off.
        </p>
      )}
      <section aria-label="Your profile">
        <h3 className="nf-mark text-mint">Your profile</h3>
        <LineButton
          icon={<UserRound />}
          title="Show my name"
          detail="Let people see my name on future pulls. Turn off to hide it again."
          end={<span aria-hidden className="nf-pull-switch" />}
          disabled={saving}
          pressed={summary.showName}
          onClick={() => change("showName")}
        />
        <p className="my-3 text-meta text-muted-foreground">
          Only people on the card can see your name. Turning this off hides it on past pulls too,
          but people may remember it. Turning it back on only affects future pulls.
        </p>
        {eligible && (
          <LineButton
            icon={<CircleDot />}
            title="New pull indicator"
            detail="Show a dot on You when someone pulls me."
            end={<span aria-hidden className="nf-pull-switch" />}
            disabled={saving}
            pressed={summary.indicator}
            onClick={() => change("indicator")}
          />
        )}
        <p role="status" className="text-meta text-mint">
          {note}
        </p>
      </section>
      {eligible && <PullDevice member={member} close={close} />}
    </div>
  );
}
