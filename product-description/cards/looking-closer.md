# Looking closer

## Summary

Handling a card. A full-size card leans under your thumb, blooms its foil where
the light would catch it, magnifies to four times its size under a pinch, turns
over on a tap, and — once you have given the browser permission — follows the
phone itself as you tilt it. This document owns those four gestures and how they
divide the screen between them.

They only exist where there is one card to handle: the hero card on
[a player card](a-player-card.md) and the sheet that opens a secret from
[the vault](the-vault.md). Every other card in the app — a vault tile, a
filmstrip thumbnail, a card on the pack's reveal stand — is deliberately quieter,
because thirty cards each running a tilt is what makes a phone crawl.

Held up like this, on a player's page and on the Showcase, a card shows the whole of its print.
Nearly all prints are drawn in the card's own shape. A few of the older ones are taller or wider, with
lettering right along the edge: they stand whole in the card, and the card goes on beside them in the
soft colour of their own edge. On a shelf, in a pack and under a film they are trimmed to the card
like every other.

## The simple case

You are on a player's page. You put a thumb on the card and it immediately leans
away from you, from wherever you landed — you do not have to move for anything to
happen. Drag and it follows, instantly, with a band of foil sweeping across the
art and glints crawling over it at their own speed. Lift your thumb and it eases
back to flat and the foil fades out.

You tap it. It turns over — slowly out of the flat, quickly through edge-on,
settling a few degrees past its mark and rocking back — and the stat panel is
facing you. You tap again and it comes back, with a specular pass across the
front as it lands.

You pinch. The card grows under your fingers, and the point between them stays
where it is. Now the card no longer leans; the frame owns your finger, and
dragging pans the magnified art instead. Double tap and you are back at 1x.

## Which gesture wins

The card and the magnifier around it are two separate things, and they divide the
screen by state rather than by area.

| At 1x                                          | Magnified                           |
| ---------------------------------------------- | ----------------------------------- |
| The card leans under a finger or a mouse       | The card is flat and inert          |
| A finger that rests first tilts it any way     | A drag pans the card                |
| A swipe up or down scrolls what is under it    | A drag pans the card                |
| A fast horizontal swipe steps to the next card | A drag is a pan and never navigates |
| A tap turns the card over                      | A tap still turns the card over     |
| A double tap magnifies to 2.4x                 | A double tap returns to 1x          |

A card on its own screen has its words, its copies and its print details under it, and with those open
it is most of what a thumb can reach. So a swipe that starts on the art scrolls the page, both ways and
at its own speed. The card keeps what the page has no use for: a finger that stayed put for about a third
of a second before it moved, every drag where there is nothing left over to scroll, and a pull down at
the very top, which is still the way out. A finger that rested first has the card until it lifts: however
fast that drag ends, it neither closes the card nor turns to the next one. A mouse that has leaned the
card about does not turn it over by letting go.

The next card starts at its top, with the way back and the whole card in sight and nothing under it
unfolded, however far down the last one was read and whichever way it was asked for. It stays there while
a scroll that was still running on the last one dies away, and takes the first touch or key of its own. Another copy of the
same card is another card here. The same one read again from the server is not, and stays where it is.

> Technical note: a browser decides once, at the start of a gesture, whether it owns the pan, and never
> hands one back. The first move of a drag is therefore where the card says whether it wants it. Leaving
> every vertical drag to the browser had been tried, and produced the complaint that "holding it barely
> tilts". Claiming every one of them came after that, and left a page that would not scroll. The Show
> stage and the pack's reveal have nothing to scroll and still claim the whole gesture.

## The interaction, event by event

```mermaid
stateDiagram-v2
    [*] --> resting
    resting --> leaning : finger down, or a mouse over the card
    leaning --> resting : lift (eases home)
    resting --> turning : tap, or the Flip control
    turning --> resting : the turn finishes
    resting --> magnified : pinch, double tap, or the + button
    magnified --> panning : drag
    panning --> magnified : lift
    magnified --> resting : double tap, the reset button, or pinching back
    resting --> gyroLeaning : turn Tilt on (permission granted)
    gyroLeaning --> resting : turn Tilt off (eases home)
```

### Arrive

The card arrives flat, face up, at 1x, with the device tilt off. None of that is
remembered between visits, and stepping from one card to the next resets the face
without resetting Tilt.

