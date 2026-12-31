import { describe, expect, it } from "vitest";
import { namesFoundBy, vaultSearch } from "./vault-search";

const finds = (query: string, name: string, people?: string[]) =>
  vaultSearch(query)?.(name, people) ?? null;

describe("vaultSearch", () => {
  it("asks nothing of an empty field, or one with only spaces in it", () => {
    expect(vaultSearch("")).toBeNull();
    expect(vaultSearch("   ")).toBeNull();
  });

  it.each([
    ["any part of a card's own name", "zeb", "The Gazebo"],
    ["the name with its points left out", "bean dbag", "Bean D.Bag"],
    ["the name with its points as gaps", "bean d bag", "Bean D.Bag"],
    ["the name with a gap that is not in it", "bean d.bag", "Bean D. Bag"],
    ["the name run together", "dbag", "Bean D. Bag"],
    ["a name typed with the other apostrophe", "nan's", "Nan’s Clinic"],
    ["a name typed without its apostrophe", "nans cl", "Nan’s Clinic"],
    ["a name typed without its accent", "zoe", "Zoë"],
    ["a name typed with an accent it has not", "zoé", "Zoe"],
    ["a sign that is on the card", "♥", "Queen of ♥"],
  ])("finds %s", (_what, query, name) => {
    expect(finds(query, name)).toBe(true);
  });

  it.each([
    ["one person", "kj", true],
    ["another", "dana", true],
    ["both, as printed", "dana kj", true],
    ["both, the other way round", "kj dana", true],
    ["both, with the sign between them", "Dana & KJ", true],
    ["the start of a name", "da", true],
    ["a person and the card", "bean kj", true],
    ["a person who is not on it", "sam", false],
    ["one who is and one who is not", "dana sam", false],
    ["the middle of a name", "ana", false],
    ["two names as if they were one", "danak", false],
  ])("goes by the people on a card: %s", (_what, query, found) => {
    expect(finds(query, "Bean D.Bag", ["Dana", "KJ"])).toBe(found);
  });

  it("keeps two letters that are a whole name out of the names they are in the middle of", () => {
    expect(finds("kj", "Team One", ["Rakjel"])).toBe(false);
    expect(finds("kj", "Team Two", ["K.J."])).toBe(true);
  });

  it.each(["K.J.", "KJ", "K. J."])(
    "takes a pair of initials for one name: %s on the card",
    (kj) => {
      for (const query of ["kj", "k.j.", "k.j", "k j", "K. J."]) {
        expect(finds(query, "Bean D.Bag", ["Dana", kj])).toBe(true);
        expect(finds(`Dana & ${query}`, "Bean D.Bag", ["Dana", kj])).toBe(true);
        expect(finds(`${query} and Dana`, "Bean D.Bag", ["Dana", kj])).toBe(true);
      }
      // One of the two letters is not the other name, and neither is a word with them in it.
      expect(finds("dana & k.b.", "Bean D.Bag", ["Dana", kj])).toBe(false);
      expect(finds("dana kjell", "Bean D.Bag", ["Dana", kj])).toBe(false);
      expect(finds("dana & k.j.", "Team Two", ["Dana", "Rakjel"])).toBe(false);
    },
  );

  it("goes by an approved spelling without touching the one that is printed", () => {
    // The print says one thing and its owner spells it another way: both are written down.
    const known = ["Remy Costello", "Remy Costella"];
    for (const query of ["costello", "costella", "remy costello", "Remy Costella"])
      expect(finds(query, "Costello's Corner", known)).toBe(true);
    expect(
      namesFoundBy("costella", { name: "Costello's Corner", people: ["Remy Costello"], aliases: ["Remy Costella"] }), // prettier-ignore
    ).toEqual(["Remy Costella"]);
  });

  it("does not take the second letter of a pair for the start of another name", () => {
    const card = { name: "Bean D.Bag", people: ["Dana", "KJ"], aliases: ["Jolly Few", "Loose Change"] }; // prettier-ignore
    expect(namesFoundBy("loose k.j.", card)).toEqual(["Loose Change"]);
  });

  it("finds a person by any of their names", () => {
    expect(finds("moss", "Team One", ["Kit Moss Sr."])).toBe(true);
    expect(finds("kit moss sr", "Team One", ["Kit Moss Sr."])).toBe(true);
  });

  it("takes any other name it is known by, with who is on it", () => {
    const known = ["Dana", "Loose Change"];
    expect(finds("loose change", "Kit Moss", known)).toBe(true);
    expect(finds("change", "Kit Moss", known)).toBe(true);
    expect(finds("kit loose", "Kit Moss", known)).toBe(true);
    expect(finds("oose", "Kit Moss", known)).toBe(false);
    expect(finds("dana moss", "Loose Change", ["Dana", "KJ"])).toBe(false);
  });

  it("finds a team by a whole name an editor confirmed, and not by another of that first name", () => {
    const people = ["Bean", "Kit"];
    // The print has first names alone, and those are nobody in particular.
    expect(finds("kit cobble", "Sunday Club", people)).toBe(false);
    const known = [...people, "Bean Ashby", "Kit Cobble"];
    for (const query of ["Kit Cobble", "bean ashby", "sunday club", "kit"])
      expect(finds(query, "Sunday Club", known)).toBe(true);
    expect(finds("Kit Moss", "Sunday Club", known)).toBe(false);
    expect(
      namesFoundBy("kit cobble", { name: "Sunday Club", people, aliases: ["Bean Ashby", "Kit Cobble"] }), // prettier-ignore
    ).toEqual(["Kit Cobble"]);
  });

  it("reads the & on a print and the word somebody types for it as one", () => {
    for (const query of ["salt & pepper", "salt and pepper", "salt and", "Salt pepper"]) {
      expect(finds(query, "Kit Moss", ["Salt & Pepper"])).toBe(true);
      expect(finds(query, "Salt & Pepper")).toBe(true);
      expect(finds(query, "Salt and Pepper")).toBe(true);
    }
    // From the middle of a word only in a card's own name.
    for (const title of ["Salt & Pepper", "Salt and Pepper"]) {
      expect(finds("alt and pep", title)).toBe(true);
      expect(finds("alt & pep", title)).toBe(true);
    }
    expect(finds("nd bo", "Andy and Bo")).toBe(true);
    expect(finds("alt and pep", "Kit Moss", ["Salt & Pepper"])).toBe(false);
    expect(finds("and", "Team One", ["Andy"])).toBe(true);
    expect(finds("and", "Team One", ["Salt & Pepper"])).toBe(false);
  });

  it.each([
    ["the whole of one", "loose change", ["Loose Change"]],
    ["the part of it that nothing else on the card answers", "kit loose", ["Loose Change"]],
    ["the same, after a name on the card", "dana sun", ["Sunday Club"]],
    ["nothing, for what the card itself says", "kit moss", []],
    ["nothing, for who is on it", "dana kit", []],
    ["nothing from the middle of one", "oose", []],
    ["nothing", " ", []],
  ])("says which of its other names brought a card up: %s", (_what, query, names) => {
    const aliases = ["Loose Change", "Sunday Club"];
    expect(namesFoundBy(query, { name: "Kit Moss", people: ["Dana"], aliases })).toEqual(names);
  });

  it("does not say it is there for its set, which it stands under", () => {
    const card = { name: "Kit Moss", people: ["Dana"], aliases: ["Portia Lane", "Loose Change"] };
    // "Port" is in both. The set answers for all of it.
    expect(namesFoundBy("porch lights", { ...card, set: "Porch Lights" })).toEqual([]);
    expect(namesFoundBy("loose lights", { ...card, set: "Porch Lights" })).toEqual([
      "Loose Change",
    ]);
    expect(namesFoundBy("loose lights", { ...card, set: null })).toEqual(["Loose Change"]);
  });

  it("goes by the name alone where nobody has written down who is on it", () => {
    expect(finds("dana", "Bean D.Bag")).toBe(false);
    expect(finds("bean", "Bean D.Bag")).toBe(true);
    // Words of a name are not looked for one by one: that would find far too much.
    expect(finds("the ox", "The Big Ox Band")).toBe(false);
  });
});
