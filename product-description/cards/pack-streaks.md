# Pack streaks

## Summary

A **streak** is the run of consecutive league days you opened a pack on. It shows
as a flame with a number beside it, on the pack screen and at the top of the
vault, and it is the only thing in the app that asks you to come back on a
Tuesday in February.

It is not stored anywhere. It is worked out, every time, by walking the record of
which days you opened a pack — which is why it costs almost nothing, and why a
guest who [claims a player](../accounts/claiming-your-player.md) keeps their
streak for free: the days move onto the name, and the walk simply finds more of
them.

At certain lengths a streak pays a **milestone**: one bonus secret card, with a
floor on how good the copy is allowed to be. The rungs are 3, 7, 14, 30 and 60
days. They are stored on every claim ever paid, so a rung may be added to the
ladder but never renumbered once anybody has claimed it.

Taking the day-60 reward **restarts the run**. The day you claim it becomes day
one of a fresh streak, so the ladder is something to climb again rather than a
number that only goes up. No pack history is deleted — the walk simply starts
from the claim day.

## The simple case

You open a pack on Monday, and again on Tuesday. On Wednesday the pack screen's
header carries a small flame with a 3 beside it, and under "Today's Pack" it says
_Day 3 — streak alive._

You rip the pack, walk the cards, and the summary at the end has a new block in
it: a flame, "Day 3", and a button reading **Claim day 3 reward**. You tap it. The
screen goes dark, the flame swells, a number climbs to 3, and a card lands
face-down, lights up from behind and turns over. It is a secret you did not have.
One button — "Nice" — and you are back on the summary, where the block now says
_Streak alive. Come back tomorrow._ and, under it, _Day 7 pays Rare or better. 4 more days to go._

Miss a day and the flame reads the same number for one more day, with the line
changed to _open today's pack to keep it alive_. Miss two and it is gone.

## What a streak is

The walk counts back from the last day you opened a pack, one calendar day at a
time, and stops at the first gap.

**Yesterday still counts.** A run whose last pack was yesterday is alive but _at
risk_, which is the whole asymmetry the feature turns on — it is what earns the
line asking you to open today's pack, and what makes that line mean something. A
run whose last pack was the day before yesterday is gone.

