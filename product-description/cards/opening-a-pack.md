# Opening a pack

## Summary

From the moment the rip commits to the moment you walk off the end of the reveal
stand, the pack owns the whole screen. Two stages sit inside that: the
**ceremony**, which is the rest of the rip and the cards leaving the pack, and
the **reveal**, which is one card at a time on a stand, face-down until you turn
it.

What happens before the commit is [the sealed pack](the-sealed-pack.md); what
happens after you step off the end is [what you pulled](what-you-pulled.md). What
a secret is and how one gets into the pack is
[secrets in the pack](the-daily-secret.md); how the stand treats one is described
here, because it is the reveal stand's business.

## The simple case

The rip finishes travelling on its own. The strip comes away and flies off, light
escapes the mouth of the pack, and the cards rise out still stacked while the
empty wrapper crumples and drops off the screen. They spread into a fan hanging
in front of you, hold there for a beat, then square up into a deck.

The stand takes over. One card, face-down, on a mark in the middle of the screen.
Tap it. If it is a card you did not have, or better than the one you have, light
builds up behind it, one step at a time, and stops at what the card is. Then it
turns: a chime, the card's foil, its name, a stamp in the corner saying NEW or
↑ GOLD or ×3, and confetti if the pull deserved it. Tap Next and the following
card arrives face-down. Do that three times and you walk off the end into the
columns.

Any of the three can be a secret. You find out on the stand: the room goes dark
around the face-down card and its edge starts to breathe.

There is a Skip control on screen throughout, for anyone who has seen it enough
times.

## The ceremony

