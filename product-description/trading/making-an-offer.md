# Making an offer

## Summary

An offer is a proposal: these cards of mine for those cards of yours. You pick
one person, put between one and four of your cards on your side of the table,
between one and four of theirs on the other, and send it. Nothing moves and
nothing is reserved — the cards stay in both collections, fully usable, until
somebody presses Accept.

The one rule the whole feature hangs off is that only a _spare_ can be staked. A
roster card needs a second copy behind it, so you always keep one of everybody.
A secret needs no such thing: any copy you hold is yours to give, including your
last one.

## The simple case

You are on [the Trading Post](the-trading-post.md) and press **Offer**. It takes three screens:
who, what, and one last look. You tap a name in the list of people, press Next, and there are two
trays, "You give 0 / 4" and "You get 0 / 4".

**Add your cards** opens your side as a sheet. It starts with what is really spare: secrets first,
rarest copy first, then roster cards, one tile per _copy_ and the copies of one card next to each
other, each saying "2 copies". Your gold Alice and your standard Alice are two tiles, because which
one you hand over is a choice and the finish travels with the card. A secret you hold once can go
too, and is let in by **Include last copies**, with the number of them on it. Somebody with only a
handful of cards, or with nothing spare, sees everything at once.

As soon as one of a card's copies is chosen, all of them say what that leaves: "2 → 1 held". With the
last of them it is "2 → 0 held", and over Done stands "You will have no copy of Wren Cobble left." The
tray behind the sheet says both again, and so does the last look before it is sent. Where the copies
that stay have another finish than the one that goes, those two say which: "You keep Rare". It counts what comes back: your only Wren for theirs is "1 → 1
held" and no warning. A secret may still go, all copies of it. A player's card may not: with every copy
of one chosen it says "Keep one copy of Alice Ace.", Review stays grey under the same words, and either
finish can be the one that goes. Their side is held to that too: "Bob Blitz has to keep one copy of
Alice Ace."

**Ask for Bob's cards** opens theirs, with **Missing from my Vault** to narrow it to what you do not
have. When the name you look for is there and only that filter hides it, the list says "You already
own every match." and **Show matches** lifts the filter and nothing else.

In the list a card has three short lines under its picture: its name, its level, and what is at
stake, which is "Their last copy" over there and "Last copy" or "2 copies" over here. A copy of
theirs that is better than your best of the same card says so in the level, "Rare → Mythic". Its set
only stands there where two cards in the list have the same name. A screen reader hears all of it,
the set, "Level 5 of 5" and "You own Rare" included, and the rest is shown once the card is on the
table.

There a copy of theirs that you have the card of says what it would be to you: "You own Rare", and
over it "New best" where theirs is the better level or finish. It says so in the tray and in the last
look, and also on an offer that waits for you and on the sheet that asks for your yes. It is a fact
and no advice: nothing is chosen or sorted by it. A card you have none of says nothing,
one you never held says "Not yours yet" and no more, and neither does a card you are giving a copy
of in the same deal, because the one it would be compared with may be the one that leaves.

Over either list is a field that finds a card by its name and, for a card you have, by the people on
it, its team or its set. A secret of theirs that you never held answers to its name alone, which is
all you are told about it; a player's card answers to what the roster says of them, held or not. Tap a card and it lifts into a ring, and the count at the top goes up; tap it
again and it drops out. The search, the filter and the place in the list stay as they were when you
press Done, open the other side, go on to the last look and come back. Picking another person takes
the chosen cards off both sides. The search, the filter and the place start over on their side, and
stay as they were on yours.

Once there is at least one card on each side **Review** wakes up and shows the deal: both cards, the
finish of each copy, how many of each you hold before and after, whose last copy it is and who gets
to know. With one card on each side, the two lie side by side. As soon as a side has more than one, a phone gives each
side the whole width, yours above theirs, and a card is a row with its name beside it, so that every
name is there to its end, with large text too. An offer in the inbox and the question before it is
accepted are laid out the same way. The question "Does this look right?" takes the focus there, and Send offer, which stands
where Review stood, only answers after a moment, so that a double tap on Review never sends.

Press Send offer, and
a moment later a toast says the offer went to them, the builder closes, and the
offer appears in "Out there" with a Take it back button under it.

## The interaction, event by event

```mermaid
stateDiagram-v2
    [*] --> nobodyPicked
    nobodyPicked --> counterpartyPicked : tap a name
    counterpartyPicked --> nobodyPicked : tap the same name again
    counterpartyPicked --> staged : tap a card on either side
    staged --> counterpartyPicked : untap everything, or switch person (both sides clear)
    staged --> sending : Send offer
    sending --> onTheTable : accepted by the server (commit: an offer row)
    sending --> staged : refused — the reason is a toast, the cards stay staged
    onTheTable --> [*] : answered (see answering an offer)
```

