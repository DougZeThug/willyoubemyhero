import { useCallback, useEffect, useMemo, useState } from "react";
import { usePackSignals } from "@/hooks/use-pack-signals";
import { loadPackState, type PackState } from "@/lib/card-collection";
import { usePackIdentity } from "@/lib/device-id";
import { rosterFavouriteId, secretFavouriteId } from "@/lib/vault-favourites";

/**
 * The cards of the last pack opened on this phone, by the ids the stage goes by, in the order
 * its receipt lists them. Null without one, or while one is still being turned over: what is
 * in it is the pack's to say first.
 */
export function useReceiptOrder(): readonly string[] | null {
  const identity = usePackIdentity();
  const [row, setRow] = useState<PackState | null>(null);
  const [nonce, setNonce] = useState(0);
  const reread = useCallback(() => setNonce((n) => n + 1), []);
  usePackSignals({ changedHere: reread, dealtElsewhere: reread });

  useEffect(() => {
    let cancelled = false;
    void loadPackState().then((next) => {
      if (!cancelled) setRow(next);
    });
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  return useMemo(() => {
    // The phone may have changed hands since. A row with no name on it is from before packs had
    // one, and counts for whoever is here, as it does on the pack's own screen.
    if (!row?.cards || !identity || (row.identity != null && row.identity !== identity))
      return null;
    if (row.revealed.length < row.cards.length) return null;
    return row.cards.map(({ kind, id }) =>
      kind === "roster" ? rosterFavouriteId(id) : secretFavouriteId(id),
    );
  }, [row, identity]);
}
