import { describe, expect, it } from "vitest";
import { setEditRefusal } from "./secret-set-edit";

// Refusals resolve, so they reach the toast's success arm as a bare code. Two codes pointed at the
// name line, which a delete never sends, instead of the Hide button beside it.
describe("setEditRefusal", () => {
  it("points a set that still has cards at Hide", () => {
    expect(setEditRefusal("in_use")).toBe("That set still has cards in it — hide it instead");
  });

  it("points a set somebody has finished at Hide too", () => {
    // An empty set with trophies cannot be deleted whatever is typed; hiding is the answer.
    expect(setEditRefusal("has_trophies")).toBe(
      "Somebody has already finished that set — hide it instead",
    );
  });

  it("says which pack a set has to stay for", () => {
    expect(setEditRefusal("promised")).toMatch(/special pack promises a card of that set/);
  });

  it("says so when the set is already gone", () => {
    // updateSecretCollection's miss: another tab, or another phone in the
    // garden, deleted it between the list load and the rename.
    expect(setEditRefusal("not_found")).toBe("That set is already gone — pull to refresh");
  });

  it("names the clash for a duplicate set name", () => {
    expect(setEditRefusal("exists")).toBe("There's already a set with that name");
  });

  it("keeps the name line for the name a create actually refused", () => {
    expect(setEditRefusal("bad_name")).toBe("That name doesn't work — try letters and numbers");
  });

  it("falls back to the name line for a reason it has never seen", () => {
    // The likelier next reason is another validation, not another conflict.
    expect(setEditRefusal("something_new")).toBe(
      "That name doesn't work — try letters and numbers",
    );
    expect(setEditRefusal()).toBe("That name doesn't work — try letters and numbers");
  });
});
