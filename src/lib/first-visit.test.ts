import { describe, expect, it } from "vitest";
import { isFirstVisit, mayBeFirstVisit, type FirstVisit } from "./first-visit";

/** A phone nobody has opened a pack on. */
const stranger: FirstVisit = {
  roster: true,
  online: true,
  offers: 0,
  linking: false,
  account: { signedIn: false, loading: false },
  wasMember: false,
  member: false,
  actor: null,
  pack: "sealed",
  dealt: false,
  prints: 0,
  packsOpened: null,
};
const guest = { ...stranger, actor: "g:1", dealt: true };
const newMember = { ...stranger, member: true, actor: "m:1", dealt: true, packsOpened: 0 };

describe("isFirstVisit", () => {
  it.each<[string, FirstVisit]>([
    ["a phone nobody has opened a pack on", stranger],
    ["a guest whose first pack is still shut", guest],
    ["a member who has never opened one", newMember],
  ])("is one for %s", (_, visit) => expect(isFirstVisit(visit)).toBe(true));

  it.each<[string, FirstVisit]>([
    ["the names are not on the screen yet", { ...stranger, roster: false }],
    ["there is no signal to open anything with", { ...stranger, online: false }],
    ["an offer is waiting for them", { ...newMember, offers: 1 }],
    ["an account is still finding its cards", { ...stranger, linking: true }],
    ["nobody can say what they hold yet", { ...guest, prints: null }],
    ["they hold a card", { ...guest, prints: 1 }],
    ["today's pack is open", { ...guest, pack: "done" }],
    ["today's pack is half turned", { ...guest, pack: "torn" }],
    ["today's pack is not known yet", { ...stranger, pack: "loading" }],
    ["the server has no pack for them", { ...guest, dealt: false }],
    ["the server has no pack for a member", { ...newMember, dealt: false }],
    ["a member has opened one and lost the cards since", { ...newMember, packsOpened: 4 }],
    ["nobody can say whether a member has", { ...newMember, packsOpened: null }],
    ["this phone was somebody's before", { ...stranger, wasMember: true }],
    ["they are signed in to an account", { ...stranger, account: { signedIn: true, loading: false } }], // prettier-ignore
    ["the account is still loading", { ...stranger, account: { signedIn: false, loading: true } }],
  ])("is not one when %s", (_, visit) => expect(isFirstVisit(visit)).toBe(false));
});

describe("mayBeFirstVisit", () => {
  const loading = { signedIn: false, loading: true };
  it.each<[string, FirstVisit, boolean]>([
    ["the pack is still being looked up", { ...stranger, pack: "loading" }, true],
    ["the account is still being looked up", { ...guest, account: loading }, true],
    ["both are", { ...stranger, pack: "loading", account: loading }, true],
    ["it is known to be one", stranger, false],
    ["they hold a card, whatever else comes", { ...guest, prints: 2, pack: "loading" }, false],
    ["today's pack is open", { ...guest, pack: "done", account: loading }, false],
    ["this phone was somebody's before", { ...stranger, wasMember: true, pack: "loading" }, false],
  ])("while %s", (_, visit, maybe) => expect(mayBeFirstVisit(visit)).toBe(maybe));
});
