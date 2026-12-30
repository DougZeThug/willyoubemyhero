# Milling and selling

## Summary

There are two ways to turn a card you hold into dust, and they are deliberately
different. _Milling_ burns a spare roster copy and pays by the **edition** on it;
_selling_ hands a secret copy over and pays by the **level** on it. Both live as
counters on [the shop](the-shop.md) screen, both are a single tap, and neither
can be undone.

The two ladders are the same ladder scaled. A roster copy pays 100 / 40 / 20 / 10
/ 5 from platinum down to standard. A secret copy pays 300 / 120 / 60 / 30 / 15
from mythic down to common — exactly three times the roster rungs, because the
two rolled ladders have identical odds, so one is the other multiplied rather
than a second set of judgement calls. The vocabularies never mix; see
[the card](../foundations/the-card.md).

One number sits outside both ladders. A roster copy whose finish the server did
not decide pays a flat 5 however rare it claims to be.

## The simple case

You are at the Dust desk with two spare cards you do not want. Behind "Burn a
spare" there is a line for each player you hold more than once, with "up to +40"
beside it. You tap one and its copies open under it, the plainest first, each with
its finish, what would stay and what it pays: "Bronze. You keep Gold. +10". You tap
a copy and read the terms, then "Burn for 10 dust". A toast says "Burned Alice Ace ·
+10 dust", and the number in the header goes up by ten.

"Sell a secret" has the same shape and takes secrets only. Cards you hold more than
once are in it from the start. Your only copy of a card is let in by **Include last
copies**, off every time the counter opens, with a line saying that the card then
leaves your vault. Its row says "Last copy", and so do the terms.

Both lists put the card that can pay the most at the top. With seven cards or more
there is a field over the list, here and at the re-roll, that finds a card by its
name, the people on it, its team or its set. "Pick another" goes back to the list
as it was left.

## The interaction, event by event

```mermaid
stateDiagram-v2
    [*] --> listed : the copy is on the counter
    listed --> confirming : tap a copy, and read its terms
    confirming --> listed : Pick another
    confirming --> inFlight : Burn or Sell
    inFlight --> paid : Postgres accepts (commit: the copy is gone, the dust is banked)
    inFlight --> listed : refused, with a reason
    paid --> [*]
```

### Arrive

Both counters read one list: what you hold that could go. It is the same list [the
Trading Post](../trading/the-trading-post.md) composes offers from. A copy that is up
for sale or staked on a pending offer is still yours, so it is still shown with the
card's other copies, and says "Up for sale" or "In a pending offer" where the others
have a price, and on their lines "You keep Mythic (up for sale)". It can't be tapped,
and "up to", the number of spares and the sum on the desk leave it out. A card with no
copy free reads "2 copies, none to spare" and goes to the end. Withdrawing the listing,
or ending the offer, brings the copy back without a reload.

The burnable list is roster copies beyond the first of a card. The sellable list
is every secret copy you hold, and the ones you own exactly one of wait behind
**Include last copies**. A secret has no last-copy rule, and that is the feature
rather than an omission. Nothing public rides on you holding a secret, so there is
no count to protect. It is only kept out of the way until you ask for it.

Today's own pull is on both lists the moment it lands. A card you pulled an hour
ago burns or sells like any other.

Each copy prints its own payout before anything is tapped, and a card with several
prints the most it could pay. The number the button shows is the number the ledger will file, because the two
ladders are the same table on both sides of the wire — a disagreement would be a
sheet promising one payout while the record files another.

### Leave without acting

Nothing is recorded. Opening the Shop, reading the ladder and leaving writes
nothing. Nothing is reserved and no card is marked.

### The tap that starts something

Choosing a copy only opens its terms: the card, what leaves, what you keep and what
comes back. "You keep Rare" stands under the count, with "(up for sale)" or "(in a
pending offer)" behind a copy that is promised already, and a screen reader hears it with
the button that sells. "Burn for 10 dust" or "Sell for 120 dust" is the commitment. There
is no basket and no undo. For a secret you hold only one copy of, the terms open with
"Last copy" and say that, if you sell it, it leaves your vault.

