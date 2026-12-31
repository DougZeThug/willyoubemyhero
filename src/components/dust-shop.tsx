import { collectionTrophiesKey, invalidateSpares, mySecretsKey } from "@/lib/query-keys";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { editionStyle, toEdition } from "@/lib/card-edition";
import {
  DUST_PRICES,
  MILL_LADDER,
  MILL_CLIENT_FLAT,
  millValue,
  SECRET_SELL_LADDER,
  secretSellValue,
} from "@/lib/dust";
import { secretTierStyle } from "@/lib/secret-rarity";
import { buyBonusSecretPull } from "@/lib/dust.functions";
import { getMySecrets } from "@/lib/secret-cards.functions";
import { BoughtPullReveal } from "@/components/bought-pull-reveal";
import { LevelPips } from "@/components/level-pips";
import { ChevronDown, ChevronRight, Dices, Flame, Gem, Gift } from "lucide-react";
import { ListError } from "@/components/list-error";
import { CardThumb, MarketSheet, QuotePanel } from "@/components/quote-panel";
import { SellSecretTerms } from "@/components/sell-secret-terms";
import type { RosterCardLookup } from "@/components/trade-offer-card";
import type { HeldOf } from "@/hooks/use-held";
import type { KnownAs } from "@/hooks/use-known-as";
import { settleDustMutation, useDustSpares } from "@/hooks/use-dust-cache";
import { cardAudio, cue } from "@/lib/card-sfx";
import {
  FRESH_LOOK,
  SpareList,
  type SpareCopy,
  type SpareListProps,
} from "@/components/spare-list";
import { PresentationMode } from "@/components/presentation-mode";
import { offlineReason, useIsOnline } from "@/hooks/use-online";
import { useOverdue } from "@/hooks/use-overdue";
import { cardKeyOf, copyTerms, houseRefuses, sameTerms, type CopyTerms } from "@/lib/spare-titles";
import { spendId, spendLanded } from "@/lib/spend-id";
import type { OwnedSecret } from "@/lib/secret-cards";
import { memberIdentityOrNull } from "@/lib/identity";
import type { ImageUrlSet } from "@/lib/media";
import type { RosterSpare, SecretSpare } from "@/lib/trades";
import { agreedFrom, type AgreedSale } from "@/lib/agreed-sale";
import { millCardCopy, rerollCopyEdition, sellSecretCard } from "@/lib/dust.functions";
import { counted } from "@/lib/trade-staging";

/**
 * A server from before 20260930120000 refuses today's pull with `too_fresh`.
 * Nothing newer returns it, but a phone can be ahead of the database it talks
 * to, and "Could not burn that one" reads like a bug rather than a rule.
 */
const TOO_FRESH = "Today's pull can be dusted from tomorrow";
const STAKED = "That one is on an open offer or up for sale";

const BUY_REFUSALS: Record<string, string> = {
  insufficient: `Not enough dust yet — a pull is ${DUST_PRICES.bonusPull}`,
};
const MILL_REFUSALS: Record<string, string> = {
  last_copy: "That is your only copy",
  staked: STAKED,
  too_fresh: TOO_FRESH,
  changed: "Not burned. Your copies just changed",
};
const SELL_REFUSALS: Record<string, string> = {
  staked: STAKED,
  too_fresh: TOO_FRESH,
  // Said by this app and not by the server: see `sell`.
  told: "Not sold. Your copies just changed",
  // And this by the server, when another phone was quicker than that look.
  changed: "Not sold. Your copies just changed",
};
const REROLL_REFUSALS: Record<string, string> = {
  insufficient: `Not enough dust — a re-roll is ${DUST_PRICES.reroll}`,
  staked: STAKED,
};

type Counter = "bonus" | "burn" | "sell" | "roll";

/** The card whose terms are being read, at the counter it was picked from. */
type Picked = { at: "burn" | "roll"; copy: RosterSpare } | { at: "sell"; copy: SecretSpare };

