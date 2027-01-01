# The vault

## Summary

The vault is the screen the app opens to: everything you hold, on shelves you
arrange yourself. A header counts what is printed, what you have collected and
what your streak is worth, and puts the Open Pack button where a thumb already
is. Below it the page is a stack of collapsible shelves — your pinned cards, the
sets you have finished, one shelf per secret set you own something from, and the
roster last — each of which can be rolled up or moved, per device, forever.

It is the one screen in the app that reads everything and writes nothing to the
server. Every control on it — the sort, the shuffle, the shelf order, the roll-up
state, the star — changes what this browser shows and tells nobody.

## The simple case

You open the app and land on the vault. The header says "The Vault", under it
"18 of 18 cards printed · 4 collected", and beside it a big Open Pack button with
a coloured ring around it because today's secret is still waiting.

Below that, shelves. "Roster" holds the whole field: four cards face-up with a
tick under them, the rest face-down slots reading "Missing from your Vault". Above the
roster, a shelf named after the secret set you have started pulling from, with
two cards on it.

You tap "Rarity" and the four cards you own sort themselves best-first; the
face-down slots stay where they were, in name order, saying nothing about each
other. You tap the shelf header for Roster and it rolls up, leaving a title bar.
You tap "Rearrange", press the up arrow beside the secret shelf twice, and tap
"Done". Come back tomorrow, on this phone, and it is exactly as you left it.

## What is on a shelf

Shelves are built from what you hold, so a shelf only exists once there is
something on it:

- **Favourites** — cards you have starred. Absent until you star one. See
  [favourites](favourites.md).
- **Complete sets** — one shut line, "6 complete sets", with the arrow every shelf has, that opens to a
  line for each secret set you have finished, newest first. Absent until you finish one. While
  you move shelves about it is a shelf like the others. This is the only place here entitled to print a set
  size, because it only ever describes something already done. See
  [collection trophies](collection-trophies.md).
- **One shelf per secret set** you own a card from, in the order the commissioner
  arranged the sets and wearing that set's colour, with the unsorted pile last
  under "Secrets". A set you own nothing from does not appear at all — an empty
  header would leak the shape of what you have not pulled, which is the one thing
  the whole feature withholds. See [secret sets](secret-sets.md).
- **Roster** — every person on the combine roster, held or not. Last by default,
  because it is the one shelf you already know by heart.

A card appears on exactly one shelf. Starring a roster card or a secret moves it
up to Favourites rather than duplicating it, so a set whose every card is pinned
disappears from the lower half of the page.

## The interaction, event by event

```mermaid
stateDiagram-v2
    [*] --> defaultLayout : first paint, nothing arranged
    defaultLayout --> browsing : the device's layout and collection land
    browsing --> browsing : sort, shuffle, roll a shelf up (commit: written to the device)
    browsing --> rearranging : tap Rearrange
    rearranging --> rearranging : move a shelf (commit: written to the device)
    rearranging --> browsing : tap Done
    browsing --> secretOpen : tap a secret tile
    secretOpen --> browsing : close the sheet
```

### Arrive

Three things land at different moments and the page settles once as they do.

The first paint is the default: shelves in their default order, all open, and
every roster card face-down. The server has no access to the device's storage, so
the arrangement is read _after_ the first frame — the same dance every device
preference in this app does.

Then the collection reconciles. Until the server has answered, the page treats
every card as locked, because a card popping from face-down to face-up is a
reveal while the reverse is a leak. The counters in the header wait with it: "4
collected" does not appear until the number is the real one.

> Technical note: the device's own card store used to be trusted directly and had
> been inflated by an older behaviour where merely looking at a card collected
> it. Every count on this screen now waits for the server to say what you
> actually hold, which is why the header fills in a beat after the page draws.

The rest arrives independently and never blocks the page: the roster and its
tiers, signed URLs for the art, your secrets, the set names, the league's
trophies, how many people have packed each card, your streak, and — for a member,
and only while dust is on — your balance. A person who has signed in but has no
player on the roster also gets a one-time name prompt above the header: until
they name themselves their pulls are filed against the handset and nobody can
trade with them.

