import {
  dustBalanceKey,
  invalidateCardsMoved,
  invalidateSpares,
  mySecretsKey,
  packStatusKey,
} from "@/lib/query-keys";
import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { millCardCopy, sellSecretCard } from "@/lib/dust.functions";
import { getTradeSpares } from "@/lib/trades.functions";
import type { DustFailure } from "@/lib/dust-rows";
import type { PackSlot } from "@/lib/pack";
import type { AgreedSale } from "@/lib/agreed-sale";
import { dealtCopy, type HeldCopy } from "@/lib/pack-now";
import { millValue } from "@/lib/dust";
import { editionStyle, toEdition, type Edition } from "@/lib/card-edition";

/**
 * What the pack screen hears back: the dust it got, or one line to show inline.
 *
 * `remaining` is the copies of the card left in the vault, counted off the list read
 * for this very sale, so it is right whatever happened since the deal. A roster
 * card's only; a secret's receipt comes from the secrets query.
 */
export type PackSellResult =
  { ok: true; awarded: number; remaining?: number } | { ok: false; message: string };

/**
 * Said beside the button, never as a toast — the pack summary does not toast.
 * "Already gone" covers the replayed pack: open_pack hands back the same slots
 * all day, so a copy sold or traded an hour ago still has its "Sell for" here.
 */
const REFUSALS: Partial<Record<DustFailure, string>> = {
  not_yours: "Already gone — it left your vault",
  not_found: "Already gone — it left your vault",
  last_copy: "That's your last one",
  staked: "It's on an offer or up for sale",
  disabled: "Dust is switched off",
  changed: "Not sold. Your copies just changed",
  // Only a server from before 20260930120000 says this; read as a rule, not a fault.
  too_fresh: "Today's pull can be dusted from tomorrow",
};
const FALLBACK = "Couldn't sell it — try again";
const REROLLED = "Its finish has changed — sell it from the Shop";

/**
 * Selling a card straight off the pack screen.
 *
 * The same two RPCs the dust shop calls, so every rule — ownership, the spare
 * rule, staked copies, the dust switch — is still Postgres's, under the
 * participant lock. What this adds is WHICH row:
 *
 * - A secret sells the very pull the pack dealt, by the `pullId` open_pack
 *   stored on the slot. It pays by that row's tier, which is the level on the
 *   card and the number the button quoted.
 * - A roster slot carries no copy id (open_pack mints through record_card_pulls
 *   and keeps only the finish), so this asks for the member's copies at the moment
 *   of the tap and burns the one pulled on the pack's own day — the one this pack
 *   minted, and there is only ever one per card per day. The pack's day and not
 *   "today": the receipt of one opened at 11:58 is still up at midnight, and a copy
 *   dealt since is another one. Nor "any copy at this finish":
 *   the sold-receipts live in the route's state and a reload loses them, so a
 *   replayed slot would otherwise burn an older copy for every reload and
 *   confirm. Gone, it answers "already gone"; re-rolled since, it refuses too,
 *   because the button is quoting a finish that copy no longer has.
 * - Another copy of the card, where somebody set the two side by side and chose the older one:
 *   that row by its own id, and only while it is the finish and the price they were shown.
 *
 * And on WHICH TERMS: what the question said goes along, and the sale is refused as `changed` when
 * another phone was quicker. See sellAsAgreed in dust.functions.ts.
 *
 * A plain async call rather than useMutation, the useMilestoneClaim pattern: the
 * summary owns its pending state per dialog, and one hook serves three slots.
 */
export function usePackSell(
  actor: string | null,
  participantId: string | null | undefined,
  eventId: string | null | undefined,
) {
  const qc = useQueryClient();
  const millFn = useServerFn(millCardCopy);
  const sellFn = useServerFn(sellSecretCard);
  const sparesFn = useServerFn(getTradeSpares);

  /** The balance from the answer, and everything a copy leaving the vault moves. */
  const settle = useCallback(
    (balance: number) => {
      if (!participantId) return;
      qc.setQueryData(dustBalanceKey(participantId), { balance });
      void invalidateCardsMoved(qc, { eventId, participantId, actor });
      void qc.invalidateQueries({ queryKey: packStatusKey(actor) });
    },
    [qc, actor, participantId, eventId],
  );

  return useCallback(
    async (
      slot: PackSlot,
      edition: Edition | null,
      /** The league day the pack was dealt on. */
      day: string | null,
      /** What they were told: what goes, what it brings and what stays. The server holds it to that. */
      agreed: AgreedSale,
      /** The other copy they chose instead, as it was shown to them. */
      other?: Pick<HeldCopy, "id" | "finish" | "value">,
    ): Promise<PackSellResult> => {
      if (!participantId) return { ok: false, message: FALLBACK };
      /** The receipt still offered it, so what it goes by is out of date. */
      const refuse = (message: string): PackSellResult => {
        void invalidateSpares(qc, participantId);
        void qc.invalidateQueries({ queryKey: mySecretsKey(actor) });
        return { ok: false, message };
      };
      try {
        if (slot.kind === "secret") {
          const secretPullId = other?.id ?? slot.pullId;
          if (!secretPullId) return { ok: false, message: FALLBACK };
          const res = await sellFn({ data: { secretPullId, agreed } });
          if (!res.ok) return refuse(REFUSALS[res.reason] ?? FALLBACK);
          settle(res.balance);
          return { ok: true, awarded: res.awarded };
        }

        if (edition == null) return { ok: false, message: FALLBACK };
        const spares = await sparesFn({ data: { participantId } });
        // `ownedRoster`, not `roster`: that one lists only cards held twice or more,
        // so the day's pull vanishes from it the moment it is the member's only copy
        // and "Already gone" would be said of a card that is still in the vault. Found
        // here, a lone copy goes on to the RPC, which answers `last_copy` itself.
        const copy = other
          ? spares.ownedRoster.find((c) => c.copyId === other.id)
          : dealtCopy(spares.ownedRoster, slot, day);
        if (!copy) return refuse(REFUSALS.not_yours ?? FALLBACK);
        const same = other
          ? editionStyle(toEdition(copy.edition)).label === other.finish &&
            millValue(toEdition(copy.edition), copy.assertedBy) === other.value
          : copy.edition === edition && copy.assertedBy === "server";
        if (!same) return refuse(REROLLED);
        const res = await millFn({ data: { cardCopyId: copy.copyId, agreed } });
        if (!res.ok) return refuse(REFUSALS[res.reason] ?? FALLBACK);
        settle(res.balance);
        const held = spares.ownedRoster.filter((c) => c.eventParticipantId === slot.id).length;
        return { ok: true, awarded: res.awarded, remaining: Math.max(0, held - 1) };
      } catch {
        return { ok: false, message: FALLBACK };
      }
    },
    [qc, actor, participantId, sellFn, sparesFn, millFn, settle],
  );
}
