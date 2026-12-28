import { useCallback } from "react";
import { toast } from "sonner";
import { useCardSfx, useHaptics } from "@/lib/card-sfx";
import { requestGyroAccess, setTiltWanted, useTiltWanted } from "@/lib/gyro";
import { useAllNotes } from "@/lib/edition-notes";
import { useMotionOff } from "@/lib/motion-pref";
import { cn } from "@/lib/utils";

/**
 * How loud, how jumpy and how still this handset is.
 *
 * One list in two places, the menu and your own page, because "wherever you last saw it"
 * is not a place for a setting you change once and then want to find again.
 */
export function DeviceSettings({ className }: { className?: string }) {
  return (
    <div className={cn("divide-y divide-line", className)}>
      <SoundRow />
      <HapticsRow />
      <TiltRow />
      <MotionRow />
      <NotesRow />
    </div>
  );
}

/**
 * One setting, as a row you can hit with a thumb.
 *
 * A row rather than a switch beside a label: a shadcn Switch is a 24px button,
 * and every button on this page is measured against the 44px floor by
 * e2e/smoke.spec.ts. Making the whole row the control clears it and gives the
 * setting a target the width of the phone.
 *
 * No `role="button"`: see the note on SoundToggle. `aria-pressed` carries the
 * state, and the drawn switch carries it for everybody else: the knob's side says
 * it as well as the colour does.
 */
function SettingRow({
  label,
  hint,
  on,
  onToggle,
}: {
  label: string;
  hint: string;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      className="flex min-h-14 w-full cursor-pointer items-center gap-3 py-3 text-left active:opacity-70"
    >
      <span className="min-w-0 flex-1">
        <span className="block font-bold tracking-tight">{label}</span>
        <span className="block text-label text-muted-foreground">{hint}</span>
      </span>
      <span
        aria-hidden
        className={cn(
          "h-[26px] w-[45px] shrink-0 rounded-full p-1 transition-colors duration-150",
          on ? "bg-mint" : "bg-border-strong",
        )}
      >
        <span
          className={cn(
            "block h-[18px] w-[18px] rounded-full transition-transform duration-200 ease-snap",
            on ? "translate-x-[19px] bg-ink" : "bg-white",
          )}
        />
      </span>
    </button>
  );
}

function SoundRow() {
  const sfx = useCardSfx();
  return (
    <SettingRow
      label="Sound"
      hint="Foil, paper, the chime on a good one and the introductions. Off until you turn it on."
      on={!sfx.muted}
      onToggle={sfx.toggle}
    />
  );
}

function HapticsRow() {
  const haptics = useHaptics();
  return (
    <SettingRow
      label="Haptics"
      hint="The tap the handset gives back, on phones that can."
      on={!haptics.off}
      onToggle={haptics.toggle}
    />
  );
}

function TiltRow() {
  const wanted = useTiltWanted();

  // The permission is asked for HERE, in the tap, because iOS only grants
  // orientation from a gesture — and this is the only gesture there is going to
  // be. Turning it off needs no permission, so it never asks.
  const toggle = useCallback(() => {
    if (wanted) {
      setTiltWanted(false);
      return;
    }
    void (async () => {
      const access = await requestGyroAccess();
      if (access === "granted") {
        setTiltWanted(true);
        return;
      }
      // The two failures are genuinely different and the fix for one is not the
      // fix for the other, so they are told apart — same wording the player
      // page's chip has used since tilt shipped.
      toast.error(
        access === "denied"
          ? "Motion access denied"
          : "This device has no motion sensor — try it on a phone.",
      );
    })();
  }, [wanted]);

  return (
    <SettingRow
      label="Tilt"
      hint="Lean the phone to catch the light on a card."
      on={wanted}
      onToggle={toggle}
    />
  );
}

/**
 * The way to every note on the phone, those under a card that has since been traded away and
 * those a guest left behind when they signed in included. Not there while there are none.
 */
function NotesRow() {
  const { count, eraseAll } = useAllNotes();
  if (count === 0) return null;
  return (
    <div className="flex min-h-14 items-center gap-3 py-3">
      <span className="min-w-0 flex-1">
        <span className="block font-bold tracking-tight">Edition notes</span>
        <span className="block text-label text-muted-foreground">
          {count === 1
            ? "1 on this phone"
            : `${count} on this phone, whoever's cards they are under`}
          .
        </span>
      </span>
      <button
        type="button"
        aria-label="Erase all edition notes on this phone"
        className="nf-turn -mr-2.5"
        onClick={() => {
          const undo = eraseAll();
          toast("Notes erased", {
            id: "edition-note",
            action: { label: "Undo", onClick: undo },
          });
        }}
      >
        Erase
      </button>
    </div>
  );
}

function MotionRow() {
  const motion = useMotionOff();
  return (
    <SettingRow
      label="Reduce motion"
      hint="Cards turn without the show. Your phone's own setting always counts."
      on={motion.off}
      onToggle={motion.toggle}
    />
  );
}