The day in question is the league's, decided in the database, not your phone's.
The pack you are offered rolls over on the device's local date, because nothing
is at stake in which pack a handset is dealt; the day it is _recorded_ against is
the league's, because a streak is something you own. See
[league days](../foundations/time-and-the-clock.md#league-days).

Nothing about a streak is shown at zero. No flame, no "Day 0", no block on the
summary, no progress bar. A streak nobody has is not a fact worth a third of a
phone-width header row, and a first pack should be a first pack rather than the
start of a chore.

## The ladder

| Rung   | What it pays                                             |
| ------ | -------------------------------------------------------- |
| Day 3  | A bonus secret, on the house. No floor — the plain rate. |
| Day 7  | A bonus secret, Rare or better.                          |
| Day 14 | A bonus secret, Epic or better.                          |
| Day 30 | A bonus secret, Legendary or better.                     |
| Day 60 | A bonus secret, Mythic, guaranteed. Restarts the run.    |

Every rung pays exactly one card, and every rung pays a **secret** rather than a
roster card. That is not a preference: a roster card has to belong to somebody on
the roster, so it cannot be given to a guest — and guests build real streaks. One
ladder for everybody was worth more than a second reward type.

The floor is a floor and not a pin: day 30 can still roll mythic on its own luck.
It only ever upgrades a roll, never caps one.

**The floors are what make a long run worth keeping.** Every rung stays
re-earnable, because a run that died and was rebuilt genuinely is a new run — and
when every rung paid the same card, three days on and one off paid a secret every
four days while a clean thirty paid four in thirty. Breaking your own streak on
purpose strictly beat keeping it. Now farming day 3 farms commons, and the thirty
nobody broke is the only route to a guaranteed legendary.

That promise is printed one rung ahead of wherever you are standing — _Day 7 pays
Rare or better._ — because a ladder nobody can see is not a reason to come back. The day before
a rung it says so outright: _Open tomorrow's pack to earn a bonus secret._ A guest is told in the
same breath to sign in to claim it, and a player without an account that it takes one. The receipt
and the ladder use the same words. The ladder says the day you are on once, over its rungs. Each
rung has its day on the badge and what is left of the way on the right: "Tomorrow", or "4 more
days".

You has the same five on one ribbon under "Days in a row", in even steps, gold as far as the run
has got. Each has its days, its name and one word on it: "Earned", "Waiting" for one that can be
claimed, or what is left of the way. One that an earlier run earned stays gold beyond the end of
the gold ribbon. "What each one pays" opens the ladder. With large text the ribbon hangs down the
side of the names.

## The interaction, event by event

```mermaid
stateDiagram-v2
    [*] --> none
    none --> alive : open a pack (commit: the day, recorded when the pack tears)
    alive --> atRisk : a league day turns with no pack
    atRisk --> alive : open today's pack
    atRisk --> none : a second day turns
    alive --> claimable : the run reaches a rung
    claimable --> reveal : Claim (commit: the claim and the card, in one step)
    reveal --> alive : "Nice"
```

### Arrive

The streak is fetched against whoever this device is pulling as, and it is a pure
read: opening the pack screen or the vault never advances it and never spends
anything. What comes back is the length of the run, whether today's pack is
already in it, which rungs have been earned, which have been cashed, and whether
this person may cash one at all.

The query is keyed on the identity rather than on the event, because a streak is
a permanent record of showing up and an event id in the key would throw it away
every year. It is also gated on that identity having settled, so a phone changing
hands at a party never paints the previous person's streak for a frame.

Before either token has hydrated there is no streak and no flame — a blank
header, not a zero.

### Leave without acting

Nothing about the streak is recorded by looking. But **the day is recorded by
tearing the pack**, not by finishing it: walking away half-way through a reveal
still leaves today in the run. That is deliberate — the record is of the pack
being opened, not of anybody getting round to tapping the cards.

Leaving the summary without claiming a milestone leaves it claimable, and the
block will be there next time. Leaving it until the streak dies does not.

### The tap that starts something

**Claim.** Everything up to it is free. Beside "Claim day 3 reward" stands what it hands over: _A bonus
secret card._ and from day 7 on the least it can be, _A bonus secret card: Rare or better._ Somebody
who has to sign in first reads the same line.

The button offers the **highest** rung you have earned and not yet cashed, not
the lowest, so somebody arriving at day 14 having never claimed collects the big
one first and works down on the next taps rather than up. It is named by the day it was earned on, so
somebody on day 9 who never took the first one reads "Day 9" and beside it "Claim day 3 reward".
Under it is what is behind it: _2 more after this one._

**Day 60 is the exception, and always comes last.** Taking it restarts the run, and a reward of a run
that is over can't be collected any more. So whoever arrives at day 60 with others still waiting is
offered 30, 14, 7 and 3 first. When it is the only one left, the line under the button says what it
does before anybody taps it: _Collecting it starts your streak over at Day 1._ Until then its rung on the
ladder reads _Collected last, because it starts your streak over._ The server keeps the same order: a
phone that asks for day 60 while another reward is waiting gets _Collect your other rewards first.
This one starts your streak over._ until the streak has been read again, and nothing is spent. An app
that has not reloaded since says _Nothing to give out right now. Try again in a bit._ instead.

Every screen that names a waiting reward names the same one: the ticket on the vault, the ladder in
its sheet, You and the receipt after a pack. After each reward the name on the button and what the button
pays change together.

It is a button rather than an automatic grant because the reward is a card, and a
card needs a reveal to be worth anything — and because a tap that loses its
answer costs nothing, since a second tap cannot pay twice.

The condition on it is not membership: you need an **account**, an email and a
password. A milestone buys a permanent collection card, and a device-local guest
identity is one cleared browser away from taking it with them, so the reward is
tied to something that survives the handset. A guest with an account can claim; a
member without one cannot. Without an account the block reads **Sign in to
claim**, and under it _The day 3 reward is waiting. An account keeps it on every phone
you play from._ With more than one it says _The day 14 reward is waiting, and 2 more after it._ See
[signing in](../accounts/signing-in.md).

> Technical note: the account check runs in the server handler and again inside
> Postgres, and the identity it checks comes off the verified token rather than
> anything the request carried. The rungs are written down in the database too,
> so the ladder is not something a caller can widen.

### While it runs

The button reads "Opening…" and refuses a second tap. Everything else on the
summary stays live.

Then the reveal takes the screen. The flame grows and a number counts up to the
run's length over about a second, with the rung's promise printed under it —
_Legendary or better_ — because under a card this rung guaranteed, the card's own
base odds would be the odds of the thing that did not happen. The mascot jumps up
while it counts and his crown leaves his head
([when he can](../cross-cutting/motion-and-sound.md#while-it-runs)). Then the card
arrives face-down, [light climbs behind it](opening-a-pack.md#the-climb) to its
level, and it turns onto its art. The promise is the only thing on screen about
its level until that light starts: the card, its glow and the room say nothing,
and the climb gives it away a step at a time.

A card you did not have, and that has
[an introduction](opening-a-pack.md#an-introduction), plays it between the climb and
its face.

Until the card has been face up for a moment the button reads "Show my card". A tap on it skips the
count, the climb and the turn, and the card is lying face up. Where there is an introduction the tap
goes to that instead, and the card is face up when it ends or is skipped. Only then does it become
"Nice", a moment after the card has landed, so a second tap of the same thumb can't put away a card
nobody has seen. On a slow connection it waits for the card's picture as well, but never longer than
five seconds, and a picture that is missing holds nobody up. While an introduction plays a tap ends
the introduction, except in the first moment of one that a tap brought on: that is the second half of
a double tap. The same goes for a bonus secret bought in the Market.

A duplicate still gets the reveal, because it was bought with a month of showing
up, but it gets its own quieter chime and no confetti, and the button underneath
reads "Another one for the pile" instead of "Nice".

### It settles

The card is yours. The claim, the card and the roll all happened in one
database call, so there is no state where one landed and another did not — a
payout that fails takes its claim with it.

The block on the summary moves on to the next thing it has to say: another rung
if you have one waiting, otherwise _Streak alive. Come back tomorrow._ and the
promise of the rung above.

The bonus never costs you the day's free pull. It is recorded as a granted card
rather than a daily one, so the fourth slot is still there.

Failures are said on the button and never in a toast — a toast announces your
reward to whoever is glancing at the phone over your shoulder. After every one of them the streak
is read again. If the answer to a claim got lost on the way back but the claim went through, the
line says so, over whatever is waiting next: _The day 14 reward was collected. The card is in your vault._ It
can only say that while the streak still shows it. When the run is over by the time the phone is back,
nothing is said, and the card is in the vault all the same. If the claim did not go through, the same
reward is offered again while its run lasts, and a second tap can't pay twice.

## Modifiers

| Modifier                                                          | At arrival                                                                                                                                                                                                                                                                                                                                                                                                                               | Changed during                                                                                                                  |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Who you are (guest · member · account · commissioner)             | A guest builds a real streak and sees the flame, the line and the block; so does a member. Neither can cash a rung until they have an account, and that is still durability rather than a permission level — the guard on the claim reads the same guest or member token as everything else, and the account is a condition on the reward, because a card has to survive the handset. The commissioner's streak is an ordinary member's. | Claiming a player carries the days across, so the flame does not move. Signing up turns the sign-in prompt into a Claim button. |
| The event's state (before the combine · running · finished)       | No effect on the streak. The active event is stamped on a claim for flavour only, and a streak out of season is fine.                                                                                                                                                                                                                                                                                                                    | No effect.                                                                                                                      |
| Dust switched on or off                                           | No effect. A milestone pays a card, never dust, and a duplicate credits nothing at the moment it lands.                                                                                                                                                                                                                                                                                                                                  | No effect.                                                                                                                      |
| The device (phone · desktop · reduced motion · presentation mode) | The flame sits in a header row that keeps its height when the pack tears, so nothing slides on the frame the rip is meant to own. Reduced motion skips the count-up and the climb and puts the card straight on screen, face up.                                                                                                                                                                                                         | The reveal takes the whole screen and fades the nav out under it.                                                               |

## Cancel and interrupt

| Event                                       | Before Claim                                                                                                                                                                 | After Claim                                                                                                                                                                                                                        |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Back, or closing a sheet                    | Nothing to cancel; the rung stays claimable.                                                                                                                                 | The card is already yours. Dismissing the reveal ends it and does not undo it.                                                                                                                                                     |
| Navigating away inside the app              | Same. The block is where you left it.                                                                                                                                        | Same. The card is in your vault.                                                                                                                                                                                                   |
| Reload                                      | The streak is refetched. Nothing was pending.                                                                                                                                | The reveal does not come back — a reload during it is the same as dismissing it. The card is unaffected.                                                                                                                           |
| Backgrounded                                | No effect. On return the streak refetches on focus.                                                                                                                          | The reveal's beats are on timers, so it may be waiting at its end. Nothing is lost.                                                                                                                                                |
| Network lost mid-request                    | The button says _No signal. Tap to try again._ Nothing was written.                                                                                                          | A claim whose answer never came back may still have landed. The streak is read again, and says _The day 14 reward was collected. The card is in your vault._ if it did and the run still shows it. Tapping again never pays twice. |
| The request fails or times out              | The reason is printed under the button: the streak is not there yet, there is nothing to give out right now, or sign in first. None is a failure worth retrying differently. | Same.                                                                                                                                                                                                                              |
| The token expires or is cleared             | The flame goes blank and the block disappears, rather than the screen retrying behind a spinner. The days are still recorded against the identity.                           | The card belongs to the identity that claimed it, not to the device.                                                                                                                                                               |
| Changed by someone else                     | Nobody else can affect your streak. A commissioner retiring a secret card removes it from what a milestone can pay, never from anybody's vault.                              | Same.                                                                                                                                                                                                                              |
| A second tab or device                      | Both read the same streak.                                                                                                                                                   | Both tabs see the same claim; only one of them pays. Two connections racing the same rung produce one claim and one card.                                                                                                          |
| Reduced motion or presentation mode changes | No effect.                                                                                                                                                                   | The preference is read when the reveal opens, so flipping it mid-reveal changes nothing until the next one.                                                                                                                        |

## Interactions with other systems

**Who you have to be.** Anybody the server can name to _have_ a streak — a
member, or a guest with a signed identity. To cash one, that same identity has to
have an account behind it. The identity is taken from the verified token in both
directions; there is no parameter for it anywhere, and the account check is made
against the identity the token named.

**Realtime.** None, deliberately. Neither the record of packs opened nor the
record of claims is published, because a broadcast would tell every connected
phone who just opened a pack and what they collected for it, which is the exact
opposite of a reveal. A streak changes at most once a day, so window focus and a
refresh after opening a pack are enough.

**Offline and reconnection.** The streak needs the network to be read and to be
cashed. The pack itself does not, but a pack opened with no signal does not
record its day until the record reaches the server.

**Optimistic updates and rollback.** Nothing is optimistic. The number on screen
is the number the server walked, and the card in the reveal is the card the
server rolled.

**The card economy.** A milestone pays a bonus secret, which is a
[secret card](../foundations/the-card.md#what-a-secret-card-is) like any other:
filed into a [set](secret-sets.md), countable towards
[finishing one](collection-trophies.md), sellable as a spare. It never
pays dust and never costs any. A duplicate that rolled better becomes the copy
you own, with the old one kept as a spare, which is what stops sixty days being
spent on a card you own.

**Motion and sound.** A rising tone under the flame, a note for each step of the
climb, then the secret chime — or the duplicate's quieter one — as the card turns, or
the card's own film with its own music, and confetti, once its face is there, on
anything that is not a duplicate. The
flame in the header pulses only while today's pack is already in the run.

**Notifications and badges.** No dot on the nav for a claimable rung. The nudges
are the flame and the sentence under "Today's Pack", both of which are on screens
somebody is already looking at.

**Sharing.** Nothing about a streak is shared, exported or shown to anybody else.
No screen displays another person's streak, and no feed mentions one.

**The second device.** The streak follows the identity, so a member sees the same
number on any phone they claim on. A guest's follows their token, which means
clearing site data loses the run along with everything else.

**Accessibility.** The flame glyph is hidden from assistive technology and the
number carries a label. The reveal is a dialog named for the rung — "Day 7 streak
reward" — and the card in it is only "Your new card" until it turns. The claim
button says which rung it is cashing rather than just "Claim", and its failure
text sits next to it rather than arriving as a toast.

## Edge cases

- **Two packs in one league day.** Impossible to double-count. One pack a day is
  already the rule, and the record has one row per person per day, so a double
  tear, a refresh mid-reveal or a retried request all land on the same day.
- **A phone whose local day turns before the league's.** The device offers a
  fresh pack, and opening it records against a league day that already has a row.
  The streak does not advance twice.
- **A run that dies before it is cashed.** The rung is gone. The button is on the
  summary on the day you earn it, and a milestone earned on a streak that then
  broke is not claimable, because the run no longer ends today or yesterday.
- **A rebuilt streak.** Re-earns the whole ladder, because a run that died and
  was rebuilt is genuinely a new run. Claims are keyed to the run's first day.
- **A guest history merged in behind an existing run.** Claiming a player can
  push a run's first day backwards. A rung already paid on that run stays paid.
- **Nothing in the catalogue to give.** _Nothing to give out right now. Try again
  in a bit._ No claim is filed and nothing is spent, so the rung is still there
  when there is something to pay it with.
- **A capstone that can only be a duplicate.** It still rolls mythic, and a
  duplicate that rolled better becomes the copy in the vault; the old one stays
  as a spare at its own level.
- **A guest whose cards move to an account.** What was waiting on the phone is waiting on the account
  afterwards, and each of them is paid once. A reward either of them had already collected on that
  run is not paid again: two phones that were both opening packs are one person's run, not two.
- **The same, when the account collected its own day 60 while the guest's run was going.** The joined
  run begins on the day of that collection, as it would have on one phone, so what the guest's phone
  showed as waiting can be gone from the list afterwards. Nothing owed is lost with it: the account
  can only have collected day 60 after every smaller reward of that run (the server refuses it
  otherwise), so each of those was paid already, for the same days. `tests/db/streaks.test.ts` has
  the case.
- **The day the capstone is cashed.** The flame drops back to 1 that same day,
  because the claim day is the first day of the new run. Tomorrow's pack makes it 2.

## Open questions and verification

- Whether a guest who signs up mid-summary sees the block change from the sign-in
  prompt to a Claim button without a reload was not confirmed by hand.
- The behaviour of a phone whose local day and the league day disagree was read
  from the two clocks and the day rule rather than watched across a real
  boundary; it is the item most likely to produce a confusing evening.
- Assumption: no surface anywhere shows one person another person's streak.
  Checked against every streak-facing server function and component at this
  commit.

Verified against willyoubemyhero commit `b46f330`; the promise of the next rung and the button
under a reward were read again at `e799764`, and the order the rewards are offered in at `4bf1f05`.
