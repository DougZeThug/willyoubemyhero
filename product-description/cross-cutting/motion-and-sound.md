# Motion and sound

## Summary

The app makes noise, buzzes the handset and takes the whole screen for about
eight seconds a day. All of it belongs to one place — the pack — with a handful
of smaller echoes elsewhere: a card flipping, a milestone, a set closing, an
athlete finishing, an introduction. This document owns what plays, when, what the
two switches turn off, and the one rule that governs the whole area: **reduced motion
silences the ceremony, but it never skips a handover that is correctness rather
than choreography.**

There are three independent switches, all in the menu and on You. _Reduce motion_
silences everything, and does it as well when the phone itself asks for less motion: the
app's switch can only take motion away, never put it back. _Sound_ mutes the audio and
deliberately leaves the haptics alone. _Haptics_ stops the buzzing. Sound starts **off** and
haptics start on, and each phone keeps its own choice.

## The simple case

With sound on, you drag the wrapper open. The foil crinkles as it parts, the rip runs on across
it, the strip comes off, and the cards rise, fan out and square themselves into a
deck on the stand while the empty wrapper crumples and falls. About three seconds
of it, and every sound has its own small buzz. Where the browser cannot draw the
foil, [the plain pack](../cards/the-sealed-pack.md#two-packs) plays its own version
with the same sounds: the pack takes the strain, the seam rises, and the rip
travels across in six crinkles that tighten as they go.

Then one card at a time. A card lands, you tap it, light climbs behind it a step
and a note at a time until it reaches what the card is, and it turns. On the frame
its face arrives you get a spray of light, a chime pitched to its tier, and a tap
on the handset — one event, not three. A rare finish lays a rising two-note shine over
the top. The climb is half a second for a plain card and just over two for the
best there is, because the pause is the trick. A player card no better than the
one you have turns straight over, with no climb.

Turn reduced motion on and none of that happens. The pack still deals, the cards
are still yours, and the stand is on screen the instant the rip commits.

## The interaction, event by event

```mermaid
stateDiagram-v2
    [*] --> quiet
    quiet --> playing : a gesture starts something cinematic
    playing --> presenting : the screen is claimed, the bars fade and go inert
    presenting --> playing : the flag clears, the bars are reachable again
    playing --> quiet : it finishes, or Skip
    playing --> cutToEnd : reduced motion turned on mid-ceremony
    cutToEnd --> quiet
    quiet --> silent : sound muted, or reduced motion on
    silent --> quiet : unmuted (which is also what unlocks the audio)
```

### Arrive

Nothing plays on arriving anywhere. Every sound in this app is the consequence of
a gesture, with exactly one exception — the very quiet handling sound under the
pack's anticipation squash, which exists so the sequence opens with something
rather than with silence.

The device's saved mute preference is restored high in the tree, before the first
card can be tapped. The reduced-motion preference is read live, so flipping it in
system settings while the app is open takes effect without a reload.

> Technical note: nothing is downloaded. Every sound is synthesised at the moment
> it plays, so there is nothing to host, nothing to wait for, and sound works
> offline. There are two exceptions: confetti's code is fetched the first time something
> is won, and an introduction's film while its card waits to be turned.

### Leave without acting

Nothing is recorded and nothing plays.

### The tap that starts something

Three gestures own almost all of this: the tear, turning a card, and reaching the
fourth slot. Each is described where it lives — [the sealed
pack](../cards/the-sealed-pack.md), [opening a pack](../cards/opening-a-pack.md)
and [the daily secret](../cards/the-daily-secret.md).

What is decided at that instant: whether the ceremony plays at all (reduced
motion), whether it makes a sound (mute), and whether the screen is claimed.

### While it runs

**Presentation mode** is the flag a screen raises while it is playing something
cinematic. Both bars fade to nothing and become _inert_ — not unmounted, because
unmounting the header reflows every page under it, and the flag flips mid-
ceremony. The room behind the scene is a dark wash and a vignette, so the card
sits in a pool of light rather than on a flat rectangle.

Fading _out_ is part of the ceremony taking the screen. Coming back is not: the
bars become reachable again the instant the flag clears, because a fade-in would
leave the nav tappable and focusable while it was still invisible.

**Loudness follows the tier**, on a scale that is deliberately not the vault's
ranking. A champion lights the room fully; a penalty-box card is _funnier_ than a
base card and gets more colour than its rank deserves; a DNF is the quietest
thing on the scale, because the card is meant to read as the power being cut. A
rare finish adds to that rather than scaling it, so a platinum base card lands
harder than a plain one without pretending its owner won the race.

**The chimes are a family.** Six tier triads, brighter and more resolved for
better pulls. The secret's bell is the odd one out on purpose: four voices,
stacked fifths and octaves with no third in it, so it rings instead of landing —
which is what "there is more of this" sounds like. A duplicate secret gets the
top half of that same bell. And a finished set gets the resolution: the same
notes with the third the bell has been missing dropped into the middle of it.

**An introduction brings its own music.** So a card whose
[film](../cards/opening-a-pack.md#an-introduction) has just ended has no chime and
no impact of its own, only the cue of a special finish, and its confetti where the film did not end in some. A film that is tapped away, or breaks, never got
to its ending, and there the chime plays. Muted, the film plays in silence.

**The climb is a scale.** Five notes at most, each higher than the last, one for
each step of the [light behind a face-down card](../cards/opening-a-pack.md#the-climb).
The fifth is only ever heard under a platinum or a mythic.

**The foil costs little at rest.** It is drawn at half rate while the pack is only
lying there, and not at all when the app is in the background.

**The haptic is not the sound.** Every cue buzzes as well as chimes, and muting
does not stop the buzz. The commonest reason to reach for mute is standing in a
garden next to somebody else's phone, which is a reason to silence the chimes and
no reason at all to stop the handset tapping back.

**Confetti has four shapes**, and they are different gestures rather than
different sizes: an outward pulse from behind a card that lands (light, not
paper); a proper burst for a champion, a podium or a good enough finish; two
shots fired inward from the bottom corners for a secret, which reads as the card
being _framed_; and, for a finished set, a gold curtain falling across the whole
screen for a second and a half — the only gesture in the app that outlasts the
moment it belongs to.

**The light on a full-size card follows the card.** It eases after the lean by
about a tenth of a second and settles when the card does, and then nothing is
drawn at all. The exceptions are a champion, a podium and a secret, where the
light wanders slowly while nobody is holding the card. It stops when the app is in
the background, when the card is off screen and when the card is turned over.

**The phone can do the leaning.** Tilt is one setting for the device, off until
somebody turns it on, from the menu, from You or from the More menu over a card. On the reveal stand a card follows the phone once
it has been turned and its stats are up, and only where Tilt is already on and
still permitted: the stand never asks. A finger on the card always wins, and the
phone takes the card back when it lifts.

**The mascot is alive, a little.** He moves in eight places. In the header he does it now
and then, in the others once, and then he holds still or is gone:

| Where                                               | What he does                                                                                                                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The header                                          | Blinks, and his crown resettles, every six to sixteen seconds. One time in ten he straightens it by hand.                                                                             |
| The pack recap, when a card was new or a better one | Comes up, throws his fists in the air, and his crown goes up further than he does and is caught.                                                                                      |
| Over a spare on the stand                           | Looks sideways at you, heaves his shoulders, and holds up his palms.                                                                                                                  |
| An empty binder, or a search nothing answers to     | Lowers his newspaper, looks one way and then the other, and goes back to reading. Once in a search, however often it is corrected.                                                    |
| The bottom corner, when a card is shared            | Comes up with a camera, takes one picture with a flash, winks, and is gone in under a second. For a pack that is as the sheet with its picture opens.                                 |
| The collector pass, on You                          | Squares up his cards, throws them open into a fan, looks at you and raises an eyebrow while a light runs over the front one. Not again for five minutes, however often you come back. |
| On the "Trade done" message                         | Comes up behind it with a card in each hand and throws them: one over his head, one under his chin. He catches both, shuts his eyes and nods, and is gone before the message is.      |
| A streak reward, before its card                    | Jumps up behind the button while the days are counted. His crown leaves his head, turns once in the air and lands on it again, and he is gone before the card arrives.                |

Tap him in the header and he straightens his crown, looks straight at you, grins and winks.
Tap him again within twenty seconds and you get two quick blinks. He is a button of
his own, named "Say hello to the mascot", and a screen reader hears what he does; the lettering
beside him is the way to the vault. With reduced motion, or on a phone that can't draw him, he is
part of that link again. He keeps still while anything has the whole screen, and while the app is in the
background. A pack of nothing but spares, or one you are only coming back to, gets his
picture over the recap and no dance.

While "Reveal all" goes through a pack he is a picture over a spare, because the name is up
for less time than a shrug takes. The photographer, and he on a trade or a streak reward, come
only if they can come at once. The app fetches him a few seconds after it is opened, or sooner
where a screen needs him sooner. Until he is here a card is shared, a trade is done and a reward
is paid without him and without waiting: better nobody than somebody late.

A trade that finishes one of your sets has the full ceremony instead of the message, so he does
not nod at that one. He nods once: if the message is still up when you open something over the
whole screen, it comes back afterwards and he does not. On the Trading Post he stands over the
right of whatever is above the message for about two seconds, and a tap goes through him. A streak
reward's count is up for about four tenths of a second longer when he is there for it. On a phone
held sideways there is no room for him, so he stays away and the count is the usual length.

Turning motion down while he is moving takes him off the screen, or puts his picture back.
Turning it up again does not make him do the same thing twice.

The photographer makes a shutter click and a tick on the handset, on the flash. The share
sheet waits for the flash where the picture was ready before it, which is half a second after
the tap at the most. That goes for Share in a pack's sheet too, counted from when the sheet
opened. Leave a print out, or close that sheet, in that half second and nothing is sent. He can
still be on his way down as the share sheet comes up.

> Technical note: he is drawn, not filmed: outlines traced from the brand's own art, moved by
> springs, on a canvas a worker draws. A page that is busy, and turning a card into a picture
> keeps one busy for a third of a second, does not cost him a frame. The still picture is
> always underneath, and is what a browser that cannot draw outside the page shows. On a trade, a
> streak reward and a shared card there is no picture, so there he is simply not there.

### It settles

The room comes up and the screen is ordinary again. Nothing about motion or sound is
written anywhere except the switches, on this phone.

## What reduced motion turns off

The pack ceremony outright: the rip still deals the pack and the stand takes over
in the same tick, which is exactly what the screen did before the ceremony
existed. Also: all sound, all haptics, all confetti, the fake ending, the
secret's flash and shake, the climb behind a face-down card and the hold that
goes with it, the foil pack, the introduction films, a card sliding off the stand and the last one's
flight into the recap, the camera shake, the card's tilt and gyro, the
light on a full-size card, the idle shimmer and sparkle, the blur behind presentation mode, everything the mascot does (he is
his picture, and nobody photographs a shared card, nods at a trade or cheers a streak reward), and the flip
animation — a card turns instantly instead of over half a second.

What it does **not** turn off is the sequence itself. The roster card is still
cleared before the secret is allowed to mount, because that is correctness rather
than choreography; the deadlock timer behind it is not shortened either, for the
same reason. The pack is still dealt, the cards are still recorded, the fourth
slot is still pulled, and a finished set still gets its ceremony — instantly, and
in silence.

## Modifiers

| Modifier                                                          | At arrival                                                                                                                                                                                     | Changed during                                                                                                                   |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Who you are (guest · member · account · commissioner)             | No effect. Every identity gets the same ceremony, and a guest's pack is as loud as anybody's.                                                                                                  | No effect.                                                                                                                       |
| The event's state (before the combine · running · finished)       | Changes which tier a card wears and therefore which chime and how bright the room gets. Before any official run everything is base, so the whole app is quieter.                               | A card whose tier upgrades mid-combine will chime differently the next time it is revealed.                                      |
| Dust switched on or off                                           | No effect.                                                                                                                                                                                     | No effect.                                                                                                                       |
| The device (phone · desktop · reduced motion · presentation mode) | This axis _is_ the document. A device with no vibration motor loses the haptics silently. Safari suspends audio until a gesture, so the first sound after unmuting is the one that unlocks it. | Reduced motion flipping mid-ceremony cuts to the end rather than freezing where it stands: half a production is worse than none. |

## Cancel and interrupt

| Event                                       | Before the ceremony starts                                                                                                                                                         | While it is playing                                                                                                                                                                              |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Back, or closing a sheet                    | Nothing to cancel.                                                                                                                                                                 | Presentation mode is released on the way out, so the bars do not stay faded and inert on every screen after it. Sounds already queued still play out.                                            |
| Navigating away inside the app              | No effect.                                                                                                                                                                         | Same as back. Timers are cleared with the screen; a ceremony that outlived it would call back into a route that has moved on.                                                                    |
| Reload                                      | The mute preference is restored before anything can be tapped.                                                                                                                     | The ceremony is gone. The pack resumes where it was, without replaying the rip.                                                                                                                  |
| Backgrounded                                | No effect.                                                                                                                                                                         | Sound scheduled ahead of time still plays on the audio clock, which keeps running when timers are throttled — which is why a rip is six crinkles rather than one coalesced smack. Visuals stall. |
| Network lost mid-request                    | No effect. Sound needs no connection.                                                                                                                                              | No effect on the ceremony. The fourth slot may fail; the ceremony does not stall waiting for it.                                                                                                 |
| The request fails or times out              | No effect.                                                                                                                                                                         | The stand shows the failed slot and a retry rather than a silent gap.                                                                                                                            |
| The token expires or is cleared             | No effect; neither switch needs a token.                                                                                                                                           | No effect.                                                                                                                                                                                       |
| Changed by someone else                     | No effect.                                                                                                                                                                         | A live update lands on the screen underneath; nothing about the ceremony reacts to it.                                                                                                           |
| A second tab or device                      | The mute flag is shared between tabs on one device — flipping it in one catches the other up, so a tab cannot show "muted" while it keeps making noise. Two devices share nothing. | Independent.                                                                                                                                                                                     |
| Reduced motion or presentation mode changes | Applies immediately: the next gesture gets the reduced path.                                                                                                                       | Reduced motion turning on cuts the ceremony to its end. Presentation mode is owned by the ceremony and cannot be changed from outside.                                                           |

## Interactions with other systems

**Who you have to be.** Nobody. Neither switch asks for an identity.

**Realtime.** Nothing arriving live animates or chimes. The single exception is a
finished set, whose ceremony fires off the row appearing — which is how a set
closed by an admin grant or by the far side of a trade still gets celebrated on
the right phone.

**Offline and reconnection.** Everything here works offline. See
[offline](offline.md).

**Optimistic updates and rollback.** The chime and the burst fire on the frame a
card's face arrives, which is before the server has necessarily agreed about the
finish. A finish the server has not answered with yet gets no shine, rather than
a shine that might be wrong.

**The card economy.** A finish above silver buys a shine and extra particles.
A deal done is a rubber stamp: an accepted trade, a purchase, a sale, a card burned and a
vote cast. Picking a card up in the vault's arranger and putting it back each have a small
sound of their own.

**Motion and sound.** This document.

**Notifications and badges.** Silent. No dot ever chimes or buzzes. See
[notifications and badges](notifications-and-badges.md).

**Sharing.** An exported image carries none of this.

**The second device.** None of the switches travel.

**Accessibility.** Reduced motion is honoured everywhere, read live rather than
once, and it silences audio and haptics as well as motion — which is generous,
and also means somebody who wants sound without motion cannot have it. The sound
toggle is the reverse and is described under its own gap in
[accessibility](accessibility.md). Under presentation mode the bars are made
genuinely inert rather than merely invisible.

## Edge cases

- **Sound off also keeps an introduction silent.** The film still plays. The sound button
  is on the pack screen itself, so it can be turned on without leaving the pack.
- **Muting does not stop the buzzing.** Deliberate, and stated in the code.
- **Reduced motion leaves no hold to sit through.** The hold is as long as the
  climb, and with no climb to watch the card turns on the tap.
- **A phone with no vibration motor** loses every haptic with no fallback, which
  on a desktop browser is most of the pack's second channel.
- **A ceremony interrupted by a route change** clears its timers; one interrupted
  by a reload does not replay.
- **Gyro tilt is opt-in and asks the system for permission**, from a tap
  rather than on arrival, because iOS requires it. A refusal says "Motion access
  denied" and the card stays still. Reduced motion disables it outright.
- **The mascot covers a button for a moment** when a pack is shared: he stands over the end
  of Share for under a second. Nothing of him can be touched, so a tap goes through.
- **Toasts are not part of presentation mode.** They render outside it, so a
  message can land on top of a ceremony.

## Open questions and verification

- None of the sound design has been heard on a phone speaker in a garden, which
  is the only environment that matters for it.
- Whether the haptic patterns read as intended on Android and on iOS — the
  vibration API behaves differently on each — was not tested.
- Assumption: no other component raises presentation mode. Only the pack and the
  trophy ceremony do at this commit.

Verified against willyoubemyhero commit `b46f330`; the switches and the market's sounds were
read again at `4f076bc`, and the mascot at `e799764`.