The card measures itself once as it mounts so that the first lean already sits at
the right camera distance instead of popping there on the first frame. Nothing
else is decided on arrival: there is no permission asked for, no setting read,
and no request made by any of this.

The tier decides how the card behaves at rest. A champion, a podium card and a
secret crawl gently on their own; the other tiers sit still until touched. Any
resting animation is dropped the moment a finger takes over, and never runs at
thumbnail size or under reduced motion.

Opened full screen out of the vault, a card has a previous and a next one as soon as there are two of
its kind on the page. A card that is the only one of its kind has no arrows. Where there is room
beside the card the two arrows stand there. Where there is not, as on most phones, they stand in the
row of buttons under it, with Flip and Zoom: never on the card, which stays as big as it is. Each is
a full 44 pixels in both places, and the arrow keys do the same.

Under the card the name comes first, and under the name the set and the level or finish of your copy.
When the two don't fit side by side the level takes a line of its own, and no line begins with a
slash. A card in the Showcase says "In your Showcase" with a Remove beside it. Any other has the
button that puts it there.

A secret says who is on it in a line of its own under the name, when an admin has written that down.
One line of the card's own stands there too: the line it was given, or else a short quote it carries,
and then **What the card says** stands over Print details. It is the card's small print, set to be
read: what the card calls itself, its line in large letters, the stats in a column with their figures
under one another, and the scouting report and whatever else is on it as prose. The words are the
card's own, and none is added or left out. It is all text, so it grows with the phone's own and a
screen reader reads the same card. Both are only there on a card you hold.

Of a card you have more than once, the line over Print details says how many: "2 copies", with "Both
Rare" under it. Where they are not all alike it is a button that names them from the plainest up, "View
both · Rare and Mythic", or "View all three". It opens them over the card, one after the other in
the same size, starting at the one that was up. Nothing can be done in there but look, turn, tilt and zoom.
Back, a swipe down, Escape and the phone's own Back are the card's details again as they were, with the
line in focus. It says nothing about which copy came first. A page that could not read all of the
copies says the plain number, and so does a guest's phone about a player's card. A guest's secrets
have the button like anybody's. The binder still has one tile for the card. For a copy a
pack held that has left since, the line is "View your Rare": the print from the pack stays what it was,
and the other one is a press away.

**Also in your Vault** stands there too, where you hold a card that belongs with this one, with the names
of what it is: the team under a player, the players under a team, whoever a pet lives with under the pet
and the other way round. It opens them over the card in the same size, to look at, turn, tilt and zoom
and nothing else, and every way back is the card again with the line in focus. Somebody who is on two
different cards is there with both, and each card is there once, at the best level held of it: its other
levels are behind the card's own "View both" in the Vault. Two cards
belong together when each of them says the other's name among the names an editor wrote down for it, or
when one of them says the other's whole name. A first name that only one of them says is not enough:
two Danas are two people. Nor is a whole name where the two share their first or last word, since that is
mostly one person spelled two ways: "Kit and Wren" that says "Kit Cobble" is not under Kit Cobble until
Kit Cobble's card says "Kit and Wren" too. Another card with the very same name as the
open one is not in there, because the search finds those.
The line is only ever made of cards you hold. Where you have none it is not there, and nothing says that
one exists. It is not on a card you have not found, or on a copy that has left since its pack.

**Print details** is shut until it is pressed. It has the level or finish with its base chance, and
how many copies you hold, where the line above has not said so. Looking at one of several it says how
many are like it: "1 of your 2 copies". A secret also has the day the (oldest) one was pulled, with "Not always the one shown here" where the copies
differ, and how many collectors hold the card now. A roster card has no day, and its holders are only on the card's own
page: full screen the line is left out. The chance is always explained. It is the chance of that level
or finish on a standard roll, and not the chance of drawing this card, and under a secret's it says that
a reward with a guaranteed level has better odds. A number nobody could read is left out. One holder is
"1 current holder", and nobody is ever told they are the only one.

**Leave a note** stands with the button for the Showcase, over the details. It opens the sheet for an
edition note: a friend types up to 60 characters there or draws with a finger, or the card's owner puts
down a memory. Undo takes back the last line of a drawing. After Done the sheet asks "Keep this one?",
for whoever the phone belongs to, and only Keep it keeps it. From then on the button says **View note**,
without a word of what is in it, and opens the note again, to write another or to erase it. Erasing asks
first.