### Arrive

The compose panel is closed until you name somebody. The row of people is
everyone the league can actually reach who is not you: a player who has claimed
their paper code, or anybody who has signed into an account. An account counts
because it follows a person between phones, which makes it at least as good a
proof that somebody is on the other end as a slip of paper.

Somebody who is on the roster but has never claimed and never signed in is not
offered, and the database refuses an offer to them for the same reason: it would
sit pending forever with nobody able to decline it.

Picking a name fetches that person's spares. What comes back is narrower than
their collection, on purpose — it is what they have spare and nothing else — but
it is the one place in the app where you are told anything about somebody else's
cards. You cannot compose an offer blind.

Under each name is how much they have to trade: "5 to trade", or "nothing to trade". It counts what
can really be put on the table, copy by copy: every secret copy, and every roster copy but the last one
of each card. Three Alices are two. It says "…" while it is coming, and "couldn’t check, tap to try
again" when it failed, where the same tap picks them and asks again.

If the list of people itself is still on its way the panel says "Finding out who can trade…". If it
failed it says "Couldn't read who can trade just now." and has Try again. "Nobody else has claimed their
player or signed in yet." is only said out of an answer.

Somebody who came from a card's **Ask for this card** has it answered in the row of people: "Has
Hank Hustle · 3 to trade" where that person has one to trade, and "3 to trade, no Hank Hustle" where
not. It is the same narrow read, and says nothing until it is in. The people never change places as the answers arrive. Picking one puts the
card on the table, and picking another puts it on the table again if they have it. If the read
failed, the line over the list says "Couldn't check whether Bob Blitz has a spare Hank Hustle." and
has Try again. "Bob Blitz has no spare Hank Hustle." is only ever said out of an answer.

Somebody who came with a card to give has a sentence there too, "Offering your Common Pickles — pick
who to send it to.", with the print itself small beside it: one face can be in several sets. Where the
app chose the copy, from a duplicate, it is called what it is as well, "Offering your spare Common
Pickles", so the one that would go is known before anybody is picked. It is only
there for a card of their own. One they are asking for is named and never pictured, since it can be one
they have not earned.

Their strip is redacted in one direction: any card you have never pulled yourself
is drawn face-down against the event's universal card back, with "Not yours yet"
on the foot of it. The name and, for a secret, the level of that copy stay readable — you
cannot judge an offer otherwise — but browsing somebody's spares is not a way to
see art you have not earned. Your own strip is never concealed.

Underneath your cards, if you have any, is a greyed row headed "Can't be traded",
with the reason under each card: **only copy** for a roster card you hold just
one of. A secret that arrived in today's pack is stakeable straight away. They are
shown rather than quietly omitted, because a card that simply vanishes from the
picker reads as the app having lost it, and this is the single most common
complaint the picker gets. With many cards the row waits behind Include last copies, and a card in it
is found by name all the same. That row is your business only: what a counterparty
cannot trade is never listed.

### Leave without acting

Nothing is recorded and nothing is held. Staged cards live in the screen and
nowhere else; leaving, switching tabs, or reloading drops them.

Switching to a different person also drops them, deliberately: half of what you
had staked was their cards, and those mean nothing against somebody else.

### The tap that starts something

**Send offer** is the write. What is decided at that instant:

- **The proposer is whoever holds the token**, whatever the phone claims. The
  only id the request carries is the other person's, and even that is re-checked
  against who actually owns the cards named.
- **Each side must be one to four cards.** The screen stops you at four with a
  toast and greys the Send button below one; the database enforces the same
  numbers again, because the screen's copy is a courtesy and the database's is
  the rule.
- **Every card must be a spare its own side still holds** — checked for both
  sides, not just yours. The same test runs again when the offer is accepted.
- **Across the whole offer, nobody empties a card out.** Staking two of your
  three Alices is fine; staking both of your two is not, and gets its own
  sentence: you have to keep a copy of every card you trade.

### While it runs

The Send button dims. The rest of the screen stays live — an offer arriving in
your inbox while you are composing still lands and still draws.

The offer is written as one thing: the offer and everything on the table go in
together or not at all, so there is no state in which somebody has an offer with
an empty table.

### It settles

A toast names the person the offer went to, both strips clear, and the offer
appears under "Out there" with the summary line "1 card for 2 cards" — or with
the secrets named — and one button, Take it back.

