// Which of somebody's own cards belong together. A wrong link here would be a claim about who
// somebody is, so what it must not join is as much of this as what it does.
import { describe, expect, it } from "vitest";
import { alsoHeld, whoElse, type From } from "./also-held";
import type { OwnedSecret } from "./secret-cards";

const card = (id: string, name: string, over: Partial<OwnedSecret> = {}): OwnedSecret => ({
  id,
  name,
  flavour: null,
  foil: "rosette",
  borderFx: "none",
  collection: "teams",
  artUrl: null,
  backUrl: null,
  tier: "common",
  firstPulledOn: "2026-07-28",
  count: 1,
  ownerCount: 1,
  ...over,
});
const player = (name: string): From => ({ kind: "roster", id: name, name });
const secret = ({ id, name }: OwnedSecret): From => ({ kind: "secret", id, name });
const ids = (from: From, mine: OwnedSecret[]) => alsoHeld(from, mine).map((one) => one.id);

// First names on the print, and the whole ones an editor added to be found by.
const TEAM = card("team", "Loose Change", { people: ["Bean", "Kit"], aliases: ["Bean Ashby", "Kit Cobble"] }); // prettier-ignore
const BEAN = card("bean", "Bean Ashby", { aliases: ["Loose Change"] });
const KIT = card("kit", "Kit Cobble", { aliases: ["Loose Change"] });

describe("the cards that belong with one", () => {
  it("is the team under a player, off the roster or out of a set", () => {
    expect(ids(player("Bean Ashby"), [TEAM])).toEqual(["team"]);
    expect(ids(secret(BEAN), [BEAN, TEAM])).toEqual(["team"]);
  });

  it("is the players under a team, each in every print there is of them, one name at a time", () => {
    const again = card("bean-2", "Bean Ashby", { collection: "party" });
    expect(ids(secret(TEAM), [BEAN, TEAM, KIT, again])).toEqual(["bean", "bean-2", "kit"]);
  });

  it("is the owner under a pet and the pet under its owner, whichever of the two says so", () => {
    const pet = card("pet", "Biscuit", { people: ["Wren Cobble"] });
    const wren = card("wren", "Wren Cobble");
    expect(ids(secret(pet), [pet, wren])).toEqual(["wren"]);
    expect(ids(secret(wren), [pet, wren])).toEqual(["pet"]);
    expect(ids(player("Wren Cobble"), [pet])).toEqual(["pet"]);
  });

  it("goes by the name and not by how it is punctuated, or what tells two prints of it apart", () => {
    const team = card("t", "Rory & Jo (by the grill)", { aliases: ["Jo O’Hara"] });
    const jo = card("jo", "Jo O'Hara", { aliases: ["Rory and Jo"] });
    expect(ids(secret(jo), [jo, team])).toEqual(["t"]);
  });

  it("is a team with the family's name in it too", () => {
    const team = card("t", "Ashby Lights", { aliases: ["Bean Ashby"] });
    expect(ids(player("Bean Ashby"), [team])).toEqual(["t"]);
  });

  it("never joins two by a first name that only one of them says", () => {
    const team = card("t", "Loose Change", { people: ["Dana", "Kit"] });
    const dana = card("dana", "Dana");
    expect(ids(secret(dana), [dana, team])).toEqual([]);
    expect(ids(secret(team), [dana, team])).toEqual([]);
    // Both of them saying it is an editor saying it twice.
    const sure = card("dana", "Dana", { aliases: ["Loose Change"] });
    expect(ids(secret(sure), [sure, team])).toEqual(["t"]);
  });

  it("is not another print of the same one, also where that spells the name its own way", () => {
    const other = card("bean-2", "Bean Ashby", { collection: "party" });
    const short = card("bean-3", "Beanie Ashby", { aliases: ["Bean Ashby", "Loose Change"] });
    expect(ids(secret(BEAN), [BEAN, other])).toEqual([]);
    expect(ids(player("Bean Ashby"), [other, short, TEAM])).toEqual(["team"]);
  });

  it("has nothing in it that they do not hold, and nothing for a card that is not theirs", () => {
    expect(ids(secret(BEAN), [BEAN])).toEqual([]);
    expect(ids(secret(BEAN), [TEAM])).toEqual([]);
    expect(ids(player("Nobody Else"), [TEAM, BEAN])).toEqual([]);
  });
});

it.each([
  [["Loose Change"], "Loose Change"],
  [["Bean", "Bean"], "Bean"],
  [["Bean", "Kit"], "Bean and Kit"],
  [["Bean", "Kit", "Wren"], "Bean, Kit and Wren"],
  [["Bean", "Kit", "Wren", "Dana"], "Bean, Kit and 2 more"],
])("names %j as %s", (names, said) => {
  expect(whoElse(names.map((name, i) => card(String(i), name)))).toBe(said);
});