Secrets that could not be read are never an empty collection, and an answer with the details of
fewer cards than you hold counts as one that failed. With nothing read yet, the page says "Couldn't
read your secrets just now." with Try again where the shelves would be. When a later refresh fails,
the shelves you already see stay as they are, with no message and no button. Either way your pins and
the Showcase are left alone: only an answer that arrived whole may say that a card is gone.

Somebody who has never opened a pack has a ticket for their first one over the roster, with "See
all 18 players" under it. It clears whatever was typed into the search, opens the roster and goes to
it, so all of them are really there. The roster is a list of names there and not a binder page: each
name in a row of its own with one small card back beside it, two rows side by side where the screen is
wide. What it means that they have none of these cards is said once, above the names. The binder comes
with the first card. Going back from a card still brings the search back as it was, at the same name.
The search is called "Find a roster player" because that is all it looks through. With no match it
says "No roster match for “Dewlatt”. Packs also include teams, pets and friends.", and says exactly
that whether or not a card nobody has found yet has the name.

Everybody else has a field called "Find a card or a person". It looks through the name of every card
they hold, the people who are on it, its team when that was written down, the set it stands in, and the
public roster with each player's nickname and fantasy team. The Showcase's own search goes by the same. Points, apostrophes, accents and capitals
do not matter, and an "&" on a print is the same as a typed "and". Any part of a card's name will do, and a person's name counts from the start of a word,
so two letters that are somebody's whole name do not bring up everybody who has them in the middle.
"AJ", "A.J." and "A J" are one name, on the print and in the field, alone or beside another one.
A name that is printed one way and spelled another is found by both once the other spelling stands
under "Also found by" on the card in Admin. The print keeps its own lettering.

- What they hold comes first and the roster last, wherever its owner keeps it, and on the roster what
  they hold before what they have not. Their own order is back when the field is empty.
- A card that is theirs says "In your Vault" and who is on it, in every view. One they have not got
  says "Missing from your Vault". One that is here because of its team says the team, for as long as
  that is what was asked. One that is here for its set stands under the name of the set already.
- Under the field is where theirs are and what the roster still has: "2 yours in Pets · 1 roster card
  to find", and "Show these 2 cards". Theirs from several sets are "in 2 sets", and with a roster
  card among them it is "2 yours" alone. With more copies than cards it says both: "2 prints in Pets ·
  3 copies · 1 roster card to find". "Show these 2 cards" stands up what they hold, one after the other and in the order on the screen, and nothing else. Back is the same search at the
  same place.
- Two cards with a Dana on them are two results. Nobody has said that it is the same Dana, so the app
  does not either: each card says who is on it.
- A card tapped in the results, and not stood up by "Show these", is turned through with its own kind
  only, the prints of the sets or the roster. With both kinds found and more than one of its own, the
  count at the top says which: "Sets 3 / 11", "Roster 1 / 3".
- A filter still counts. A search with "Spares only" on says so, and offers to search all cards.
- When the cards could not be read there is no count, because half of the answer would be a wrong one.

The people on a card and its team are the ones [an admin wrote down](../admin/secret-card-sets.md), and
they come with the card: whoever does not hold it never gets them, and somebody who trades their only
copy away stops finding it by them. A team nobody holds a card of finds nothing and says nothing. A card nobody wrote anything down for is still found by its name.

### What is new

A card that came in since you last acted on this row, and in the last day at most, stands over your
first cards under "New since your last visit": below the ticket of your complete sets, or right
below "My Vault" without one. It is away while you search. Each one says what is different now. A first copy
says "New", the name and its level or finish. A card you had already says "2 copies" and then what
those copies are: "You now have Rare and Mythic", "Both Rare", or for a player whose older copies
wear a finish nobody kept, "New one: Gold". The levels always read from the plainest to the best. That
is not the order they came in, and nothing says which came first.

