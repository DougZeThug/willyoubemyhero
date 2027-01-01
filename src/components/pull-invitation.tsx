import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { X } from "lucide-react";
import { stillReading, usePullActivity } from "@/hooks/use-pull-activity";
import { takePullInvitation } from "@/lib/pull-activity.functions";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "./ui/drawer";
import { PullPreferences } from "./pull-preferences";

/** Only mounted after finishing a member pack. The server owns the once-per-person decision. */
export function PullInvitation() {
  const { member, summary } = usePullActivity();
  const claim = useServerFn(takePullInvitation);
  const recipient = useRef<string | null>(null);
  const requested = useRef(false);
  const [invited, invite] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (requested.current || !summary || summary.showName || !stillReading(member)) return;
    // A reconnect can resume this recap. An account switch cannot.
    if (recipient.current && recipient.current !== member) return;
    recipient.current = member;
    requested.current = true;
    claim()
      .then(({ show }) => {
        if (show && stillReading(member)) invite(member);
      })
      .catch(() => {
        // Wait for the next eligible read. The server still decides whether to show it.
        requested.current = false;
      });
  }, [member, summary, claim]);
  if (!member || invited !== member || !summary) return null;
  return (
    <div className="flex w-full max-w-[390px] items-center border-t border-line">
      <button
        type="button"
        className="min-h-[44px] flex-1 text-label font-bold text-mint"
        onClick={() => setOpen(true)}
      >
        Let people know it was you
      </button>
      <button
        type="button"
        aria-label="Dismiss suggestion"
        className="grid size-[44px] shrink-0 place-items-center"
        onClick={() => invite(null)}
      >
        <X aria-hidden size={18} />
      </button>
      <Drawer
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) invite(null);
        }}
      >
        <DrawerContent className="nf-pull-sheet max-h-[85dvh]">
          <InvitationHeader close={() => invite(null)} />
          <div className="overflow-y-auto overscroll-contain">
            <PullPreferences
              member={member}
              summary={summary}
              close={() => invite(null)}
              nameOnly
            />
          </div>
        </DrawerContent>
      </Drawer>
    </div>
  );
}

function InvitationHeader({ close }: { close: () => void }) {
  return (
    <DrawerHeader className="flex items-center justify-between">
      <DrawerTitle>Show my name</DrawerTitle>
      <DrawerDescription className="sr-only">
        Choose who sees your name on future pulls.
      </DrawerDescription>
      <button
        type="button"
        aria-label="Close"
        className="grid size-[44px] shrink-0 place-items-center"
        onClick={close}
      >
        <X aria-hidden />
      </button>
    </DrawerHeader>
  );
}
