import type { ReactNode } from "react";
import { offlineReason } from "@/hooks/use-online";

/** What is known about the dust a price would be paid from. */
export type Purse = {
  balance: number | undefined;
  /** The last count of it failed. */
  failed?: boolean;
  asking?: boolean;
  onAgain?: () => void;
};

/**
 * What became of a purchase that no answer came back for, by looking at the shelf again:
 * still being looked up, could not be, still for sale, or gone from the shelf. Still for sale is
 * no proof that it failed: one that waits its turn on the server can land after this look.
 */
export type Unheard = "looking" | "unknown" | "unsold" | "gone";

/**
 * What can be done about a price, under its terms.
 *
 * Dust is only spent against a balance that is known: a button that is let through while the
 * count is still on its way asks somebody to agree to a number nobody can show them. And a
 * purchase that went out and was not answered is never called a failure, because it may well
 * have gone through.
 */
export function BuyAct({
  price,
  purse,
  offline,
  busy,
  elsewhere = false,
  overdue,
  unheard,
  onBuy,
  onLook,
  onVault,
  onEarn,
  onClose,
}: {
  price: number;
  purse: Purse;
  offline: boolean;
  /** A purchase is on its way. */
  busy: boolean;
  /** Of another card: an overdue one can be put down, and this one opened meanwhile. */
  elsewhere?: boolean;
  /** It has been for longer than anybody should be made to wait. */
  overdue: boolean;
  unheard: Unheard | null;
  onBuy: () => void;
  /** To look at the shelf again. */
  onLook: () => void;
  onVault?: () => void;
  onEarn?: () => void;
  onClose: () => void;
}) {
  const close = (
    <button type="button" className="nf-btn nf-btn-ghost w-full" onClick={onClose}>
      Close
    </button>
  );
  const vault = onVault && (
    <button type="button" className="nf-btn nf-btn-alt w-full" onClick={onVault}>
      Look in your Vault
    </button>
  );

  if (busy) {
    return (
      <>
        <button type="button" className="nf-btn w-full" disabled>
          {elsewhere ? "Waiting for your other purchase…" : "Buying…"}
        </button>
        <Said>
          {overdue &&
            !elsewhere &&
            "Still no answer. It may have gone through already, so there is nothing to press again."}
        </Said>
        {overdue && vault}
        {overdue && close}
      </>
    );
  }

  if (unheard && unheard !== "unsold") {
    return (
      <>
        <Said>{UNHEARD[unheard]}</Said>
        {unheard === "unknown" && (
          <button type="button" className="nf-btn w-full" onClick={onLook}>
            Look again
          </button>
        )}
        {unheard !== "looking" && vault}
        {close}
      </>
    );
  }

  const short = purse.balance == null || purse.failed ? 0 : price - purse.balance;
  if (short > 0) return <TooDear short={short} onEarn={onEarn} />;

  if (offline || purse.failed)
    return <NotNow price={price} purse={purse} offline={offline} close={close} />;

  const counting = purse.balance == null;
  return (
    <>
      {unheard === "unsold" && <Said>{UNHEARD.unsold}</Said>}
      <button type="button" className="nf-btn w-full" disabled={counting} onClick={onBuy}>
        {counting ? "Checking balance…" : buyFor(price)}
      </button>
    </>
  );
}

/** Why nothing can be bought this minute, on the page: a title is for a mouse. */
function NotNow({
  price,
  purse,
  offline,
  close,
}: {
  price: number;
  purse: Purse;
  offline: boolean;
  close: ReactNode;
}) {
  if (offline) {
    return (
      <>
        <button type="button" className="nf-btn w-full" disabled {...offlineReason(true)}>
          {buyFor(price)}
        </button>
        <Said>You’re offline, so nothing can be bought right now.</Said>
      </>
    );
  }

  return (
    <>
      <Said>Could not check your balance just now, so nothing is bought.</Said>
      <button
        type="button"
        className="nf-btn w-full"
        disabled={purse.asking}
        onClick={purse.onAgain}
      >
        {purse.asking ? "Checking balance…" : "Try again"}
      </button>
      {close}
    </>
  );
}

function TooDear({ short, onEarn }: { short: number; onEarn?: () => void }) {
  return (
    <>
      <p className="text-meta text-muted-foreground">
        You need {short.toLocaleString()} more dust for this one.
      </p>
      {onEarn && (
        <button type="button" className="nf-btn nf-btn-alt w-full" onClick={onEarn}>
          Earn dust
        </button>
      )}
    </>
  );
}

const buyFor = (price: number) => `Buy for ${price.toLocaleString()} dust`;

const UNHEARD: Record<Unheard, string> = {
  looking: "No answer came back, so it may have gone through. Looking at the shelf again…",
  unknown: "No answer came back, so it may have gone through. The shelf could not be read either.",
  unsold:
    "The card is still for sale, so it looks like that did not go through. If you try again you still pay only once.",
  gone: "It has left the shelf. If it went to you, it is in your Vault.",
};

/** News under a button: said out loud when it changes, and nothing at all while there is none. */
function Said({ children }: { children: string | false }) {
  return (
    <p role="status" className="text-meta text-muted-foreground empty:hidden">
      {children}
    </p>
  );
}