"View both" opens the card at its better level with the other one a throw away. "View card" opens
the one card. Either of them, or the cross, clears the row. Both of them can still be looked at after
that: [the card's own details](./looking-closer.md) have the same way to them for as long as it is held.

### Leave without acting

Nothing is written to the server while you only look at it. Recent acquisitions
are read once on arrival so the "new since your last visit" strip has something
to show, and the strip measures against a timestamp in this browser's storage
that the first visit seeds silently and acting on the strip moves afterwards;
apart from that seed, arriving, scrolling and leaving record no view count, no
further last-visit bump, no server write of any kind. The sort you chose and
the shuffle you rolled are not remembered either; both are per-visit, and the
page comes back in Name order.

### The tap that starts something

The vault makes no server writes at all, so the only taps that commit anything
are the ones that touch this device's storage: rolling a shelf up, moving one,
and starring a card. Each is a single synchronous write to the browser.

Two smaller decisions are made at that instant. **Rolling a shelf up stores the
shelf, not the arrangement** — opening one says nothing about where it should
sit, and pinning the order there would freeze a layout the owner never made and
strand every set that arrives afterwards behind it. **The first move pins
everything currently on screen**, not just the shelf that moved, because a
one-item stored list would let the merge scatter its neighbours next time. A
stored shelf that is not on the screen keeps the slot it had.

Closed shelves are what is stored, never open ones, so a set appearing for the
first time — somebody's first pull from a new set — arrives open rather than
hidden behind a tap nobody knows to make.

### While it runs

There is no window. No request, no spinner, no disabled state and nothing to
cancel. The shelf moves under the thumb that moved it, and every other mounted
view of the vault is told in the same beat.

The one thing that does take time is the sort settling as the collection
reconciles, and that is a single re-order rather than a progressive one.

### It settles

The arrangement is on the device. It survives a reload, a navigation and closing
the app, and it belongs to that browser: a second phone signed into the same
account gets your collection and its own default layout.

If the browser refuses to store — private mode, a full quota — the shelves still
move and still roll up for this page load, and the arrangement is gone on the
next reload. The screen trusts what it last set rather than re-reading storage,
precisely so a shelf does not visibly spring back under the thumb that moved it.

## A secret's introduction

A secret you own that has [an introduction](opening-a-pack.md#an-introduction)
carries an "Introduction" button under it when it is open full screen, between Flip and
More; on a narrow phone it says "Intro". It plays the film again, with sound if the app's
sound is on, and ends on your own copy, at your level, with "Play again" and "Done". Done
goes back to the same card. The button is not there for a card without a film, nor with
reduced motion, in a browser that cannot draw one, or for a film it
[has turned out to have no way to play](what-you-pulled.md#what-is-on-it). Data Saver
leaves it: this is a film somebody asked for.

## Modifiers

| Modifier                                                          | At arrival                                                                                                                                                                                                                                                                                    | Changed during                                                                                                                                                                                      |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who you are (guest · member · account · commissioner)             | A guest sees the roster, their secrets and a "Claim your player" link; no dust chip, no trophies, and no roster card they have not pulled on this phone. A member sees the same page plus their trophies and, with dust on, a balance chip. The commissioner's vault is an ordinary member's. | Claiming a player mid-session brings the secrets already pulled on this phone onto the name, and the trophy shelf can appear. The shelf arrangement is untouched — it belongs to the browser.       |
| The event's state (before the combine · running · finished)       | Before any official run every roster card is `base`, so the Rarity sort is one flat bucket behind the name tie-break.                                                                                                                                                                         | A result landing anywhere in the combine redraws tiers here without a refresh, and the Rarity sort re-orders under you. Shuffle is seeded, so a bundle update does not silently reshuffle the grid. |
| Dust switched on or off                                           | On, and only for a member: a dust balance chip sits beside the title and links to the shop. Off: no chip, and no balance is even asked for.                                                                                                                                                   | The chip appears or disappears on the next read of the event. Nothing else on the page moves.                                                                                                       |
| The device (phone · desktop · reduced motion · presentation mode) | Two cards across on a phone, three or four wider. Tiles are deliberately non-interactive: no tilt, half the foil, and no zoom, because thirty cards each running a tilt is what makes the page crawl.                                                                                         | Reduced motion drops the animated foil layers on every tile. A set finishing elsewhere can raise a full-screen trophy ceremony over this page and fade the nav out under it.                        |

## Cancel and interrupt

| Event                                       | Before the first stored change                                                                                                                                                                                                                                                                                                                                                                               | After                                                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Back, or closing a sheet                    | Nothing to cancel. Closing the secret sheet returns to the same scroll position.                                                                                                                                                                                                                                                                                                                             | Nothing to undo — the write already happened. Moving the shelf back is the only way back.                                 |
| Navigating away inside the app              | No effect. The sort and the shuffle are lost; the page comes back in Name order.                                                                                                                                                                                                                                                                                                                             | The arrangement is already written and is there when you return.                                                          |
| Reload                                      | No effect.                                                                                                                                                                                                                                                                                                                                                                                                   | The arrangement survives, unless storage was refused, in which case it is gone. The sort and the shuffle are always gone. |
| Backgrounded                                | No effect; nothing is in flight. On return the event, the pull counts, the trophies, the streak and the secret status all refetch on focus.                                                                                                                                                                                                                                                                  | No effect.                                                                                                                |
| Network lost mid-request                    | The page renders from whatever was cached. Card art that has not been fetched shows a placeholder with the player's initials; counters that never answered stay blank rather than showing zero.                                                                                                                                                                                                              | No effect. Arranging shelves works with the radio off.                                                                    |
| The request fails or times out              | A failed collection read leaves the device's own cards showing rather than disowning them, so the page degrades to "what this phone remembers". A failed set-name read means secret shelves fall back to plain labels. A failed roster read puts a "Couldn't read the roster just now." line and a Try again on the Roster shelf, rather than the "No participants yet." it used to share with an empty one. | No effect.                                                                                                                |
| The token expires or is cleared             | A member whose token has expired loses the server half: trophies, the dust chip and the collected counts stop resolving. The roster still renders. There is no retry storm — the collection query gives up after one refusal.                                                                                                                                                                                | No effect. The arrangement needs no token.                                                                                |
| Changed by someone else                     | A tier changing anywhere in the combine arrives over the event channel and redraws the affected cards live. A trade completing removes a card from your collection on the next read. A card leaving takes its shelf with it if it was the last one.                                                                                                                                                          | Same. A shelf that empties disappears from the page and keeps its place in the stored order, for when it comes back.      |
| A second tab or device                      | Another tab's arrangement is read on arrival. A second device shares the collection and nothing about the layout.                                                                                                                                                                                                                                                                                            | A shelf moved in another tab arrives and redraws this one.                                                                |
| Reduced motion or presentation mode changes | The foil layers stop or start. Nothing about the layout changes.                                                                                                                                                                                                                                                                                                                                             | Same. A trophy ceremony taking the screen leaves the page exactly as it was underneath.                                   |

## Interactions with other systems

**Who you have to be.** Nobody. Every read here either needs no identity or
degrades to nothing without one, and the page makes no writes a guard could
refuse. Identity only changes how much of the page has anything in it.

**Realtime.** One subscription matters here: the event channel, which redraws
tiers as results land. Pull counts, secrets, trophies and the streak deliberately
have no channel — broadcasting a pull would attach the puller's name to it — so
those refresh when the window regains focus, which for a once-a-day drop is
enough.

**Offline and reconnection.** The shelves, the arrangement and the roster render
from cache. Card art does not, and falls back to initials. Nothing on the page
needs a connection to be usable.

**Optimistic updates and rollback.** None. Every change this screen can make is
local and immediate; there is nothing in flight to roll back.

**The card economy.** The vault is where a spare shows up as "Pulled ×3" and
where a finish is finally visible on the tile. What you can do with a spare lives
elsewhere — see [milling and selling](../dust/milling-and-selling.md).

**Motion and sound.** Silent. No chime on any control here, and the tiles carry a
deliberately reduced foil. The one exception is a trophy ceremony arriving from
somewhere else, which takes the whole screen.

**Notifications and badges.** Two, both in the header: a coloured ring and dot on
the Open Pack button while today's pack is unopened, and an "Offer waiting" pill while
an unread trade offer is in. The Trade tab carries the same news permanently; the
pill exists because a tab's dot is easy to miss under a thumb on the screen you
are already looking at.

**Sharing.** Nothing on this screen is shareable. A single card is, from its own
page — see [a player card](a-player-card.md).

**The second device.** The collection follows a member; the arrangement, the
starred shelf, the sort and the trade-unread dot do not. Two phones on one
account show the same cards on two different layouts.

**Accessibility.** Each shelf is a headed region carrying its own count, and
while the vault is not being rearranged that header has one job — two targets a
thumb-width apart is the mistap the mode exists to remove. A move arrow that has
reached the end of the list is marked unavailable rather than genuinely disabled,
so a keyboard user does not lose their place mid-rearrange. A face-down slot
is one link, read out as "<player>, missing from your Vault" with the number of
collectors behind it when anybody is known to have the card, and the card back in it is
only a picture. Shelves can only be moved while every one of them is in sight: under a
search or a filter the switch is off and says why.

## Edge cases

- **A roster with nobody on it** says "No participants yet." A roster whose every
  card has been pinned upstairs says "Every card is pinned to Favourites." The
  two look identical in the markup and mean opposite things, so they are two
  states rather than one shrug.
- **A rolled-up shelf drops its cards from the page entirely** rather than hiding
  them, because every tile in one is running a foil layer. The Rearrange toggle
  only appears when there is more than one shelf to move.
- **A move at either end of the list does nothing** rather than wrapping. A wrap
  would send the shelf you are pushing upward to the very bottom, which reads as
  the app losing it.
- **A set you owned on your old phone** is dropped from the stored order rather
  than holding a gap nothing fills. A set this device has never seen falls in at
  the end, and moving it takes one tap.
- **Shuffle is not a sort.** It stays lit until you tap one of the four sorts, and
  tapping it again reshuffles. It is seeded on the event, so a result landing
  mid-shuffle does not reorder the grid under your thumb.
- **The Rarity sort never names a card you have not packed.** Locked slots all
  share one rank well clear of the real ones and fall back to the name tie-break,
  so they say nothing about each other — and while the collection is still
  reconciling the whole grid is one flat bucket in name order. A finish only ever
  breaks a tie inside a tier, so a platinum DNF cannot outrank a base champion.
- **A face-down slot still links to its player's page.** The detail page is gated
  too, and it is where somebody finds out what they are missing.
- **The secrets line, the packs line and the streak line are absent at zero**
  rather than showing a zero. "0 secrets pulled" would announce that a set exists
  at all.
- **A member on a new phone** who has not claimed again gets a line saying their
  secrets are on their name rather than on this handset — set once at claim and
  never cleared, so a collection does not appear to have silently vanished.
- **A trophy earned before the trophy table existed** prints no date. Each copy
  behind one predates the column that records when its current holder acquired
  it, so each carries only the day it was minted; reading that as a finish date
  would let eight people who finished across six weeks appear to finish the same
  afternoon, which is worse than saying nothing.

## Open questions and verification

- The order a shelf returns to after it has been emptied and comes back — a set
  whose last card was traded away and then traded back — was read from the merge
  rule rather than observed.
- The secret sheet swipes through every secret on the page in shelf order,
  including secrets on shelves that are currently rolled up. Whether that is
  intended, or whether a rolled-up shelf should drop out of the swipe, was not
  resolvable from the source.
- Whether the grid visibly settles once when the collection reconciles, and how
  long that takes on a real phone on a garden network, has not been watched.
- Whether a tier upgrading mid-combine visibly re-orders a Rarity-sorted grid
  under the user was read from the live-recompute path and not seen on race day.
- Assumption: no control on this screen writes to the server. Nothing in the
  route does, but the header's Open Pack button leads to a screen where the first
  thing that happens is a pack being dealt.

Verified against willyoubemyhero commit `b46f330`; secrets that could not be read and the way to the
whole roster were read again at `4bf1f05`, and both searches on 2026-12-28.