The other side is nudged at the same time. The nudge carries nothing at all: it
means "something of yours moved, go and ask properly", and their phone then asks
through the same guarded door it always uses. If that nudge fails, the offer still
stands — it is capped at two seconds and its failure is swallowed, because a
trade must never fail because the live channel did.

On a refusal the server's own sentence is the toast, and the cards stay staged so
you can fix it and send again.

## Modifiers

| Modifier                                                          | At arrival                                                                                                                                                                                                                                                                                           | Changed during                                                                                                                                                                   |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who you are (guest · member · account · commissioner)             | A member composes. A guest never reaches this panel — see [the Trading Post](the-trading-post.md#arrive). An account holder who has named themselves is a member for every purpose here, including being offered to. A commissioner is whatever else they are; the console grants no trading powers. | A member token expiring mid-compose leaves the staged cards on screen and fails the send. Claiming a player mid-visit opens the panel with your own spares in it.                |
| The event's state (before the combine · running · finished)       | Decides what exists to stake. Outside an active combine both strips are empty for everybody, so nothing can be composed at all.                                                                                                                                                                      | A card's tier changing under you redraws its tile; the copy staked is still the copy staked.                                                                                     |
| Dust switched on or off                                           | No effect. A trade is cards for cards and never touches a balance.                                                                                                                                                                                                                                   | No effect.                                                                                                                                                                       |
| The device (phone · desktop · reduced motion · presentation mode) | Both sheets stand on the lower part of the screen, three tiles across on most phones; the name, the finish and the whole name of the set are under each one.                                                                                                                                         | No effect on composing. Presentation mode is never raised by this panel. With letters too large to leave the cards any room, the whole sheet scrolls and they keep a part of it. |

## Cancel and interrupt

| Event                                       | Before Send                                                                                                                                                                                                                                   | After Send                                                                                                                                                            |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Back, or closing a sheet                    | Everything staged is lost. No warning, because nothing was held.                                                                                                                                                                              | The offer is already on the table. Taking it back is a separate, deliberate act.                                                                                      |
| Navigating away inside the app              | Same. Staged cards do not survive a tab change.                                                                                                                                                                                               | Same. The offer stands and the other person can answer it.                                                                                                            |
| Reload                                      | Everything staged is lost, including the person you had picked.                                                                                                                                                                               | The offer comes back in "Out there", because it lives on the server.                                                                                                  |
| Backgrounded                                | The staged selection survives a lock screen as long as the page is not discarded.                                                                                                                                                             | No effect. The offer is written.                                                                                                                                      |
| Network lost mid-request                    | Nothing to lose; the picker itself was drawn from data already fetched.                                                                                                                                                                       | The offer may have landed. The screen shows a failure and the refetch afterwards is what says whether it did — check "Out there" before sending it twice.             |
| The request fails or times out              | Not applicable.                                                                                                                                                                                                                               | A toast with the server's own wording — "you have to keep a copy of every card you trade", "that player has not claimed their card yet". Staged cards are left alone. |
| The token expires or is cleared             | The panel is replaced by the gate; staged cards go with it.                                                                                                                                                                                   | The offer already exists and is unaffected. Answering it later needs a token again.                                                                                   |
| Changed by someone else                     | A card you were about to stake can be traded, milled or sold out from under you. The strips refresh on window focus and on any completed trade, so the tile usually disappears; if you are quick enough to send anyway, the offer is refused. | Nothing invalidates a pending offer at the moment the world moves. It is re-checked when somebody presses Accept, and fails then.                                     |
| A second tab or device                      | Each has its own staged selection; they share nothing.                                                                                                                                                                                        | Both show the offer in "Out there".                                                                                                                                   |
| Reduced motion or presentation mode changes | No effect.                                                                                                                                                                                                                                    | No effect.                                                                                                                                                            |

## Interactions with other systems

**Who you have to be.** A member, with the participant id taken from the verified
token rather than from anything the phone sent. The counterparty's id is the one
id a request legitimately carries, and naming somebody else buys nothing: the
database re-derives who owns what from it.

**Realtime.** Composing is not broadcast. The counterparty learns about the
finished offer through a contentless nudge on a topic only the server can name;
their inbox then refetches through the ordinary guarded door. Pending offers are
never published, because publishing them would make every card in them readable
by anyone.

**Offline and reconnection.** The picker draws from what was already fetched, so
you can stage cards with the radio off. Sending needs the network and fails
plainly without it.

**Optimistic updates and rollback.** None. The offer appears in "Out there" when
the server has written it, not before.

**The card economy.** Staking a card does not lock it, but it does protect it:
while an offer naming a copy is pending, that copy cannot be milled, sold or
re-rolled — destroying it would silently shrink an offer somebody has already
read and is about to accept. Listing it on
[the marketplace](../dust/the-marketplace.md) _is_ allowed, because a listing
only promises. Whichever settles first wins, and the other fails cleanly.

**Motion and sound.** None while composing. A staged tile lifts into a ring and
that is all.

**Notifications and badges.** Sending lights the dot on the other person's Trade
tab. Nothing lights on yours.

**Sharing.** An offer has no link and cannot be shared. The only public trace of
a trade is [the feed](the-trade-feed.md), and only once it completes.

**The second device.** A staged selection is per-tab and per-device. A sent offer
is per-person and appears on all of them.

**Accessibility.** Each tile is a toggle button reporting whether it is staged, so
a screen reader announces the change on the control that was operated. A blocked
card is marked disabled with its reason as text beside it rather than removed
from the page. The counters — "2 / 4 chosen" — are how the
limit is announced before it is hit. Each screen of the three gives its question the focus.

## Edge cases

- **Your last mythic.** Any secret copy is tradeable, so a single-copy secret is
  offered like any other. The tile carries a line reading "Last copy", and "Their last copy" on the other side. Where every card the other
  person can trade is the only one of its kind they have, that is said once at the head of the list
  instead, "Each of these is their only copy.", and the line only stands on what you choose. A screen
  reader still hears it at every card. It goes by all their cards and not by what a search left of
  them, so as soon as one of them has a spare the lines are back. Somebody who came here from
  such a card reads "Offer Epic Gary the Grill · Your last copy" over the list of people, and never that it
  is a spare. From the moment it is chosen, on the tray and once more over Send offer, one warning says
  it in words: "You will have no copy of Gary the Grill left." It goes by
  the whole deal, so both of two copies count and one of two does not, and it says the same about the
  other side: "Bob Blitz will have no copy of Gary the Grill left." It is a warning and not a
  confirmation dialog: visible, not in the way. The person who answers reads the same words
  ([answering an offer](answering-an-offer.md#edge-cases)).
- **Who gets to know.** The review says it before anything is sent: only the two of you can see the
  offer, and once it is accepted the whole league can see both names and the deal in the trade feed. It
  quotes the deal as [the feed](the-trade-feed.md) will put it.
- **Today's secret.** The copy that came out of today's pack cannot be staked
  until tomorrow. It is that day's slot, and trading it away would hand its owner
  a second pull. The same rule refuses it in the database.
- **Two copies of the same card in one offer.** Allowed, and it is why an item
  names a copy rather than a card. What is refused is staking every copy of a
  player's card, by either side, also when another copy of it comes back. The
  screen says so before Review. If another trade leaves you one copy while you
  are on the last look, Send offer goes grey with the same words under it.
- **Staking the same copy twice.** Impossible: the tile is a toggle, and the
  database refuses a duplicate item as well.
- **A collector.** Somebody with an account who is not a combine athlete can be
  traded with as soon as they have named themselves, even though they will never
  be issued a paper code.
- **Nobody reachable.** With no other claimed or signed-in player, the panel says
  so instead of showing an empty row.
- **A card that moved between the strip drawing and the send.** The offer is
  refused with the server's sentence rather than silently sending a stale
  proposal.
- **A retired secret.** A card whose catalogue entry has been removed still
  trades; it just has nothing left to name it, and shows as "Secret card".
- **Several offers on one copy.** Nothing stops the same spare being staked on
  three pending offers at once. The first accept wins, and the others are voided
  with it, since the copy they staked has gone.

## Open questions and verification

- Whether the counterparty's spares refresh quickly enough in practice to keep
  somebody from staging a card that has just moved was read from the cache
  settings — thirty seconds, plus a refresh on window focus and on any completed
  trade — and not measured at a party.
- The concealment rule was read from the response and the tile; that a
  never-pulled secret really renders face-down with its level still readable has
  not been watched on a phone.
- The blocked row lists roster cards you hold one of. No other reason a card can
  be untradeable was found at this commit, but the list is built from an explicit
  case rather than from the inverse of the rules, so a second rule added later
  would go unlabelled.
- Assumption: sending an offer to somebody who has just been removed from the
  roster fails with the "has not claimed" sentence rather than something stranger.
  This was not tested.

Verified against willyoubemyhero commit `b46f330`; choosing who to ask, what each of them has to trade
and the last-copy warning were read again at `4bf1f05`.
