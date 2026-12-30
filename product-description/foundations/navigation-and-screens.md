# Navigation and screens

## Summary

The app is a shell with a bar at the top, a dock at the bottom of a phone, and one
screen between them. The dock is the everyday app: the cards. Everything about the
combine lives one tap further, on your own page and behind the menu button. This
document owns the shape of that: which screens the dock reaches, which it does not,
what a tab lights up for, and what survives moving between screens.

## The simple case

At the bottom of a phone is a dock of tabs. Four of them, or five when the
commissioner has switched dust on:

**Vault · Trade · Packs · (Market) · You**

Packs stands in the middle and is a picture of the foil pack itself, raised out of the
bar. Vault is your collection, Trade the offers waiting for you, Market the shelf where
dust is spent, and You your collector pass, streak, sets, account and settings.

At the top is the Nobody Famous mark, which is also a link to the vault. On the right are
your dust balance, when dust is on, and the menu button. The menu holds your pass, Board,
League and Awards, and this phone's four switches: sound, haptics, tilt and reduce motion.

From 960 px wide there is no dock. The same tabs stand in the top bar.

Until the app is installed, a round badge offers to install it. It is put there by an
outside service, once per page load however many screens somebody goes to. It stands
at the bottom right, above the dock, under any sheet or dialog, and it is gone while a
card, a pack or an introduction has the whole screen. It comes back when the last of
those closes.

Tapping a tab replaces the screen between the bars. The bars stay, with one exception:
the pack screen has no bars at all. It has its own way back to the vault and a sound
button, and nothing else to tap but the pack.

## Why the dock holds what it holds

The combine is a week a year and the collection is every other day of it, so every place
in the dock belongs to the cards. Board and League stood there too, and spent two of six
tabs all year on one weekend. They are now rows in the menu and under **Clubhouse** on
You, each with a line saying what it is for, and two tabs at the head of their own
screens lead from one to the other.

The Market tab appears only while dust is switched on, and that is a deliberate trade
worth naming: the dock reflows from four places to five when the switch flips. A tab that
is present but dead for most of the year is the worse of the two, and the switch is a
once-a-season action rather than something a player sees move under their thumb.

The commissioner can hide Trade, Packs, Board and League. A hidden row leaves the dock,
the menu and You together. The vault and your own page cannot be hidden: one is the way
back to the cards and the other is where you sign in.

## Which tab lights

The longest whole-segment prefix wins. The card screens are nested under one
path, so a naive prefix test would light two tabs at once: the market sits under
the vault's path. Longest-match settles it. The market lights Market, a player's card
lights Vault, and Board and League light nothing.

Whole segments only, so a future path that merely starts with the same letters
never lights a tab on the strength of a prefix that stops mid-word.

## The League hub

Five rows: Live (race-day timing), Order (running order), Draft (pick
selection), Awards (league superlatives) and Analytics (stats and the recap
archive).

Awards is also in the menu and on You. The other four are the _only_ way into those
screens from inside the app. A row quietly dropped from the hub strands a whole screen at
a URL nobody can reach, which is the one failure a hub is worst at showing you.

The recap archive has no row of its own. It already lives on the Analytics
screen, and a second door to one room reads as two rooms. The admin console is a small
link at the foot of the hub.

## The interaction, event by event

```mermaid
stateDiagram-v2
    [*] --> onAScreen
    onAScreen --> onAScreen : tap a tab (the screen swaps, the bars stay)
    onAScreen --> menu : tap the menu button
    menu --> onAScreen : tap a row, swipe it down or press Escape
    onAScreen --> pack : tap Packs (the bars go)
    pack --> onAScreen : tap Vault (the bars come back)
    onAScreen --> presenting : a screen takes the whole device
    presenting --> onAScreen : the ceremony ends
```

### Arrive