Your collection can change while you are reading a secret's terms: somebody buys the
other copy, or it goes from another phone. The terms follow it. They stay with the copy
you tapped, by its own id, and never put another one in its place.

- The other copy is gone and this is now your last: "This is now your last copy of Kit
  Moss. If you sell it, it leaves your vault." comes, and the button reads "See the
  warning" and does nothing until you tap "Got it".
- Anything else about what you keep has changed, such as the other copy going up for sale
  or another one coming in: "Your copies just changed. You now keep Common (up for sale).",
  and the button reads "See what changed" until you tap "Got it".
- The copy itself is gone, is up for sale or is in a pending offer: the terms say which,
  and "Pick another" is all that is left to tap.
- The collection can't be read: "Could not check your copies just now, so nothing is
  sold.", with "Try again".

Tapping "Sell for 120 dust" asks for the collection once more before it sells. If anything
is different from what you read (which copies stay, how many, what they are promised to,
what it pays, or whether this one can go at all), nothing is sold and the terms show the
new answer.

A sale and a burn both take what you read along, and Postgres compares it with what is
true under the same lock as the sale itself. So a change in the last instant is caught
too, from whichever phone it came: nothing goes and nothing is paid. A sale says "Not
sold. Your copies just changed" and shows its terms anew, with "Got it" before it can be
pressed again. A burn says "Not burned. Your copies just changed" and goes back to the
list.

> Technical note: the comparison is `sell_copy_as_agreed`, which is added to the live
> database by hand. Until that has been done the app sells through the older functions,
> which ask for the copy and not for what was read. Everything in the list below is still
> checked under the lock then, and the phone still asks for the collection before it sells,
> but a change in the very last instant goes unnoticed: a secret can be sold with other
> copies staying than were read.

What is decided at that instant, and decided in Postgres rather than on the
phone:

- **Whether it is allowed at all.** Is it yours, is it a spare, is it staked on
  a pending offer or up for sale, is dust even switched on.
  Every one of those is a question about a count or a state that two taps can
  race, so it is answered under a lock on your player row rather than in the
  button that was drawn a minute ago.
- **What it pays.** The edition or the level on that copy, run through the
  ladder. Not the finish the phone believes; the finish on the row. Where the two
  differ, nothing is sold.

### While it runs

The button reads "…" and every other button in that section is disabled until
the call answers. There is no optimistic removal: the row stays until the server
says the copy is gone, because a row that vanished and came back would read as
the app having lost a card.

Nothing else on the screen moves. The balance is not predicted.

### It settles

On success: the copy is deleted, the movement is filed, the balance answers with
its new value and the header updates without a second request. A toast names the
amount. The list is asked for again, and so is the vault's own count of what you
hold — a card you milled your gold copy of now advertises the best finish you
have left, which may be lower than it was a moment ago.

The public "held by" count for that card does not move, and cannot: the spare
rule guarantees a copy survives, so your claim on the card survives with it.

On refusal, nothing at all is touched and the reason is a sentence:

| What happened                              | What it says                                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------------- |
| It is your only copy of a roster card      | "That is your only copy"                                                        |
| What you had read is not true any more     | "Not sold. Your copies just changed", or "Not burned. Your copies just changed" |
| It is staked on a pending offer, or listed | "That one is on an open offer or up for sale"                                   |
| Dust is switched off                       | The screen never offers the counter at all                                      |

## Why an unsettled finish pays the floor rather than being refused

A roster copy carries not only a finish but a note of who decided it. Copies
pulled since finishes moved server-side say "server"; older ones, and anything a
commissioner handed over, do not. Those pay a flat 5 whatever the badge on them
says, and the Shop prints the rule under the ladder: "Cards from before finishes
were settled server-side pay a flat 5, whatever they say on them."