/** A copy as the counter it lies on sees it. */
type DeskCopy = SpareCopy & { worth: number; pick: Picked };

function onTheDesk(copy: RosterSpare, at: "burn" | "roll"): DeskCopy {
  const worth = millValue(copy.edition, copy.assertedBy);
  return {
    key: copy.copyId,
    item: {
      kind: "roster",
      copyId: copy.copyId,
      eventParticipantId: copy.eventParticipantId,
      edition: toEdition(copy.edition),
    },
    // A finish from before the server decided them. It pays the flat rate.
    note: copy.assertedBy !== "server" && <span>unsettled</span>,
    taken: houseRefuses(copy),
    committed: copy.committed,
    worth,
    moves: at === "burn" ? `+${worth}` : `${DUST_PRICES.reroll}`,
    pick: { at, copy },
  };
}

function secretOnDesk(copy: SecretSpare): DeskCopy {
  const worth = secretSellValue(copy.tier);
  return {
    key: copy.pullId,
    item: { kind: "secret", ...copy },
    taken: houseRefuses(copy),
    committed: copy.committed,
    worth,
    moves: `+${worth}`,
    pick: { at: "sell", copy },
  };
}

/**
 * The card that can pay the most at the top of the thumb, and of one card the plainest copy
 * first: that is the one most people let go of, and none of these can be taken back.
 */
function bestCardFirst(
  copies: DeskCopy[],
  nameFor: (eventParticipantId: string) => string,
): DeskCopy[] {
  const best = new Map<string, number>();
  for (const { item, worth, taken } of copies) {
    // What can't be sold pays nothing, so a card with no copy free goes to the end.
    if (!taken) best.set(cardKeyOf(item), Math.max(best.get(cardKeyOf(item)) ?? 0, worth));
  }
  const name = ({ item }: DeskCopy) =>
    item.kind === "roster" ? nameFor(item.eventParticipantId) : item.name;
  return copies.sort(
    (a, b) =>
      (best.get(cardKeyOf(b.item)) ?? 0) - (best.get(cardKeyOf(a.item)) ?? 0) ||
      name(a).localeCompare(name(b)) ||
      cardKeyOf(a.item).localeCompare(cardKeyOf(b.item)) ||
      a.worth - b.worth ||
      a.key.localeCompare(b.key),
  );
}

const byNameOnly: KnownAs = () => [];

/**
 * What dust buys, and what it is made of.
 *
 * Four counters and a price table: a bonus pull, the mill, the secret counter, and a
 * re-roll. Each counter is one line saying what it does and what it moves; behind it is the
 * list of cards it takes, and behind a card the terms, because none of the four can be
 * taken back. They used to be four long lists down one page, with a button on every row
 * that did it at once.
 *
 * Still a prop-driven panel rather than the route itself. Everything below is
 * cache bookkeeping whose keys are spelled somewhere else, and getting one wrong
 * fails silently — the mutation succeeds, the toast fires, and the screen keeps
 * showing the old world. dust-shop.test.tsx pins every one of those keys, and it
 * can only do that against something that takes its data as arguments.
 *
 * NO TOTAL CROSSES THE WIRE HERE, the same rule the rest of the app keeps. The
 * prices are constants this bundle already holds, and the balance is the only
 * number fetched — nothing says how big the secret set is or what anybody else
 * has got.
 */