A browser that is full, or blocks storage, can refuse to save it. The sheet then stays up with the note
in it and says so: **Try again**, leave it under the card for now, or don't keep it. Left there it can be
shown for as long as the page is open, reloading or closing the app loses it, and the sheet says that
again the next time the note is opened. A note that was saved before is never given up for one that was
not. A note the phone will not erase is off the card for now and comes back when the app is closed: the
sheet says that too, with Try again. The Showcase does the same with a display or a title it could not save.

Held up on the quiet stage the card starts without its note. **Show note** in the bar at the top brings
it out on a strip of paper under that one card, and Hide note puts it away. The next card, and the next
time the card is held up, start without it again. Until it is asked for it is not on the page in any
form, a screen reader's included. Clearing the buttons with a tap leaves it as it was. Art only puts it
away: the tap that brings the buttons back does not bring the note, and Show note does. That is about
what is on the glass and no lock, because whoever holds the phone can press Show note.

It is a note and not a signature: nobody is named, and the app does not say who wrote it. It belongs
to the card and not to one copy of it, because the vault knows how many of a card somebody holds and
not which one was on the table. It is kept in this browser, under whoever is using the phone. No
server gets it, and it is no part of the print, the back, a price, a trade or a shared picture. The sheet
says so before anything is written, and says what loses it: clearing the browser, and signing in
with another name. A guest's notes stay behind with the guest, and
[somebody who claims a name as that guest](../accounts/keeping-your-cards.md#what-stays-on-the-phone)
is offered a copy. If the card is traded away its note is out of sight, and there again if the card
comes back. Under "This device" on You and in the menu Erase takes every note of whoever is using the
phone, with an Undo. Notes kept under other names there are counted on a line of their own, and
**Erase everyone's** asks before it takes them.

Coming back to the held-up card from a page further on, the same card is up again, face up and at its
own size. While the cards are still being read it says "Getting your cards out…", and when they would
not come "Couldn't get your cards out" with **Try again**: a read that failed is never taken for a card
that has left the vault. Back and Escape put it away from either. If somebody else has signed in on the
phone meanwhile, from another tab, it goes away by itself.

### Leave without acting

Nothing is recorded. Tilting, zooming, flipping and reading Print details write nothing, tell
nobody and are gone the moment you leave the screen. There is no "last viewed
face" and no zoom that survives a reload. Only Add to Showcase, Remove and a kept note keep anything.

### The tap that starts something

**Add to Showcase** and **Remove** change the display at once and keep it on this device. With three
cards up already, Add asks "Which card comes off?" first, and the new card takes the very place of the
one that is picked. What was done is said where the button was, with an Undo that puts the display back
as it stood, order and featured card included, until you turn to another card. Nothing is sent
anywhere. A phone that will not store anything keeps the change until the app is closed, and says so
beside a Try again, after an Undo too.

Of the ways to handle a card only **Tilt** asks for something, and only on a phone that gates motion
access.

Tapping Tilt asks the browser for permission to read the device's orientation.
That prompt has to come from a tap, which is exactly why the control is a chip
rather than something that turns itself on. Grant it and the card starts
following the handset. Deny it and a message says "Motion access denied" and the
chip stays off; there is no second prompt, because that decision belongs to the
browser from then on.

On everything else the chip simply turns on, with no prompt at all — which is
also true on a laptop with no gyroscope in it, where Tilt reports success and
then nothing happens.

### While it runs

The card tracks the finger with no easing at all, on purpose: easing here reads
as the card dragging behind your hand. The ease only appears on the way home,
which is why letting go feels like putting something down rather than dropping
it.

A single tap does not turn the card over immediately. It is held for a third of a
second in case a second tap is coming, because otherwise the first half of a
double tap would flip the card on its way to magnifying it. That wait belongs to the card that was tapped.
Turn to the next one inside it and nothing turns over: the next card lands face up, its first tap is its
own, and a tap on each never adds up to a double one.

While Tilt is on, the first reading taken is treated as level. The card is
oriented to however you happen to be holding the phone — standing at the bar,
lying on a couch — and about thirty degrees of roll sweeps it corner to corner.

The turn itself takes half a second: slow to leave the flat, quick through
edge-on, and it settles about three degrees past its mark before coming back. A
card that arrives exactly on its mark and stops reads as a number being
interpolated; one that overshoots and rocks reads as an object with mass. Light
runs across the edge as it turns and a specular pass crosses the face as it
lands, but **only on the way to the front** — turning a card back over to read
its stats is navigation, and celebrating somebody checking a number would be
wrong.

### It settles

The card is flat, or magnified and panned to wherever you left it, showing
whichever face you left showing. Nothing is written and nothing is confirmed.

Turning Tilt off eases the card home rather than leaving it cocked over with the
foil still lit. Stepping to another card resets the face and the zoom. Leaving
the screen resets everything.

## Modifiers

| Modifier                                                          | At arrival                                                                                                                                                                                                                                                                                                                                                          | Changed during                                                                                                                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who you are (guest · member · account · commissioner)             | No effect. Handling a card asks for no identity. What identity decides is whether there is a face-up card to handle — a card you have not pulled has no magnifier around it at all, because there is nothing to pinch.                                                                                                                                              | A held-up card goes away when somebody else signs in, from another tab.                                                                                                |
| The event's state (before the combine · running · finished)       | The tier decides the foil pattern, the bezel, the resting crawl and the chime, so a card's behaviour changes as its tier does.                                                                                                                                                                                                                                      | A tier changing mid-combine redraws the card without interrupting a gesture in progress.                                                                               |
| Dust switched on or off                                           | No effect.                                                                                                                                                                                                                                                                                                                                                          | No effect.                                                                                                                                                             |
| The device (phone · desktop · reduced motion · presentation mode) | On a mouse, hover alone tilts and there is no permission prompt anywhere. On a phone the card must be touched, and a thumb's travel is amplified because a thumb wiggles a centimetre where a mouse sweeps the whole card. Reduced motion switches off the tilt, the resting crawl, the foil bloom and the turn's animation — a card still changes face, instantly. | Reduced motion is a live subscription: flipping the OS setting while a card is on screen takes effect immediately, and does not itself count as the card turning over. |

## Cancel and interrupt

This is about handling a card. What Add to Showcase or Remove changed is already kept by the time any
of these happens, and stays.

| Event                                       | Before anything is stored                                                                                                                                                                  | After                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| Back, or closing a sheet                    | The card eases home. Nothing is lost, because nothing was held.                                                                                                                            | Not applicable — nothing about handling a card is stored. |
| Navigating away inside the app              | The zoom and the face reset. Tilt survives, because it belongs to the page rather than to the card.                                                                                        | Same.                                                     |
| Reload                                      | Everything resets: flat, face up, 1x, Tilt off. On a phone the motion permission itself is remembered by the browser, so turning Tilt back on may not prompt again.                        | Same.                                                     |
| Backgrounded                                | The card stops receiving orientation events and any animation pauses. It resumes where it was.                                                                                             | Same.                                                     |
| Network lost mid-request                    | No effect. None of these gestures makes a request. A card whose art never arrived shows the player's initials and still tilts, zooms and turns.                                            | No effect.                                                |
| The request fails or times out              | Not applicable. Where the artwork itself fails, the card steps down through smaller renditions before giving up, so a stalled fetch is usually invisible.                                  | Not applicable.                                           |
| The token expires or is cleared             | No effect on the gestures. A member's card can become a face-down slot underneath them, which removes the magnifier because there is nothing to look at.                                   | Not applicable.                                           |
| Changed by someone else                     | A tier arriving over realtime restyles the card mid-gesture. It does not interrupt a drag, a pinch or a turn.                                                                              | Not applicable.                                           |
| A second tab or device                      | Two tabs handle their own cards, and only the sound setting crosses between them. Somebody else signing in from the other tab puts a held-up card away.                                    | Not applicable.                                           |
| Reduced motion or presentation mode changes | Reduced motion switching on mid-drag stops the card responding and it stays where the last frame put it until released. A ceremony taking the screen leaves the card as it was underneath. | Not applicable.                                           |

## Interactions with other systems

**Who you have to be.** Nobody. There is no guard, because there is no server
call — this is the largest interactive surface in the app that never touches the
database.

**Realtime.** None of its own. A tier arriving over the event channel changes how
the card looks while you are holding it.

**Offline and reconnection.** Fully functional offline, art permitting.

**Optimistic updates and rollback.** Not applicable.

**The card economy.** The finish adds an inner metal frame and a second glow on
top of the tier's, so both axes are visible at once; the tier's own glow is never
taken away to make room. A secret's prism edge traces the bezel and rides along
on both faces.

**Motion and sound.** The turn plays a card-stock sound where the card handles
its own tap. The Sound chip on a player's page mutes every card sound in the app
for this device, and unmuting is itself the tap that unlocks audio on browsers
that keep it suspended. Reduced motion silences everything and flattens the turn
to an instant change of face. While
[an introduction](the-vault.md#a-secrets-introduction) plays over the card, the card
itself does not lean, turn or step.

**Notifications and badges.** None.

**Sharing.** The exported image is a composed graphic, not a screenshot: it does
not carry the tilt, the zoom or the face you left the card on.

**The second device.** Nothing is shared. Motion permission in particular is per
browser, so granting it on a phone says nothing about a tablet.

**Accessibility.** The card is a button that reports which face is showing, so a
screen reader announces the change on the control the user just operated. Its
label names the player, the tier and the finish, and says the card can be
pressed to flip. Enter and Space turn it over. Every zoom and step control has a
name. The foil, the sparkle, the prism edge and the metal frame are all hidden
from assistive technology — they are decoration and nothing else.

## Edge cases

- **A generated back takes only the glare**, not the full foil, so the stats on it
  stay legible. Uploaded back artwork gets the whole treatment.
- **A pinch that ends with one finger still down** hands straight over to panning
  rather than making you lift and touch again.
- **A magnified card cannot be panned into empty space.** The offset is clamped so
  the frame always shows card.
- **A trackpad pinch and a wheel** both zoom; once magnified, an ordinary scroll
  over the card keeps zooming rather than scrolling the page out from under it.
- **A card thrown sideways** steps to the next card on the surfaces that offer
  one. On the pack's reveal stand only a throw to the left does, and only once the
  card is face up. The card follows the finger through it, as long as the finger
  sets off sideways soon after landing. One that rests on the card first only leans
  it, though a quick throw from there still steps on when it lifts. A finger that
  turns back by more than a wobble, about 24px, is moving the card about instead:
  the card returns to its place and leans until you lift. Under reduced motion the
  card never follows and turning back is not noticed, so only where the finger lifts,
  and how soon, counts. A throw that the system interrupts — an app switch, an
  incoming call — is deliberately not completed, because it is an interaction the
  user abandoned.
- **A secret opened from the vault swipes to the next secret you hold** rather
  than to a roster card, and always arrives face up however the last one was
  left.
- **Turning Tilt on twice** is a toggle: the second tap turns it off and the card
  eases home.
- **A device with no gyroscope** still lets Tilt switch on. Nothing happens, and
  nothing says so.
- **Reduced motion makes Tilt inert** even when it is switched on and permitted.

## Open questions and verification

- The permission prompt is the single most worthwhile thing here to check by
  hand, on a real phone, both granted and denied — including what happens on a
  second visit after a denial, which the source cannot answer because the answer
  belongs to the browser.
- Turning the card over on a player's page and in the secret sheet makes no
  sound. The sound exists and fires where the card handles its own tap, but the
  magnifier around it takes the tap first, so on both full-size surfaces it is
  never reached. Raised for triage.
- Tilt reporting success on a device with no motion sensor was read from the
  feature detection and not observed. A chip that lights up and does nothing is
  worth a product decision.
- That a card on the reveal stand moves without jumping was measured in a desktop
  browser with synthetic touches, not on a phone.
- Whether the tilt genuinely tracks without lag on an older phone, with the foil
  layers mounted, has not been measured.
- Whether the overshoot at the end of a turn reads as mass rather than as a
  wobble is a design intent stated in the source and has not been watched
  outdoors, which is where this app is used.

Verified against willyoubemyhero commit `b46f330`; the arrows and the line under the card were read
again at `4bf1f05`, Print details and the Showcase line on 2026-12-28, and turning to the next card and a
finger that rests on 2026-12-29.
