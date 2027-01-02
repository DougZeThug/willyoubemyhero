import { isMemberIdentity } from "./identity";

// A response can arrive after midnight, guest adoption or an account change.
// Keep the requested day with the answer, even on a same-day replay.
type Recap = {
  dealt: { day: string | null; actor?: string; sentOn?: string; carried?: boolean };
  identity: string | null;
  actor: string | null;
  dayKey: string;
  slots: readonly unknown[] | null;
  standCount: number;
  blocked: boolean;
};

export function communityRecapDay({
  dealt,
  identity,
  actor,
  dayKey,
  slots,
  standCount,
  blocked,
}: Recap) {
  if (blocked || !standCount || slots?.length !== standCount) return null;
  if (!identity || !isMemberIdentity(identity) || actor !== identity || dealt.actor !== identity)
    return null;
  if (dealt.carried !== false || dealt.sentOn !== dayKey || dealt.day !== dayKey) return null;
  return dealt.day;
}
