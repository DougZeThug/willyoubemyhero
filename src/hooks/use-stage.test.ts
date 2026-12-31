// What an unread shelf does to the display. Saving writes the whole display down, so a pinned card
// nobody could look up has to be in what the sheet opens with, or it is taken down by looking.
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { showcaseOwner } from "@/lib/showcase";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import type { OwnedSecret } from "@/lib/secret-cards";
import { useStage } from "./use-stage";

const receipt = vi.hoisted(() => ({ current: null as readonly string[] | null }));
vi.mock("@/hooks/use-receipt-order", () => ({ useReceiptOrder: () => receipt.current }));

type Args = Parameters<typeof useStage>[0];
const secret = (id: string) =>
  ({ id, name: id, firstPulledOn: "2026-12-01", collection: "pets", artUrl: "" }) as OwnedSecret;
const PINS = ["s:gary", "p:ep-bob", "s:duke"];
const BASE: Args = {
  actor: "m:me",
  eventId: "e1",
  waiting: false,
  rosterUnread: false,
  roster: [{ id: "ep-bob", participant: { name: "Bob", nickname: null, fantasy_team_name: null } }],
  faces: undefined,
  collected: {},
  secrets: { data: { cards: [secret("gary"), secret("duke")] }, isLoading: false },
};
const LOADING = { isLoading: true };
const FAILED = { isLoading: false };

function pin(ids: readonly string[] | null) {
  localStorage.clear();
  if (ids)
    localStorage.setItem(
      STORAGE_KEYS.showcase,
      JSON.stringify({ v: 1, pins: { [showcaseOwner("m:me", "e1")]: ids } }),
    );
}
const stage = (over: Partial<Args> = {}) =>
  renderHook((props: Args) => useStage(props), { initialProps: { ...BASE, ...over } });

beforeEach(() => pin(PINS));

describe("editing a display with a shelf missing", () => {
  it.each([
    ["still on its way", LOADING, "loading"],
    ["not to be read", FAILED, "failed"],
  ] as const)("starts from all three, in order, with the sets %s", (_, secrets, late) => {
    const { editor, ids, missing } = stage({ secrets }).result.current;
    expect(ids).toEqual(["p:ep-bob"]);
    expect(editor.start).toEqual(PINS);
    expect(editor.late).toBe(late);
    expect(missing).toBe(late);
    expect(PINS.map(editor.unread)).toEqual([true, false, true]);
  });

  it.each([
    ["while the sets are on their way", { secrets: LOADING }, true],
    ["while nobody knows whose cards these are", { waiting: true }, true],
    ["but not for a shelf that could not be read", { secrets: FAILED }, false],
    ["and not once all of it is there", {}, false],
  ] as const)("holds its place and shows no other display %s", (_, over, coming) => {
    expect(stage(over).result.current.coming).toBe(coming);
  });

  it("waits for nothing a chosen display does not need", () => {
    pin(["p:ep-bob"]);
    expect(stage({ secrets: LOADING }).result.current.coming).toBe(false);
  });

  it("keeps a player's place too when the count of them failed", () => {
    const { editor, missing } = stage({ roster: [], rosterUnread: true }).result.current;
    expect(editor.start).toEqual(PINS);
    expect(missing).toBe("failed");
  });

  it("lets go of a card that is really gone, once everything has been read", () => {
    const { editor, missing } = stage({
      secrets: { data: { cards: [secret("duke")] }, isLoading: false },
    }).result.current;
    expect(editor.start).toEqual(["p:ep-bob", "s:duke"]);
    expect(editor.unread("s:gary")).toBe(false);
    expect(missing).toBeNull();
  });

  it("gives all three back after a save that changed nothing", () => {
    const view = stage({ secrets: FAILED });
    act(() => view.result.current.save(view.result.current.editor.start ?? []));
    view.rerender(BASE);
    expect(view.result.current.ids).toEqual(PINS);
  });

  it("loses none of them to a retry that is still reading with the sheet open", () => {
    // The count failed, "Try again" was pressed in the sheet, and nothing is held meanwhile.
    const view = stage({ rosterUnread: true });
    expect(view.result.current.editor.start).toEqual(PINS);
    view.rerender({ ...BASE, rosterUnread: true, waiting: true });
    const { editor } = view.result.current;
    expect(editor.held).toEqual([]);
    expect(PINS.map(editor.unread)).toEqual([true, true, true]);
    expect(editor.late).toBe("loading");
  });

  it("offers nothing to edit while a suggestion is still being made up", () => {
    pin(null);
    expect(stage({ secrets: LOADING }).result.current.editor.start).toBeNull();
    // Nobody has chosen anything here that a broken read could take down.
    expect(stage({ secrets: FAILED }).result.current.editor.start).toEqual(["p:ep-bob"]);
  });

  it("does not call an emptied stage a missing one", () => {
    pin([]);
    const { editor, missing } = stage({ secrets: FAILED }).result.current;
    expect(editor.start).toEqual([]);
    expect(missing).toBeNull();
  });

  it("changes nothing while the collection itself is on its way", () => {
    const { editor, pins } = stage({ waiting: true }).result.current;
    expect(editor.start).toBeNull();
    expect(pins).toBeNull();
  });
});

describe("a display nobody has chosen", () => {
  beforeEach(() => {
    pin(null);
    receipt.current = ["s:gary", "p:ep-bob", "s:duke"];
    return () => (receipt.current = null);
  });
  const ids = (over: Partial<Args> = {}) => stage(over).result.current.ids;

  it("has a first pack the way its receipt had it", () => {
    expect(ids()).toEqual(["s:gary", "p:ep-bob", "s:duke"]);
    receipt.current = null;
    expect(ids()).toEqual(["s:duke", "s:gary", "p:ep-bob"]);
  });

  it("goes by the newest again once there is more than one pack in it", () => {
    const later = { ...secret("olive"), firstPulledOn: "2026-12-09" };
    const secrets = { data: { cards: [secret("gary"), secret("duke"), later] }, isLoading: false };
    expect(ids({ secrets })).toEqual(["s:olive", "s:gary", "s:duke"]);
  });

  it("has the pack just opened the way its receipt had it, with older cards behind it", () => {
    const old = { ...secret("olive"), firstPulledOn: "2020-01-01" };
    const secrets = { data: { cards: [old, secret("gary"), secret("duke")] }, isLoading: false };
    // Each turned over, or filed, in a minute of its own.
    const bob = { eventParticipantId: "ep-bob", count: 1, pulledAt: Date.parse("2026-12-02") };
    const collected: Args["collected"] = { "ep-bob": { ...bob, tier: "base" } };
    expect(ids({ secrets, collected })).toEqual(["s:gary", "p:ep-bob", "s:duke"]);
    receipt.current = null;
    expect(ids({ secrets, collected })).toEqual(["p:ep-bob", "s:duke", "s:gary"]);
  });

  it("puts nothing there that they no longer hold, and favorites before all of it", () => {
    const secrets = { data: { cards: [secret("duke")] }, isLoading: false };
    expect(ids({ secrets })).toEqual(["p:ep-bob", "s:duke"]);
    expect(ids({ suggested: ["s:duke"] })).toEqual(["s:duke", "s:gary", "p:ep-bob"]);
  });

  it("is never put over one that somebody has chosen", () => {
    pin(["s:duke", "s:gary"]);
    expect(ids()).toEqual(["s:duke", "s:gary"]);
    pin([]);
    expect(ids()).toEqual([]);
  });
});