The floor is deliberate, and refusing would be worse. Those copies are real cards
somebody really pulled, and there are a lot of them — an entire fleet from before
the change. Refusing to mill them would punish people for having played early and
would strand cards nobody can do anything with. Paying the floor achieves the
only thing that actually matters: it makes forging a platinum pointless, because
a finish the server did not roll is worth five whatever it claims.

It is also repairable rather than permanent. Paying 50 to reroll that copy's
finish replaces it with one Postgres rolled, and from then on it mills at its
real rate. The Shop's list of rerollable cards puts unsettled copies first for
exactly that reason. See [the shop](the-shop.md).

> Technical note: the same rule errs the same way on both sides. Any provenance
> other than the literal "server" is treated as untrusted, so a value nobody has
> taught the app about under-promises rather than over-promises. A level the
> ladder does not recognise lands on the common rung rather than raising an
> error, and a finish it does not recognise lands on the floor — a payout is the
> wrong place to throw.

## Modifiers

| Modifier                                                          | At arrival                                                                                                                                                                                                                                                     | Changed during                                                                                                 |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Who you are (guest · member · account · commissioner)             | Members only. A guest holds secrets and no roster copies, has no balance, and never reaches this screen with a counter on it. An account holder is a member here. A commissioner mills and sells as themselves; the admin console has no shortcut into either. | Claiming a player brings a guest's secrets onto their name, and those copies become sellable from that moment. |
| The event's state (before the combine · running · finished)       | No effect on either payout. What a copy is worth comes from the finish rolled onto it, never from the tier the player earned — a platinum DNF pays 100 and a base champion pays 5.                                                                             | A tier changing mid-combine changes how the card looks and nothing about what it is worth.                     |
| Dust switched on or off                                           | Off, neither counter is on the screen and neither call would be accepted. On, both appear with their ladders printed.                                                                                                                                          | Flipping it off mid-session leaves your spares held and unspendable; the balance you had is kept.              |
| The device (phone · desktop · reduced motion · presentation mode) | Rows are a name, a colour word and a button, sized for a thumb. Nothing about either list is animated.                                                                                                                                                         | No effect.                                                                                                     |

## Cancel and interrupt

| Event                                       | Before the tap                                                                                                                              | After the tap                                                                                                                                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Back, or closing a sheet                    | Nothing to cancel. The confirm on a last secret copy is a real cancel: dismiss it and nothing is sent.                                      | Nothing to undo. The copy is gone and the dust is banked.                                                                                                                                                 |
| Navigating away inside the app              | No effect.                                                                                                                                  | The call has already left; the answer lands in the cache and the balance is correct wherever you go.                                                                                                      |
| Reload                                      | No effect.                                                                                                                                  | The copy is gone and the balance is what the server says. The screen is rebuilt from that.                                                                                                                |
| Backgrounded                                | No effect.                                                                                                                                  | The write completes or fails on its own. The lists and the balance are re-read on the next focus.                                                                                                         |
| Network lost mid-request                    | Nothing was in flight.                                                                                                                      | The toast says it could not be done. Whether it landed is settled by the balance on the next look — a mill is keyed to the copy it consumed, so it cannot be paid twice however many times it is retried. |
| The request fails or times out              | Not applicable.                                                                                                                             | "Could not burn that one" or "Could not sell that one". Nothing partial: either the copy is deleted and the dust is filed, or neither.                                                                    |
| The token expires or is cleared             | The counters stop being drawn, because no balance can be asked for.                                                                         | The write already carried a valid token or was refused outright. Nothing half-finished survives the expiry.                                                                                               |
| Changed by someone else                     | Somebody accepting a trade that takes your second copy away makes a listed row stale; the tap is then refused, because your copies changed. | A copy that left by another route between the tap and the answer is refused rather than double-spent.                                                                                                     |
| A second tab or device                      | Both show the same lists.                                                                                                                   | The other tab's list is stale until its next focus, and a tap on a milled copy is refused with a reason rather than paying twice.                                                                         |
| Reduced motion or presentation mode changes | No effect.                                                                                                                                  | No effect.                                                                                                                                                                                                |

