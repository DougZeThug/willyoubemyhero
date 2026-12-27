// The id a purchase goes out under, kept until that purchase is known to have landed.
//
// A lost response is the worst bug spending could ship: the dust is gone, the screen says it
// did not work, and the obvious next move is to press the button again. The server answers a
// repeat of the same id with what it already sold, so everything depends on the second press
// carrying the first one's id.
//
// OUT HERE AND NOT IN THE PANEL. Component state forgets the id the moment somebody looks at
// another section of the market, and that is just what a person does while wondering whether
// it went through. Keyed by who is spending, so a phone that changes hands never answers one
// person with the other's purchase. In memory only: an id from yesterday vouches for nothing.
const open = new Map<string, string>();

/** The same id for the same purchase, until `spendLanded`. */
export function spendId(purchase: string): string {
  const waiting = open.get(purchase);
  if (waiting) return waiting;
  const id = crypto.randomUUID();
  open.set(purchase, id);
  return id;
}

/** It went through and the screen said so: the next press is a new purchase. */
export function spendLanded(purchase: string) {
  open.delete(purchase);
}