export function DustShopPanel({
  balance,
  participantId,
  eventId,
  nameFor,
  lookup,
  heldOf,
  knownAs = byNameOnly,
  backUrl = null,
  earning = false,
}: {
  balance: number | undefined;
  participantId: string | null | undefined;
  eventId: string | null | undefined;
  /** `event_participants.id` → the name on the card. */
  nameFor: (eventParticipantId: string) => string;
  /** The same id → the picture on the card. */
  lookup: RosterCardLookup;
  /** How many of a card are in the vault, for the "3 → 2" on the terms. */
  heldOf?: HeldOf;
  /** Who and what a card can be searched for by, besides its name. */
  knownAs?: KnownAs;
  /**
   * The event's universal card back, for the reveal a purchase ends on. Taken as
   * a prop rather than fetched: the route already holds it, and secrets carry no
   * back of their own — without it the turn lands on a text placeholder.
   */
  backUrl?: ImageUrlSet | string | null;
  /** Sent here by a price that was too high: what pays is what they came for. */
  earning?: boolean;
}) {
  const qc = useQueryClient();
  const ids = { participantId, eventId };
  const pays = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!earning) return;
    // In the second frame: in the first one an iPhone puts the page back where it was before the
    // sheet with that price was opened.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const row = pays.current;
        if (!row) return;
        row.focus({ preventScroll: true });
        row.scrollIntoView({ block: "nearest" });
        // In large letters it can be higher than the room between the two bars, and it is read
        // from the top.
        if (row.getBoundingClientRect().top < parseFloat(getComputedStyle(row).scrollMarginTop))
          row.scrollIntoView({ block: "start" });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [earning]);
  const actor = memberIdentityOrNull(participantId);
  /** The counter that is open, and the card on it. */
  const [counter, setCounter] = useState<Counter | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  /** Where in that counter's list somebody was, for when they pick another. */
  const [look, setLook] = useState(FRESH_LOOK);
  /** What a re-roll came to, shown where the terms were. */
  const [rolled, setRolled] = useState<{ copy: RosterSpare; from: string; to: string } | null>(
    null,
  );
  const buyFn = useServerFn(buyBonusSecretPull);
  const mySecretsFn = useServerFn(getMySecrets);
  /**
   * The card a purchase just bought, held until it has been looked at.
   *
   * A 150-dust pull used to close on "check your secrets", which meant going
   * hunting through the vault to work out which card was new. It is the only way
   * of getting a secret that never showed you one.
   */
  const [bought, setBought] = useState<{ card: OwnedSecret; duplicate: boolean } | null>(null);
  /** A completed set celebrates AFTER the card, never behind it. */
  const [trophyPending, setTrophyPending] = useState(false);
  // One id per purchase, held until it lands: see spend-id.ts. Buying twice still works,
  // because the next press after a pull that landed goes out under a new one.
  const pullSpend = `pull:${participantId}`;
  const rollSpend = (copyId: string) => `roll:${participantId}:${copyId}`;

  const buy = useMutation({
    mutationFn: () => buyFn({ data: { requestId: spendId(pullSpend) } }),
    onSuccess: (res) => {
      if (!res.ok) {
        toast(BUY_REFUSALS[res.reason] ?? "Nothing left in the pool right now");
        return;
      }
      // The balance comes back on the response, so it is written straight in
      // rather than refetched — dust_ledger is not published to realtime and a
      // round trip here would show a stale number behind the ceremony.
      settleDustMutation(qc, ids, res.balance, { secrets: true });
      setCounter(null);
      // A bought pull is a real pull: buy_bonus_secret_pull delegates to
      // pull_bonus_secret_card, which mints the row and awards the trophy. Buying
      // the card that finishes a set is the best moment this feature has, so the
      // shelf should not wait on a realtime event to notice.
      const completed = Boolean(res.pull.completedCollection);
      setTrophyPending(completed);
      spendLanded(pullSpend);

      // The purchase names the card it bought but not its face, so the shelf is
      // asked once, directly, and the answer is written into the cache the vault
      // reads. The trophy waits for the reveal to close: two ceremonies at once
      // is one ceremony nobody sees.
      const cardId = res.pull.cardId;
      void (async () => {
        try {
          const fresh = await mySecretsFn();
          qc.setQueryData(mySecretsKey(actor), fresh);
          const card = fresh.cards.find((c) => c.id === cardId) ?? null;
          if (card) {
            setBought({ card, duplicate: Boolean(res.pull.duplicate) });
            return;
          }
          throw new Error("card missing from the shelf");
        } catch {
          // Offline mid-purchase, or a shelf that came back without it. The card
          // is minted either way, so this falls back rather than getting stuck.
          if (completed) {
            void qc.invalidateQueries({ queryKey: collectionTrophiesKey() });
            setTrophyPending(false);
          }
          toast("Pull bought — check your secrets");
        }
      })();
    },
    onError: () => toast("Could not buy that just now"),
  });

  const spares = useDustSpares(participantId);
  // The list this copy was picked from is behind: another phone put it up for sale, or promised it.
  const refused = () => void invalidateSpares(qc, participantId);

  const burnable = useMemo(
    () =>
      bestCardFirst(
        (spares.data?.roster ?? []).map((copy) => onTheDesk(copy, "burn")),
        nameFor,
      ),
    [spares.data, nameFor],
  );

  const millFn = useServerFn(millCardCopy);
  const mill = useMutation({
    // The name rides along in the variables: the spares list is invalidated the
    // moment the copy goes, so looking it up in onSuccess would race the refetch.
    mutationFn: ({
      cardCopyId,
      agreed,
    }: {
      cardCopyId: string;
      name: string;
      agreed: AgreedSale;
    }) => millFn({ data: { cardCopyId, agreed } }),
    onSuccess: (res, v) => {
      if (!res.ok) {
        toast(MILL_REFUSALS[res.reason] ?? "Could not burn that one");
        // The terms on the counter are the ones that are out of date, so it is picked afresh.
        if (res.reason === "changed") setPicked(null);
        refused();
        return;
      }
      settleDustMutation(qc, ids, res.balance, { stats: true });
      // Back to the list: whoever burns one spare usually has another.
      setPicked(null);
      cue("stamp");
      toast(`Burned ${v.name} · +${res.awarded} dust`);
    },
    onError: () => toast("Could not burn that one"),
  });

  // `secrets` is already exactly the right subset: every copy you hold, today's pull included,
  // which is precisely what sell_secret_card accepts. So this needs no query of its own.
  const sellable = useMemo(
    () => bestCardFirst((spares.data?.secrets ?? []).map(secretOnDesk), nameFor),
    [spares.data, nameFor],
  );

  const sellFn = useServerFn(sellSecretCard);
  const sell = useMutation({
    mutationFn: async ({
      read,
      agreed,
    }: {
      read: CopyTerms<DeskCopy>;
      agreed: AgreedSale;
      name: string;
    }) => {
      // The server takes somebody's only secret without a word, and nothing tells this phone what
      // another one sold: what was read is held against a fresh answer first. All of it, because
      // whoever lets a copy go for the one that stays has to know that it still does, and that it
      // isn't up for sale by now. That narrows the gap, and the server closes it: it is told what
      // was read as well, and holds the sale to it.
      const { data, isError } = await spares.refetch();
      const now = copyTerms((data?.secrets ?? []).map(secretOnDesk), read.copy);
      if (isError || !now || now.copy.taken || !sameTerms(now, read))
        return { ok: false as const, reason: "told" as const };
      return sellFn({ data: { secretPullId: read.copy.key, agreed } });
    },
    onSuccess: (res, v) => {
      if (!res.ok) {
        // Its terms have the new answer by now and say themselves what is in the way.
        const reading = picked?.at === "sell" && picked.copy.pullId === v.read.copy.key;
        if (res.reason === "told" && reading) return;
        toast(SELL_REFUSALS[res.reason] ?? "Could not sell that one");
        refused();
        return;
      }
      settleDustMutation(qc, ids, res.balance, { secrets: true });
      setPicked(null);
      cue("stamp");
      toast(`Sold ${v.name} · +${res.awarded} dust`);
    },
    onError: () => toast("Could not sell that one"),
  });

  // Every copy, not just the spares: reroll_copy_edition has no spare rule, and a
  // card you hold once is the one most worth settling. Unsettled finishes lead,
  // because that is what the section is for.
  const rerollable = useMemo(
    () =>
      [...(spares.data?.ownedRoster ?? [])]
        .sort(
          (a, b) =>
            Number(a.assertedBy === "server") - Number(b.assertedBy === "server") ||
            nameFor(a.eventParticipantId).localeCompare(nameFor(b.eventParticipantId)),
        )
        .map((copy) => onTheDesk(copy, "roll")),
    [spares.data, nameFor],
  );

  const rerollFn = useServerFn(rerollCopyEdition);
  // One id per roll, same rule as the purchase: the RPC answers a repeat with the
  // roll it already sold rather than charging twice for it.
  const reroll = useMutation({
    mutationFn: ({ copyId }: RosterSpare) =>
      rerollFn({ data: { cardCopyId: copyId, requestId: spendId(rollSpend(copyId)) } }),
    onSuccess: (res, copy) => {
      if (!res.ok) {
        toast(REROLL_REFUSALS[res.reason] ?? "Could not re-roll that one");
        refused();
        return;
      }
      settleDustMutation(qc, ids, res.balance, { stats: true });
      // A fresh id, so the next tap on this card is a new gamble rather than a
      // replay of the one just paid for.
      spendLanded(rollSpend(copy.copyId));
      // Both ends, because it can go down — saying only the new one would read as
      // a win every time.
      setPicked(null);
      setRolled({ copy, from: res.from, to: res.to });
    },
    onError: () => toast("Could not re-roll that one"),
  });

  const canAfford = (balance ?? 0) >= DUST_PRICES.bonusPull;
  const canReroll = (balance ?? 0) >= DUST_PRICES.reroll;
  // Every button in this panel spends dust against a server. Offline they can
  // only fail, and a burn that looks like it went through is the worst of the
  // three ways this could read.
  const offline = !useIsOnline();

  const busy = buy.isPending || mill.isPending || sell.isPending || reroll.isPending;

  const overdue = useOverdue(busy);

  function close() {
    // Not while something is in the air: closing then would hide whether it went through.
    if (busy && !overdue) return;
    setCounter(null);
    setPicked(null);
    setRolled(null);
  }

  const finishOf = (copy: RosterSpare) => {
    const style = editionStyle(toEdition(copy.edition));
    return (
      <span className="flex flex-wrap items-center gap-x-1.5 text-meta text-muted-foreground">
        {style.label && <span style={{ color: style.accent }}>{style.label}</span>}
        {/* A finish from before the server decided them. It pays the flat rate. */}
        {copy.assertedBy !== "server" && <span>unsettled</span>}
      </span>
    );
  };
  const rosterFace = (copy: RosterSpare) => ({
    name: nameFor(copy.eventParticipantId),
    url: lookup(copy.eventParticipantId).frontUrl,
  });

  /** One counter's cards, or why there are none. */
  function list(
    copies: DeskCopy[],
    { empty, what, ...rest }: { empty: string; what: string } & Partial<SpareListProps<DeskCopy>>,
  ) {
    if (spares.isError) return <ListError what={what} onRetry={() => void spares.refetch()} />;
    if (!counted(spares))
      return <p className="text-meta text-muted-foreground">Counting your cards…</p>;
    if (copies.length === 0) return <p className="text-meta text-muted-foreground">{empty}</p>;
    return (
      <SpareList
        copies={copies}
        faceOf={(item) =>
          item.kind === "roster"
            ? { name: nameFor(item.eventParticipantId), url: lookup(item.eventParticipantId).frontUrl } // prettier-ignore
            : { name: item.name, url: item.artUrl }
        }
        knownAs={knownAs}
        look={look}
        onLook={setLook}
        onPick={(copy) => setPicked(copy.pick)}
        {...rest}
      />
    );
  }
  const upTo = (copies: readonly DeskCopy[]) => (
    <>
      <span className="block text-xs text-muted-foreground">up to</span>+
      {Math.max(...copies.map((c) => c.worth))}
    </>
  );

  const confirmButton = (label: string, waiting: string, onClick: () => void, able = true) => (
    <button
      type="button"
      className="nf-btn w-full"
      disabled={!able || busy || offline}
      {...offlineReason(offline)}
      onClick={onClick}
    >
      {busy ? waiting : label}
    </button>
  );
  const backButton = (
    <button
      type="button"
      className="nf-btn nf-btn-ghost w-full"
      disabled={busy}
      onClick={() => setPicked(null)}
    >
      Pick another
    </button>
  );
  const shortOf = (price: number) =>
    balance != null && balance < price
      ? `${(price - balance).toLocaleString()} more dust to go.`
      : null;

  /** What is on the counter: a card's terms, or the cards it takes. */
  function onCounter() {
    if (rolled) {
      const face = rosterFace(rolled.copy);
      return (
        <div className="grid justify-items-center gap-1 pb-1 text-center" role="status">
          <CardThumb {...face} className="mb-3 w-36 -rotate-3 rounded-[9px] shadow-xl" />
          <p className="font-bold">{face.name}</p>
          {/* Both ends, because it can go down: saying only the new one would read as a
              win every time. */}
          <p className="nf-heading text-section">
            <span className="text-muted-foreground">
              {editionStyle(toEdition(rolled.from)).label}
            </span>{" "}
            <span aria-hidden>→</span> <span className="sr-only">became</span>{" "}
            <span style={{ color: editionStyle(toEdition(rolled.to)).accent }}>
              {editionStyle(toEdition(rolled.to)).label}
            </span>
          </p>
          <button type="button" className="nf-btn mt-4 w-full" onClick={() => setRolled(null)}>
            Done
          </button>
        </div>
      );
    }
    if (counter === "bonus") {
      return (
        <QuotePanel
          balance={balance}
          change={-DUST_PRICES.bonusPull}
          note="One surprise from the secret sets. It can be one you already have, and it doesn't touch your free pull."
        >
          {shortOf(DUST_PRICES.bonusPull) && (
            <p className="text-meta text-muted-foreground">{shortOf(DUST_PRICES.bonusPull)}</p>
          )}
          {confirmButton(
            `Buy for ${DUST_PRICES.bonusPull} dust`,
            "Pulling…",
            () => {
              // In the tap, before the server is asked: the card may come with a film, and
              // an iPhone only lets sound begin from a tap.
              cardAudio();
              buy.mutate();
            },
            canAfford,
          )}
        </QuotePanel>
      );
    }
    if (picked?.at === "sell") {
      const { copy } = picked;
      const terms = copyTerms(sellable, secretOnDesk(copy));
      return (
        <SellSecretTerms
          copy={copy}
          terms={terms}
          unread={spares.isError}
          balance={balance}
          selling={sell.isPending}
          busy={busy || (spares.isError && spares.isFetching)}
          offline={offline}
          onSell={() =>
            terms &&
            sell.mutate({
              read: terms,
              agreed: agreedFrom(sellable, terms.copy, terms.copy.worth),
              name: copy.name,
            })
          }
          onRetry={() => void spares.refetch()}
          onBack={() => setPicked(null)}
        />
      );
    }
    if (picked) {
      const { at, copy } = picked;
      const face = rosterFace(copy);
      if (at === "roll") {
        return (
          <QuotePanel
            card={{ ...face, detail: finishOf(copy) }}
            balance={balance}
            change={-DUST_PRICES.reroll}
            note="The new finish replaces this one, and it can go down."
          >
            {confirmButton(
              `Re-roll for ${DUST_PRICES.reroll} dust`,
              "Rolling…",
              () => reroll.mutate(copy),
              canReroll,
            )}
            {backButton}
          </QuotePanel>
        );
      }
      const worth = millValue(copy.edition, copy.assertedBy);
      const now =
        heldOf?.({
          kind: "roster",
          copyId: copy.copyId,
          eventParticipantId: copy.eventParticipantId,
          edition: toEdition(copy.edition),
        }) ?? null;
      return (
        <QuotePanel
          card={{ ...face, detail: finishOf(copy) }}
          balance={balance}
          change={worth}
          held={
            now
              ? { now, after: now - 1, keeps: copyTerms(burnable, onTheDesk(copy, "burn"))?.keeps }
              : null
          }
          note="Burning destroys this copy."
        >
          {confirmButton(`Burn for ${worth} dust`, "Burning…", () =>
            mill.mutate({
              cardCopyId: copy.copyId,
              agreed: agreedFrom(burnable, onTheDesk(copy, "burn"), worth),
              name: face.name,
            }),
          )}
          {backButton}
        </QuotePanel>
      );
    }
    if (counter === "burn") {
      return list(burnable, {
        what: "your spares",
        empty: "No spares yet.",
        // None of these is anybody's last: the server lists no player card that is held once.
        once: "You always keep one.",
        titleMoves: upTo,
      });
    }
    if (counter === "sell") {
      return list(sellable, {
        what: "your secrets",
        empty: "No secrets yet.",
        once: "The house takes your only copy of a secret too. It leaves your vault, and a sale cannot be taken back.", // prettier-ignore
        titleMoves: upTo,
      });
    }
    return (
      <>
        {/* A list of dead ends with no reason beside it reads as broken, not as short. */}
        {shortOf(DUST_PRICES.reroll) && (
          <p className="mb-2 text-meta text-muted-foreground">{shortOf(DUST_PRICES.reroll)}</p>
        )}
        {list(rerollable, {
          what: "your cards",
          empty: "No cards yet.",
          keeps: false,
          movesClass: "text-primary",
        })}
      </>
    );
  }

  /** The most a counter pays right now, or a dash with nothing to lay on it. */
  const best = (copies: readonly DeskCopy[]) => {
    const worth = copies.filter((c) => !c.taken).map((c) => c.worth);
    return worth.length > 0 ? `+${Math.max(...worth)}` : "—";
  };
  const counters: {
    key: Counter;
    icon: ReactNode;
    title: string;
    detail: string;
    /** What it moves: a price in gold, the most it pays in mint. */
    moves: string;
    pays: boolean;
  }[] = [
    {
      key: "bonus",
      icon: <Gift />,
      title: "Bonus secret pull",
      detail: "A surprise from the secret sets.",
      moves: `${DUST_PRICES.bonusPull}`,
      pays: false,
    },
    {
      key: "burn",
      icon: <Flame />,
      title: "Burn a spare",
      detail: "Player cards. You always keep one.",
      moves: best(burnable),
      pays: true,
    },
    {
      key: "sell",
      icon: <Gem />,
      title: "Sell a secret",
      detail: "Any copy, even your last.",
      moves: best(sellable),
      pays: true,
    },
    {
      key: "roll",
      icon: <Dices />,
      title: "Re-roll a finish",
      detail: "Any player card. It can go down.",
      moves: `${DUST_PRICES.reroll}`,
      pays: false,
    },
  ];
  const open = counters.find((c) => c.key === counter);
  const firstThatPays = counters.find((c) => c.pays);

  return (
    <div>
      <section aria-label="Dust desk">
        <ul>
          {counters.map((c) => (
            <li key={c.key}>
              <button
                ref={c === firstThatPays ? pays : undefined}
                type="button"
                // Clear of the bar over the page, for when it is scrolled to.
                className="nf-line scroll-mt-[calc(env(safe-area-inset-top)+max(44px,2rem)+1.75rem)] py-4"
                onClick={() => {
                  setCounter(c.key);
                  setLook(FRESH_LOOK);
                }}
              >
                <span aria-hidden className="nf-bullet">
                  {c.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold leading-tight">{c.title}</span>
                  <span className="mt-1 block text-meta text-muted-foreground">{c.detail}</span>
                </span>
                <span className={c.pays ? "nf-moves text-mint" : "nf-moves text-primary"}>
                  {c.pays && c.moves !== "—" && (
                    <span className="block text-right text-xs text-muted-foreground">up to</span>
                  )}
                  {c.moves}
                  {c.moves !== "—" && <span className="sr-only"> dust</span>}
                </span>
                <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      </section>

      <MarketSheet
        open={counter !== null}
        onClose={close}
        title={open?.title ?? ""}
        step={rolled ? "rolled" : picked ? "terms" : (counter ?? "")}
        description={open?.detail ?? ""}
      >
        {onCounter()}
      </MarketSheet>

      <section className="mt-6">
        {/* Reference, not an action: closed until asked for. The h2 lives inside the
            summary so the heading role (and the e2e's name lookup) survives. */}
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-mint [&::-webkit-details-marker]:hidden">
            <h2 className="text-sm font-semibold">Where dust comes from</h2>
            <ChevronDown
              aria-hidden
              className="h-4 w-4 transition-transform group-open:rotate-180"
            />
          </summary>
          {/* The one panel on this screen that is a table rather than a list of
            actions, and the only place the rarity ladder is written down
            anywhere in the app. */}
          {/* Two columns while both have room for their words, and one under the other after
            that: measured in the text's own size, so it holds for large type as well. */}
          <div className="nf-field mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-x-4 gap-y-3 p-4">
            {/* Two words stand in both, at two prices. */}
            <LadderColumn title="Roster finish">
              {MILL_LADDER.map(({ edition, value }) => (
                <li key={edition} className="flex items-center justify-between gap-2 text-meta">
                  <span style={{ color: editionStyle(edition).accent }}>
                    {editionStyle(edition).label}
                  </span>
                  <span className="font-mono">{value}</span>
                </li>
              ))}
            </LadderColumn>
            <LadderColumn title="Secret rarity">
              {SECRET_SELL_LADDER.map(({ tier, value }) => (
                <li
                  key={tier}
                  className="flex flex-wrap items-center justify-between gap-x-2 text-meta"
                >
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <LevelPips tier={tier} />
                    <span style={{ color: secretTierStyle(tier).accent }}>
                      {secretTierStyle(tier).label}
                    </span>
                  </span>
                  <span className="ml-auto font-mono">{value}</span>
                </li>
              ))}
            </LadderColumn>
          </div>
          <p className="mt-3 text-meta text-muted-foreground">
            Some older player cards, marked “unsettled”, burn for {MILL_CLIENT_FLAT} dust whatever
            their finish. A re-roll costs {DUST_PRICES.reroll} dust and sets a new finish, better or
            worse, which decides what it burns for.
          </p>
        </details>
      </section>

      {/* While the reveal owns the screen the nav behind it goes inert —
          otherwise Tab reaches straight through the overlay to the chrome. */}
      {bought && <PresentationMode active />}
      {bought && (
        <BoughtPullReveal
          card={bought.card}
          duplicate={bought.duplicate}
          universalBack={backUrl}
          onDone={() => {
            setBought(null);
            if (trophyPending) {
              void qc.invalidateQueries({ queryKey: collectionTrophiesKey() });
              setTrophyPending(false);
            }
          }}
        />
      )}
    </div>
  );
}

/** One column of what a card pays: what is being told apart, then each rung with its price. */
function LadderColumn({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div>
      <h3 id={id} className="mb-1 text-label font-semibold text-paper">
        {title}
      </h3>
      <ul aria-labelledby={id} className="space-y-1">
        {children}
      </ul>
    </div>
  );
}