There are two of them, because there are
[two packs](the-sealed-pack.md#two-packs), and whichever one you tore is the one
that opens. They deal the same cards at the same moment, leave the same deck on
the same mark, and draw on the same sounds. One rule holds for both: **every phase
has something that is changing**.

### The foil pack

About three seconds, and all of it is one piece of foil.

| From  | What is happening                                                                                     |
| ----- | ----------------------------------------------------------------------------------------------------- |
| 0 s   | The tear runs on to the far edge from wherever the finger got it to, at about the speed it was pulled |
| 0.3 s | The strip is off and thrown clear; light comes up inside the pack                                     |
| 0.4 s | The cards rise out of the mouth, between the front of the wrapper and the back of it                  |
| 1.1 s | The wrapper is let go of: it crumples and falls off the bottom of the screen                          |
| 1.3 s | The cards spread into the fan                                                                         |
| 2.6 s | They square up into a deck on the stand's mark                                                        |
| 3.1 s | The stand owns the screen                                                                             |

If the browser loses its graphics part-way through, the ceremony ends there and
the stand takes over. The cards were dealt at the rip.

### The plain pack

Nine phases, about four seconds in total.

| Phase      | What is happening                                                        |
| ---------- | ------------------------------------------------------------------------ |
| anticipate | The pack takes the strain — a squash, before anything comes apart        |
| seam       | The seam lights and builds; the tear line is under tension, not yet open |
| rip        | The rip finishes travelling on its own, from wherever the finger stopped |
| peel       | The strip breaks into shards and tumbles away; light escapes the mouth   |
| launch     | Cards rise out of the mouth, still stacked                               |
| fan        | They spread into an arc hovering in front of the viewer                  |
| hold       | A beat where nothing moves, so the fan can be looked at                  |
| handoff    | They square up into a deck on the stand's mark                           |
| done       | Off the end — the stand owns the screen                                  |

> Technical note: the ceremony exists because the tear used to commit at 60% of
> the drag and unmount the wrapper on that same frame, so the strip never
> travelled the rest of the width and never came off. What the user saw was a
> crease.

Two pieces of that second table are worth knowing because they are the difference
between the sequence reading well and reading badly. There is no phase in which
the pack is simply open and lit with nothing coming out of it — a held frame by
definition, which made the whole thing read as a slideshow being clicked through.
And the handoff is exactly long enough for the deck's spring to settle, because a
shorter one hands the stand a deck that is still moving, which is a visible jump
on the one frame both are on screen.

### In both

The cards come out in two stages rather than one long move from inside the pack
to the spread fan: cards that come _out_ and then _open_ read as a pack being
emptied, where a single move reads as a fan that happened to start small.

The fan is three identical backs, every day. It knows nothing about which cards
are coming and gives nothing away — a secret used to fly out wearing its rainbow
bezel, and that was a tell.

Each card carries a small amount of seeded jitter — a couple of degrees off its
own angle, a slightly different spring — so the fan reads as a hand somebody is
holding rather than as something machined. It is seeded off the pack, so a given
pack always opens the same way and a re-render mid-flight cannot re-roll a card's
angle underneath it.

Skip is under the pack for the whole of it, and cuts straight to the stand. So
does a tap on the pack, once the strip is off: about a quarter of a second in, so
the end of the tear is never taken for one.

Reduced motion silences the ceremony entirely. The pack still opens and the cards
are still dealt; only the production is skipped.

## The interaction, event by event

The unit here is one card's turn on the stand.

```mermaid
stateDiagram-v2
    [*] --> faceDown
    faceDown --> holding : tap the card
    holding --> faceUp : the climb ends (commit: the pull is recorded)
    faceUp --> faceDown : tap Next (the cursor advances)
    faceUp --> [*] : Next past the end
```

### Arrive

The ceremony hands over a deck on the stand's mark, and the stand mounts its
first card face-down on that same mark. Arriving at a pack you already tore skips
all of that and lands you on the card you were looking at — including one you had
turned but not pressed Next on.

Which card is on the stand, and how many are left, is decided here: three steps,
whatever kind of card is in each. If the server has not answered yet the stand
shows a pulsing back where the first card will be, and an inline retry if it
never does.

### Leave without acting

Nothing is recorded by looking. A card that is face-down stays face-down, the
position is already written, and coming back resumes exactly here.

The cards themselves are a different matter: the pack was dealt at the rip and a
member's copies were minted then, so leaving without turning anything does not
give the cards back. See [the sealed pack](the-sealed-pack.md#the-tap-that-starts-something).

### The tap that starts something

Tapping the face-down card. Everything about that card's turn is decided at that
instant: whether it holds first and for how long, which chime will play, which burst fires if
any, what the stamp in the corner says, and whether a second cue rides over the
top of the first for a special finish.

The tap is latched synchronously rather than through state, because neither a
second tap in the same tick nor a tap during the hold that follows is visible in
the revealed list yet.

### While it runs

A card worth waiting for holds face-down while
[the light behind it climbs](#the-climb): every secret, and any roster card that
is new to you or better than yours. A plain duplicate turns straight over. For
the whole of the hold the card is not tappable — tapping it used to be enough to
run the entire sequence twice over one card.

The next card will not take a tap until this one's face has arrived and its
celebration has been paid. "Reveal all" waits for the same thing, so it never
moves on from a card nobody has seen the front of.

Nothing else on the screen is disabled. The Skip control is still there, and the
nav bars are faded and inert because a ceremony has the device.

### It settles

The card turns, the chime plays, and the pull is written into this device's
collection. The confetti waits for the face to be there, and a card
stepped past before then gets none. The cursor does **not**
move: a card you have not looked at yet is
not a card you are done with, so the run waits for Next.

Next slides that card off to the left, or carries on from where a finger threw it. The next
one is in sight from the start: it was lying behind, and straightens up as the last one
leaves it. After the last card the button says "Finish pack", and that card flies to its
place in the recap while the dark room gives way to the page.

In the recap's fan the middle card lies over its neighbours. When the pack held one big find, a
Legendary secret you did not have, that card keeps a gold edge there, wherever it was dealt. Two
big finds, a Legendary you already had, or a card still face down leave the fan plain.

A roster card whose finish the server did not mint — the daily cap was reached —
settles as Standard and claims nothing.

## The reveal stand

**The cursor advances only when you say so.** Revealing a card does not move it
on, because a card you have not looked at yet is not a card you are done with.
Walking off the end is what hands over to the columns.

**A card holds face-down before it turns.** That hold is load-bearing rather than
decorative: it is what forces the cursor move and the reveal into separate
renders. Batched together, the stand mounts the card already face-up and there is
no flip to see.

**The hold refuses taps, and answering them used to be a bug.** For the whole
of it the card is still face-down but not tappable. A second tap started an
entire second ceremony over the same card: two holds, two chimes, two confetti bursts,
two writes into the collection. It is latched now, and the latch is read
synchronously rather than from state, because neither a second tap in the same
tick nor a tap during the hold is visible in the revealed list yet.

**Nothing about a face-down card says what it is.** Its edge, its frame, its glow
and the line under it are the same for every card, to a screen reader as much as
to an eye. The words "New card" and "Better copy", a metal frame and a brighter
glow used to be on it before it was turned. The one thing the stand does say is
that a card is [a secret](#a-secret-on-the-stand).

**The finish arrives with the pack.** Every roster slot carries the finish
Postgres minted for your copy, and every secret slot the level it rolled. A slot
the server minted nothing for shows a Standard finish and the cues that would
celebrate a better one stay silent — a shine or a burst fired off a fallback is a
promise about a finish nobody has decided.

**Two cues, not one.** The tier chooses the chime. A special finish adds a second
cue over the top of it rather than replacing it, because the tier and the finish
are separate facts and the ear should hear them that way. Silent below gold, and
silent for a finish the server did not mint.

## The climb

While a card holds, light comes up behind it: first white, then each finish or
level it is worth, lowest first, each with a note a step higher than the last. It
stops at the card's own and the card turns.

| Steps | A roster card, by its finish | A secret, by its level | The hold |
| ----- | ---------------------------- | ---------------------- | -------- |
| 1     | Standard                     | Common                 | 0.5 s    |
| 2     | Bronze                       | Rare                   | 0.9 s    |
| 3     | Silver                       | Epic                   | 1.3 s    |
| 4     | Gold                         | Legendary              | 1.8 s    |
| 5     | Platinum                     | Mythic                 | 2.2 s    |

Every climb starts the same and keeps the same time, so the only question while
it plays is whether there is another step. It never goes past the card and never
pretends to stop: a step seen is a step earned.

The tier is not on it. A champion is a fact about the player, known before the
pack was opened, and its own fanfare plays when it lands.

Where the browser cannot draw that light, or its code does not arrive, a plain glow
round the card takes its place and grows with each step in the same colours. The
card's edge and the room climb with it, on the same clock and with the same notes.

A secret turned over anywhere else climbs the same way: one
[bought in the shop](../dust/the-shop.md), or one
[a streak paid for](pack-streaks.md).

## New, better, or another one

Every slot is one of three things to the person turning it, and the stand says
which on the card's frame the moment it is face-up:

| Outcome       | What it means                                                                                      | The stamp        | The hold | The burst                                                              |
| ------------- | -------------------------------------------------------------------------------------------------- | ---------------- | -------- | ---------------------------------------------------------------------- |
| **New**       | No copy held before this pack.                                                                     | NEW              | Climb    | A new secret's framed shot from the corners. A new roster card: quiet. |
| **Upgrade**   | A duplicate whose finish (roster) or level (secret) strictly beats the best copy you already hold. | ↑ GOLD, ↑ EPIC … | Climb    | Two short columns straight up, in the new rung's metal.                |
| **Duplicate** | Another one, no better.                                                                            | ×N               | None     | Quiet. A duplicate secret shimmers; a wink, not a parade.              |

A duplicate secret is the exception to that last hold: it climbs too, until you
own more than three different secrets.

The tier's own celebration comes first whatever the outcome: a champion is a
champion in every collection, and a gold or better finish fires the confetti on
a base card. Only when the card itself is not a party does the collection get a
say, and then an upgrade is the louder of the two answers left — it is the one
the person did not have yesterday.

"Held before" is the server's own ledger for a member, snapshotted at the deal.
For a guest, whose collection lives on the phone, it is the phone's store at the
tear, written onto the pack row so the stamp reads the same after a reload.

## A secret on the stand

A secret is a step like any other: the same position in the heading, the same
dot in the row. What it gets is the card's own production, wherever in the pack
it landed.

Face-down, the room dims, the card's edge breathes a slow white ring and the line
above it reads "Not on the roster. Yours for good." That is all that is said
before the turn: it is a secret, and nothing about which level. The light climbs
by the level, exactly as a roster card's does by its finish. The turn is more
than twice the house length, unless the card has
[an introduction](#an-introduction). As the face lands the screen flashes
white through the secret's own colour, and the whole column jolts. Then the level
pips, the caption, and the burst the outcome earned.

> Technical note: this used to be a fourth card with a piece of theatre in front
> of it — a fake "Pack Complete", a glitch, a bare stage — which only worked
> because the secret was always last. It can be first, second or third now, so
> the production kept everything that belonged to the card and dropped
> everything that belonged to its position.

## An introduction

A roster card and a secret can both have an introduction: a film of their own, about nine
seconds long, that ends on the card. The first time you pull one, it plays where the turn
would have been. The light climbs as always and then swells over the whole screen in the
card's own colour, and the film is running when it clears. At the end the film's card glides
onto the one on the stand, which now lies face up, and its name and the button fade in. A
film that ends in a shower of its own over the finished card comes down while that is still
falling, and gets no confetti on top of it. Any other gets the usual, once the card is there.
A tap anywhere, or Escape, goes straight to the card: the picture it was tapped away at
dissolves into it. The first film you see of a pack says so, with "Tap to skip" at the bottom edge
for about three seconds, here or in [the recap](what-you-pulled.md) when none has played before it.
The ones after it play clean. One that never came on the screen does not count.

- **Only the first pull.** After that the card turns as it always has, also when a copy comes
  with a better finish or level. A card you no longer have a copy of counts as new when it
  comes back, and plays it again.
- **Counted from when the film came out.** A card you already had when its introduction came
  out with a launch plays it the next time it comes out of a pack for you, once, copies in hand
  or not. An introduction added later without one is counted from January 1, 2027.
  The same goes for a card you got in a trade and then pull yourself. A pull from "Reveal
  all" counts as that one time, and so does one on another of your phones.
- **Only a card somebody turned.** "Reveal all" plays none, and says "Skips intros" underneath.
  That line goes by the phone and never by the cards: it is there over a pack of spares too, or
  its absence would tell what is coming. It is missing only where no introduction plays at all.
  Films that were not fetched yet when it was pressed are not fetched after it.
- **It never holds the card up.** The film is fetched while the card lies there. If it is
  not ready a second and a half after the climb, or cannot be loaded, the card turns the
  usual way and nothing is said about it. One that breaks off halfway ends on the card.
- **Not on every phone.** Reduced motion, Data Saver and a browser that cannot draw it
  all get the usual turn.
- **It replaces the landing.** After a film a secret has no flash and no jolt:
  the card has been on screen for seconds. A film that played to its end had music of its
  own, so the card's chime stays silent too. It plays when the film was cut short. A
  special finish keeps its own cue, because the film says nothing about the finish.
- **It has been seen once it starts.** The card is yours from the film's first frame.
  Leaving in the middle leaves it face up, and the film does not play over it again. From
  then on a secret's is in [the vault](the-vault.md#a-secrets-introduction) and a roster
  card's on [its own page](a-player-card.md).

A secret [a streak paid for](pack-streaks.md) and one
[bought in the shop](../dust/the-shop.md) do the same for a first copy. They only ever give
you one you have when you have them all, and that one turns the usual way.

## Modifiers

| Modifier                                                          | At arrival                                                                                                                                                                                            | Changed during                                                                                                          |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Who you are (guest · member · account · commissioner)             | A guest reveals the same kinds of card a member does. A guest's roster cards carry no finish — nothing is minted for them until they claim — and their "held before" is the phone's.                  | A guest who claims mid-pack returns to the same torn pack; the cards still face-down are filed one by one as they turn. |
| The event's state                                                 | The tiers on the revealed cards are whatever the event says right now.                                                                                                                                | A result landing mid-reveal can change a card's tier while you are looking at it.                                       |
| Dust switched on or off                                           | Decides whether a duplicate's line says what it would sell for.                                                                                                                                       | No effect.                                                                                                              |
| The device (phone · desktop · reduced motion · presentation mode) | Reduced motion skips the ceremony, climb and slam alike; the dark room still arrives for a secret. The screen enters presentation mode for the whole of this, so both nav bars fade and become inert. | Turning reduced motion on mid-sequence does not restart anything; it takes effect at the next beat.                     |

## Cancel and interrupt

| Event                                       | During the ceremony                                                           | On the stand                                                                                   |
| ------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Back, or closing a sheet                    | The cards are already dealt. Returning resumes on the first unturned card.    | Returning lands on the card you were on, including one you had turned but not pressed Next on. |
| Navigating away inside the app              | Same.                                                                         | Same. The position is written as it goes.                                                      |
| Reload                                      | The ceremony does not replay. You land on the card you were on.               | Same.                                                                                          |
| Backgrounded                                | The plain pack's clock keeps running; the foil waits where you left it.       | A card mid-hold completes. A film ends, and its card is there on return.                       |
| Network lost mid-request                    | The deal is in the air. The stand shows a pulsing back, then an inline retry. | Cards already on the stand turn normally. A reload needs the network again for the art.        |
| The request fails or times out              | An inline retry where the first card would be; the retry gets the same pack.  | Same, on a reload.                                                                             |
| The token expires or is cleared             | No effect on cards already dealt.                                             | Same.                                                                                          |
| Changed by someone else                     | A tier can change under a card mid-reveal.                                    | Same.                                                                                          |
| A second tab or device                      | Both tabs read the same stored pack. The second does not replay the ceremony. | The position written by one tab is what the other resumes from.                                |
| Reduced motion or presentation mode changes | Turning reduced motion on cuts straight to the stand.                         | Takes effect at the next card.                                                                 |

Nothing here can lose a card. The revealed set is written as each card turns, and
the position is written with it, so every interrupt resumes rather than restarts.

## Interactions with other systems

**Who you have to be.** Nobody. A guest is dealt the same kinds of card.

**Realtime.** Tier changes arrive live and can redraw a card that is on the stand.

**Offline and reconnection.** Turning cards already on the stand works offline.
The deal, and a reload's re-read for the art, do not.

**Optimistic updates and rollback.** A card is written into the local collection
as it turns, held apart from the reconciled one — a card the server has not
vouched for is exactly what a merge would prune, so without that separation a
guest's card would light up as they flipped it and then vanish. A member's copies
were minted at the deal, so the server vouches for them before they are turned.

**The card economy.** This is where cards enter a collection. A gold or better
finish fires the confetti whatever the tier did — a base card can stop the garden
if the roll was good enough. A duplicate's line says what it would sell for,
when dust is on.

**Motion and sound.** The whole document is motion and sound. See
[motion and sound](../cross-cutting/motion-and-sound.md) for the preferences that
change it.

**Notifications and badges.** Completing a set during a pack raises a trophy, and
it is deliberately held until the card has been turned over — you see _which_
card it was, and only then find out it was the last one.

**Sharing.** The summary can be shared, not the reveal.

**The second device.** The pack is the same; the position is not shared.

**Accessibility.** Reduced motion is honoured throughout. The stand is a tap
target with a heading that names which step it is on; the stamp on the frame is
labelled for a reader ("New card", "Upgraded to Gold — you now hold 2 of this
card", "You now hold 3 of this card").

## Edge cases

- **A very narrow phone.** The pack measures its real width and scales the fan by
  the ratio, rather than letting a card escape the viewport and be clipped.
- **A single card in the fan** sits dead centre rather than dividing by zero.
- **A card the server minted no finish for** shows Standard and claims nothing.
- **A duplicate secret you have seen enough of.** Once you own more than three
  different secrets, a duplicate turns straight over: the full production on a
  card you have is a tax.
- **The automatic run** — "Reveal all" — steps through the remaining cards
  itself, holding each face-down for a beat so the flip is seen and waiting for
  each face to arrive before the next. Pressed while a card is still on its way
  over, it waits for that one too, and no card is passed by.
  Three spares take 6.4 seconds to the recap, three new Commons 7.9, and more
  with each step a card's light climbs. A quicker rhythm from the second card on
  was built and laid beside it (December 2026): secrets turning at a player card's
  speed, and no light for a Common. It saved one second on three spares and two on
  three new Commons, and was left out. A face is already on its own for only two
  thirds of a second, so all of the saving came out of the light, which is what a
  new card is owed, and out of the turn. Five cards, where it would save four
  seconds, are dealt on one day.
- **A query answering mid-climb** rebuilds the cards behind the stand. The climb
  goes on from the step it was on rather than starting again.
- **Turning a card twice** is impossible. Two independent latches, both read
  synchronously.
- **A carried pack.** A guest who tears, claims and comes back finds the cards
  the claim's adoption never saw filed one by one as they are turned.

## Open questions and verification

- Whether the plain pack's four-second ceremony still reads as dense rather than
  long on a phone at arm's length is a judgement the source has revisited three
  times; it should be watched rather than taken on trust.
- How smoothly the foil runs on an older phone has not been measured on one.
- Whether the dark room and the breathing ring are enough of a tell for a secret
  that arrives first in the pack, with no fan bezel ahead of it, has not been
  watched in a garden.
- Whether a tier changing under a card that is currently face-up on the stand
  produces anything jarring has not been watched.
- Assumption: the ceremony's timings are what ship. They are a table in the
  source, tuned against real phones, and are quoted here as read.

Verified against willyoubemyhero commit `752d4fb`.
