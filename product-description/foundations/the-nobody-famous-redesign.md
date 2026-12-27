# The Nobody Famous redesign

## Summary

In the January 1 update the app takes the name of its card game, Nobody Famous, and every
screen is drawn again. The rules did not move: odds, prices, streak rungs, trade rules and
what a card is are the same as before, and so is everything already saved on a phone. What
moved is where things stand, what they are called and how they feel.

The other documents in this set were written before it. Read them for the rules and the
edge cases. Where one of them names a place, a colour or a button, this document wins. It is
one table per area: what the old text calls a thing, and what a person sees now.

## Names and places

| In the older documents                | On the screen now                                                                                                    |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Will YOU Be My Hero?, "Trading cards" | Nobody Famous. The web address and the installed app's entry are unchanged.                                          |
| The bottom bar of five or six tabs    | A dock of four or five: Vault, Trade, Packs, Market, You. See [navigation](navigation-and-screens.md).               |
| The Pack tab                          | Packs, a picture of the foil in the middle of the dock                                                               |
| The Shop tab, the Dust page           | Market                                                                                                               |
| The Board and League tabs             | Rows in the menu and under Clubhouse on You. The two screens share a heading, Draft Combine, and lead to each other. |
| The account menu                      | The You page. The menu button at the top holds Board, League, Awards and the switches of this phone.                 |
| The admin entry in the account menu   | A link at the foot of League                                                                                         |
| Cyan as the colour of "yours" or "go" | Gold is the one thing a screen asks you to do. Violet is the room, mint is good news, paper is a record.             |

## The vault

At the top is the **showcase**: three cards you put on display, standing in the light. They
are chosen with "Put on display" on a card or with Edit on the stage. They are kept on this
phone, for whoever is using it, and nobody else sees them. A card you no longer hold leaves
the stage by itself. A fourth takes the place of the third, and a message offers Undo. With
nothing chosen the stage shows your favourites, then your newest cards, and with no cards at
all it says how to get some. This is apart from [favourites](../cards/favourites.md), which still pin a card to the
top of the vault.

Under it is the **daily pack** as a ticket, with the streak on its stub. Once the pack is
open it shrinks to one line. "Finish your pack" takes its place when a pack is half open.

Then the cards, in one of four views: **Binder** is two to a row on a phone, **Gallery** one
large print at a time, **Compact** three to a row, and **Showcase** the stage alone. Search,
sorting, filters, folding and moving sections all work as described in
[the vault](../cards/the-vault.md).

A tapped card flies out of its sleeve to its own page, and back into the same sleeve.

## A card's page and the full-screen card

The card stands on a lit stage. Its finish, copies and pull rate are one line above the name,
and the buttons are Put on display, Trade (only with a spare) and Share. Times and splits, comments and the set come after.

A card you have not packed gives less away than it used to: its page no longer says, or
shows in a colour, which tier or finish it has. Times, ranks and splits from the combine are
public and still there.

## Opening a pack

The pack screen has no bars. It holds the pack, a way back to the vault and a sound button.

1. **Ready to rip?** The foil pack stands on a violet stage. Swipe across the gold seam, or
   tap Tear open. Let go early and the tear waits where it is; let go in the first seventh
   and it springs shut.
2. **Who's inside?** The cards come up face down. Tap the card or Reveal card. Nothing on
   the screen says how good it is before it has turned: that rule is unchanged and covers
   colour, sound, dots and what a screen reader hears.
3. The face lands, then the name, then "First pull", "Upgrade to Gold" or
   "Spare · 3 held".
4. **Today's pulls** is a paper receipt of the pack: each card, new or spare, and the price
   of a spare that can be sold on the spot. Below it are the streak and See my Vault.

A streak milestone and a finished set each get a screen of their own. A finished set never
plays over a card that is still face down.

## Trade, Market and You

**Trade** has three lists: Inbox, Sent and Feed. An offer lies on a table, yours on the left
and theirs on the right, and under every card is what you would hold before and after, such
as "2 → 1 held". Accepting is one more step, Review trade, that says the same in full. Your
own spares lie in a tray beside or below it, and tapping one starts an offer.

**Market** has three parts. _Cards_ is the shelf with a price tag on each. _My stall_ is what
you are selling. _Dust desk_ holds the bonus pull, burning a spare, selling a secret and
re-rolling a finish. Everything that spends or destroys now has a **review step** with the
copies, the price and the balance before and after. If the signal drops after you have said
yes, trying again can never charge twice. If the answer takes longer than six seconds the
sheet can be closed.

**You** opens on your collector pass with three counts. Under it are the streak, your
showcase, medals for sets and milestones, the clubhouse (Market, Draft Combine, League,
Awards), your player and account, and this phone's switches.

## Sound, touch and motion

Sound is **off until somebody turns it on**. The switch is in the menu, on You and on the
pack screen. A phone that had already chosen keeps its choice. The rest is in
[motion and sound](../cross-cutting/motion-and-sound.md).

## What a phone keeps

| Kept on the phone | Since the redesign                                                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Showcase          | New. Per person and event.                                                                                                   |
| Vault view        | The old choice of two or three a row is still read. The new views are stored beside it, so an older version still opens too. |
| Reduce motion     | New. Off unless chosen.                                                                                                      |
| Everything else   | Unchanged: favourites, order and folds, a pack in progress, sound, haptics, tilt.                                            |

## Open questions and verification

- Seen in a desktop browser with made-up cards, at phone and desktop sizes. Not yet tried on
  a real phone: the smoothness of the foil, haptics, tilt, the sound itself, Safari on iOS
  and an update over an installed app.
- The installed app's name and icons are set at the install service and not in this repository.

Read against willyoubemyhero commit `4f076bc`.
