import { useEffect, useState } from "react";
import { toast } from "sonner";
import { hasLiveGyro, requestGyroAccess, setTiltWanted, useTiltWanted } from "@/lib/gyro";

/**
 * Whether the card on this screen should lean with the phone, and the switch for it.
 *
 * Restored from the device preference set on /you rather than starting flat every
 * time — but only once a real reading proves the grant is still live. The
 * preference says what the person wants; it cannot say whether iOS still allows
 * it, and a grant does not survive a browsing session there. Trusting the
 * preference alone lit the chip over a card that never moved, which is the failure
 * gyro.ts was written to end. When the grant has lapsed this leaves tilt off, and
 * `toggle` asks properly, from a tap.
 *
 * The first frame is flat either way, which is the right order: the other one is a
 * card that leans and then snaps back.
 *
 * `active` is false while something else has the screen. Coming back checks again,
 * so a grant given over there is picked up here.
 */
export function useCardGyro(active = true) {
  const wanted = useTiltWanted();
  const [gyro, setGyro] = useState(false);
  useEffect(() => {
    if (!wanted || !active) {
      setGyro(false);
      return undefined;
    }
    let watching = true;
    const check = async () => {
      const live = await hasLiveGyro();
      if (watching && live) setGyro(true);
    };
    check().catch(() => undefined);
    return () => {
      watching = false;
    };
  }, [wanted, active]);

  /**
   * Must be called from a tap: that is the gesture iOS requires. This and the /you
   * switch are the same setting, so it writes the preference through rather than
   * holding a second opinion of it. Turning it off needs no permission, so it
   * never asks for one.
   */
  async function toggle() {
    if (gyro) {
      setGyro(false);
      setTiltWanted(false);
      return;
    }
    const access = await requestGyroAccess();
    if (access !== "granted") {
      // Told apart, because they are different problems with different answers.
      // The chip used to light on a desktop browser and nothing moved, with no
      // message at all.
      toast.error(
        access === "denied"
          ? "Motion access denied"
          : "This device has no motion sensor — try it on a phone.",
      );
      return;
    }
    setGyro(true);
    setTiltWanted(true);
  }

  return { gyro, toggle };
}