## Interactions with other systems

**Who you have to be.** A member. Both calls take the participant from the
verified token and prove the copy belongs to it under a lock; there is no
participant parameter to spoof. See
[identity and sessions](../foundations/identity-and-sessions.md).

**Realtime.** None. Neither counter subscribes to anything, and milling or
selling broadcasts nothing to anybody. Nobody else in the league is told that you
milled a card.

**Offline and reconnection.** Neither works offline. The lists render from cache;
the buttons need the server.

**Optimistic updates and rollback.** Nothing is optimistic. The row stays until
the server confirms it is gone, and the balance is taken from the response rather
than predicted, so there is nothing to roll back.

**The card economy.** These two counters are the economy's only faucets. Every
other movement of dust is a transfer or a purchase, so the total in the league
rises only when somebody mills or sells. That is why the burn keeps your last copy.
Selling or burning today's pull pays its dust like any other copy, but it never
gives back the day's pack: the daily deal is keyed on its own record of the pack
being opened (`pack_opens`), not on the cards it dealt, and that is what stops
pull, sell, pull from printing dust.

**Motion and sound.** No animation and no chime. A toast, and a number that
moves.

**Notifications and badges.** None. Nothing on the navigation bar reflects a mill
or a sale.

**Sharing.** Neither is shared or exported. A mill leaves no public trace at all.

**The second device.** Both lists are facts about the member, so both phones show
the same thing and both update on focus. A copy milled on one is simply absent
from the other's next read.

**Accessibility.** Every payout is on the button as text — "Burn +40", "Sell
+120" — and every level and finish is a word beside the name as well as a colour.
"last copy" is text, not an icon. See
[accessibility](../cross-cutting/accessibility.md).

## Edge cases

- **Selling your only copy of a secret.** Allowed, with a confirm. The card
  leaves your vault entirely, and if the copy sold was the one your collection
  counted as "owned", the best of your duplicates is promoted into its place so
  no count is left describing a card you no longer hold.
- **Milling your best copy.** The card's advertised finish falls to the best of
  what is left. This is one of only two places in the app where that number goes
  down.
- **Today's card.** Burns or sells the day it lands, in either counter. Neither
  hands the day back: the pack replays the same three cards all day however many
  of them have gone, and the daily mint cap counts mints rather than copies held.
- **A copy on an open offer.** Refused. Milling it would silently shrink an offer
  the other side has already read and is about to accept.
- **A copy up for sale.** Refused for the same reason. Take it off the market
  first; see [the marketplace](the-marketplace.md).
- **A finish or a level nobody recognises.** Pays the floor rung rather than
  failing. An archived value from before something was retired still sells.
- **Two taps on the same copy.** The second is refused, not paid. The copy is
  already gone, and there is a second rule underneath that says a given copy can
  only ever be paid for once.
- **A bought copy's provenance.** Buying a card from another member does not
  launder its finish: a hand-asserted platinum still mills for five in its new
  owner's hands.

## Open questions and verification

- Whether a member can tell, from the row alone, that a copy is unsettled: the
  word "unsettled" appears in the reroll list but not in the burn list, so the
  only signal there is a payout of 5 on a badge that says something rarer. Worth
  a design look rather than a fix.
- The promotion of a duplicate when the owning copy is sold was read from the
  database tests and not observed in the vault.
- The pack summary offers a sale too: a spare's "Trade or sell" leads to one there,
  behind a confirmation. See [what you pulled](../cards/what-you-pulled.md).
  Otherwise, nothing outside the Shop screen offers a mill or a sale.

Verified against willyoubemyhero commit `b46f330`.