The shell mounts once and stays. It asks four questions of its own on every screen (is a
trade offer waiting, is today's pack unopened, is dust on, how much do you hold) and
each is answered from a cache the screen you are on has usually already filled,
so the bar costs no extra round trip on most pages.

The root path is not a screen. It redirects to the vault. It exists because "/"
is the link people actually paste, and it is what a link preview is built from.

The page is drawn a moment before its buttons work. A link answers in that moment anyway,
and a tap on the menu button is remembered and opens the menu as soon as it can.

### Leave without acting

Nothing is recorded. There is no analytics event for opening a screen.

### The tap that starts something

Tapping a tab is a client-side navigation. Nothing is written, nothing is
confirmed, and there is no unsaved-changes prompt anywhere in this app: no
screen holds a draft that a navigation could lose, with the single exception of a
pack mid-reveal, which persists its own position and resumes exactly where it
was.

A card tapped in the vault flies out of its sleeve to the card page and back again, where
the browser can do it and motion is not reduced. Every other screen simply appears.

### While it runs

The new screen mounts and asks for what it needs. Data already in the cache
renders immediately; the rest arrives after. Any realtime channel the old screen
held is not closed immediately — a route change unmounts the old page before
mounting the new one, so the subscriber count dips to zero for a tick, and
closing the socket there would cost a reconnect and a window where changes land
unseen.

### It settles

The new screen is up, the tab is lit, the bars are unchanged.

## Presentation mode

A screen playing something cinematic, such as a finished set or an introduction, raises a flag,
and both bars fade to nothing and become inert. They are faded and disabled
rather than unmounted, because unmounting the header reflows every page under it
and the flag flips mid-ceremony.

Fading _out_ is part of the ceremony taking the screen; coming back is not. The
bars become reachable again the instant the flag clears, because a 300ms fade-in
would leave the nav tappable and focusable while it was still invisible.

## Sheets

A sheet comes up from the bottom of the screen and has the keyboard and a screen reader for as long
as it is up. It is announced by its title, Tab goes on to the first thing in it and stays inside, and
Escape shuts it. No field is chosen by itself, so a phone does not bring its keyboard up. Closed,
the focus is back on the button that opened it.

## Modifiers

| Modifier                                                          | At arrival                                                                                                                                                              | Changed during                                                                 |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Who you are (guest · member · account · commissioner)             | The tabs are the same for everybody. You changes: sign in or out, choose or switch a player. Gated screens are reachable and state their gate rather than being hidden. | Signing in or claiming redraws You in place.                                   |
| The event's state                                                 | No effect on the dock. The League rows all exist whether or not a combine is running; each screen says what it has.                                                     | No effect.                                                                     |
| Dust switched on or off                                           | Decides whether the Market tab and the balance at the top exist: four places or five.                                                                                   | The bar reflows live if the switch is flipped while somebody is looking at it. |
| The device (phone · desktop · reduced motion · presentation mode) | A dock on a phone, the same tabs in the top bar from 960 px. Presentation mode fades and disables both bars.                                                            | Reduced motion removes the fade; the bars still become inert.                  |

## Cancel and interrupt

| Event                                       | Before navigating                                                           | While the new screen loads                                                           |
| ------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Back, or closing a sheet                    | Returns to the previous screen. No prompt, because nothing is ever unsaved. | Back during a load lands on the previous screen; the abandoned request is discarded. |
| Navigating away inside the app              | This is the interaction.                                                    | Tapping a second tab supersedes the first.                                           |
| Reload                                      | The current URL is what comes back.                                         | Same.                                                                                |
| Backgrounded                                | No effect.                                                                  | The load resumes on return.                                                          |
| Network lost mid-request                    | Navigation still works — it is client-side.                                 | The screen shows its own error or empty state.                                       |
| The request fails or times out              | No effect on navigation.                                                    | Each screen reports its own failure; the shell does not.                             |
| The token expires or is cleared             | You changes and gated screens start showing their gate.                     | Same.                                                                                |
| Changed by someone else                     | A trade arriving lights a dot on the Trade tab wherever you are.            | Same.                                                                                |
| A second tab or device                      | Independent. Each browser tab has its own navigation.                       | Same.                                                                                |
| Reduced motion or presentation mode changes | A ceremony starting fades the bars out under you.                           | Same.                                                                                |

## Interactions with other systems

**Who you have to be.** Nothing in the dock or the menu is gated. Gated screens are
reachable and explain themselves; the admin console is a small link at the foot of League
because it is PIN-gated.

**Realtime.** The bar holds the app's realtime subscription for trade nudges,
because it is the one component mounted on every screen.

**Offline and reconnection.** Navigation is entirely client-side and works
offline. What breaks is what each screen needs.

**Optimistic updates and rollback.** None.

**The card economy.** The dust switch adds the Market tab and the balance in the top bar,
which is a link to the market.

**Motion and sound.** The menu slides up, a card flies to its page, and presentation mode
fades the bars. The four switches in the menu are the same ones as on You.

**Notifications and badges.** Two independent dots on two different tabs: a trade
offer waiting on Trade, an unopened or half-open pack on Packs. Each names its own thing for a
screen reader rather than sharing a generic "something is waiting". See
[notifications and badges](../cross-cutting/notifications-and-badges.md).

**Sharing.** Every screen has its own link preview text. The root path's preview
is the vault's, because that is the link people paste.

**The second device.** Nothing about navigation is synchronised.

**Accessibility.** The badge dot itself is hidden from assistive technology; the
wording on the tab carries the whole message. Under presentation mode the bars
are made genuinely inert rather than merely invisible, so a thumb or a tab key
cannot reach chrome that has been dimmed to nothing.

## Edge cases

- **A screen with no row.** Reachable only by URL. The hub's contents are tested
  precisely because dropping a row strands a screen silently.
- **The dust switch flipping while somebody is mid-tap.** The dock reflows from
  four places to five under their thumb. This is accepted as the cost of not
  carrying a dead tab all year.
- **The root path.** Never a destination, always a redirect, but it carries its
  own link-preview text because it is the URL people share.
- **The TV board and a recap.** Both are screens without a tab and without a
  row in the hub: one is opened deliberately on a big screen, the other is a link to an
  archived combine.
- **A pack mid-reveal.** The only screen in the app where leaving loses a
  position — and it does not, because the position is written as it goes.

## Open questions and verification

- That the bar costs no extra round trip on pages that already hold the event was
  read from the shared query keys, not measured.
- The reflow when the dust switch flips was read from the tab list and has not
  been watched live.
- Whether the realtime grace period is visible to a user — a change landing
  during a fast route change — has not been tested.
- Assumption: no screen in the app holds unsaved input across a navigation. Every
  form was checked at this commit; a future one would need a prompt this app has
  no pattern for.

Rewritten for the Nobody Famous redesign and read against commit `4f076bc`.
