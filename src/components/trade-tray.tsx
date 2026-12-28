import { useMemo } from "react";
import { Plus } from "lucide-react";
import { CardThumb } from "@/components/quote-panel";
import type { RosterCardLookup } from "@/components/trade-offer-card";
import { useTradeSpares } from "@/hooks/use-trades";
import { rarityRank } from "@/lib/card-rarity";
import { editionLabel } from "@/lib/card-edition";
import { secretTierStyle } from "@/lib/secret-rarity";
import type { TradeIntent } from "@/lib/trade-intent";
import { pickerItems, type Staged } from "@/lib/trade-staging";
import type { ImageUrlSet } from "@/lib/media";

/** More than this and the tray is a second binder; the builder has them all. */
const SHOWN = 6;

type Line = {
  key: string;
  name: string;
  url: ImageUrlSet | string | null;
  detail: string;
  /** Whether it is the only one they have. */
  last: boolean;
  intent: TradeIntent;
};

/**
 * Copies of one card are one line, and it names the copy the builder will put on the table.
 * That is the plainest (`spareForIntent`), and the list runs from the best one down.
 */
function linesOf(items: readonly Staged[], cardIds: Map<string, string>, lookup: RosterCardLookup) {
  const lines = new Map<string, Line & { copies: number }>();
  for (const { item } of items) {
    if (item.kind === "roster") {
      const key = item.eventParticipantId;
      const seen = lines.get(key);
      if (seen) {
        seen.copies += 1;
        seen.detail = editionLabel(item.edition) ?? "";
        continue;
      }
      const card = lookup(item.eventParticipantId);
      lines.set(key, {
        key,
        copies: 1,
        name: card.name,
        url: card.frontUrl,
        detail: editionLabel(item.edition) ?? "",
        last: false,
        intent: { side: "give", kind: "roster", eventParticipantId: item.eventParticipantId },
      });
      continue;
    }
    // Only a card with an id can be asked for by one; without it the name has to do.
    const cardId = cardIds.get(item.pullId) ?? "";
    const key = cardId || item.pullId;
    const seen = lines.get(key);
    if (seen) {
      seen.copies += 1;
      seen.detail = secretTierStyle(item.tier).label;
      continue;
    }
    lines.set(key, {
      key,
      copies: 1,
      name: item.name,
      url: item.artUrl,
      detail: item.lastCopy ? "Last copy" : secretTierStyle(item.tier).label,
      last: item.lastCopy,
      intent: { side: "give", kind: "secret", secretCardId: cardId, name: item.name },
    });
  }
  return [...lines.values()];
}

/**
 * What you could put on the table, beside the offers that are on it already.
 *
 * Quiet when there is nothing: the vault says how many of a card there are, and an empty
 * list here would only say it again.
 */
export function TradeTray({
  me,
  lookup,
  outOfSeason,
  onPick,
}: {
  me: string;
  lookup: RosterCardLookup;
  outOfSeason: boolean;
  onPick: (intent: TradeIntent) => void;
}) {
  const spares = useTradeSpares(me, me);
  const lines = useMemo(() => {
    const cardIds = new Map(
      (spares.data?.secrets ?? []).flatMap((s) => (s.cardId ? [[s.pullId, s.cardId]] : [])),
    );
    const items = pickerItems(spares.data, (id) => rarityRank(lookup(id).rarity.tier));
    // A real spare before anybody's only one.
    return linesOf(items, cardIds, lookup).sort((a, b) => Number(a.last) - Number(b.last));
  }, [spares.data, lookup]);

  if (outOfSeason || lines.length === 0) return null;
  return (
    <aside aria-label="Your trade tray" className="min-w-0">
      <h2 className="nf-mark nf-rule text-paper">Your trade tray</h2>
      <ul>
        {lines.slice(0, SHOWN).map((line) => (
          <li key={line.key}>
            <button
              type="button"
              className="nf-line"
              aria-label={`Offer ${line.name}${line.last ? ", your last copy" : ""}`}
              onClick={() => onPick(line.intent)}
            >
              <CardThumb url={line.url} name={line.name} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">{line.name}</span>
                <span className="block text-meta text-muted-foreground">
                  {/* Copies and not spares: of a player's card one always stays behind. */}
                  {line.copies} {line.copies === 1 ? "copy" : "copies"}
                  {line.detail && ` · ${line.detail}`}
                </span>
              </span>
              <Plus aria-hidden className="h-5 w-5 text-mint" />
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-meta text-muted-foreground">
        {lines.length > SHOWN && `And ${lines.length - SHOWN} more when you make an offer. `}
        Player cards: you always keep one. Secrets: even your last copy can go. The finish travels
        with the card.
      </p>
    </aside>
  );
}
