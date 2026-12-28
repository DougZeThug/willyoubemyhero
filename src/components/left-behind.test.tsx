// Around the moment a guest gets a name: what they are told before, and the copy after.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LeftBehind } from "./left-behind";
import { StaysOnPhone } from "./stays-on-phone";
import type { StageCard } from "./showcase-stage";
import { noteGuestClaim } from "@/lib/left-behind";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { createQueryWrapper } from "@/test/query";

const actor = vi.fn<() => string | null>(() => "g:1");
vi.mock("@/hooks/use-daily-secret", () => ({ useSecretActor: () => actor() }));

const { wrapper } = createQueryWrapper();
const HELD: StageCard[] = [
  { id: "p:dana", name: "Dana", url: null },
  { id: "p:kj", name: "KJ", url: null },
];
type Notes = Record<string, Record<string, object>>;
const put = (notes: Notes, showcase: { pins?: object; lines?: object } = {}) => {
  localStorage.setItem(STORAGE_KEYS.editionNotes, JSON.stringify({ v: 1, notes }));
  localStorage.setItem(
    STORAGE_KEYS.showcase,
    JSON.stringify({ v: 1, pins: {}, lines: {}, ...showcase }),
  );
};
/** The same, under an app that is open. */
const now = (notes: Notes, stage?: { pins?: object; lines?: object }) => {
  put(notes, stage);
  act(() => void window.dispatchEvent(new StorageEvent("storage", { key: null })));
};
const notes = () => JSON.parse(localStorage.getItem(STORAGE_KEYS.editionNotes)!).notes as Notes;
const showcase = () => JSON.parse(localStorage.getItem(STORAGE_KEYS.showcase)!) as { pins: object; lines: object }; // prettier-ignore
const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  actor.mockReturnValue("g:1");
  window.dispatchEvent(new StorageEvent("storage", { key: null }));
  // The sheet is a vaul drawer, which claims the pointer on press; jsdom has no capture.
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const name of ["hasPointerCapture", "setPointerCapture", "releasePointerCapture"] as const)
    delete (HTMLElement.prototype as Partial<HTMLElement>)[name];
});

describe("before a guest gets a name", () => {
  const text = () => render(<StaysOnPhone />).container.textContent;

  it("names what stays, and what signing in to an old account does to it", () => {
    put(
      { "g:1": { "p:dana": { text: "Snores" }, "p:kj": { text: "Cheats" } } },
      { pins: { "g:1|event": ["p:dana"] }, lines: { "g:1|event": "The lawyers" } },
    );
    expect(text()).toMatch(
      /^Your Showcase, its title and 2 edition notes stay in this browser\..*You then offers to copy them.*an account you already have, and they stay with the guest/,
    );
  });

  it.each([
    ["one note", { "g:1": { "p:dana": { text: "Snores" } } }, {}, "1 edition note stays"],
    ["a display alone", {}, { pins: { "g:1|event": ["p:a"] } }, "Your Showcase stays"],
  ])("says it in the singular for %s", (_, theirs, stage, says) => {
    put(theirs, stage);
    expect(text()).toContain(says);
  });

  it("says nothing to a guest with nothing, about somebody else's, or to a member", () => {
    put({ "m:kj": { "p:dana": { text: "Snores" } } }, { pins: { "g:12|event": ["p:a"] } });
    expect(text()).toBe("");
    actor.mockReturnValue("m:kj");
    expect(text()).toBe("");
  });
});

describe("after it", () => {
  const offer = (over: { actor?: string; eventId?: string | null } = {}) =>
    render(<LeftBehind actor="m:me" name="Sam" eventId="event" held={HELD} {...over} />, {
      wrapper,
    });
  const open = async () => {
    await press("See what to copy");
    return within(await screen.findByRole("dialog", { name: "Copy to Sam?" }));
  };
  const claimed = (guest = "1") => act(() => void noteGuestClaim(guest, "me"));

  it("offers nothing to somebody who only signed in, on the same phone", () => {
    put({ "g:1": { "p:dana": { text: "Snores" } } });
    expect(offer().container).toBeEmptyDOMElement();
  });

  it("offers nothing to the next account on it either", () => {
    put({ "g:1": { "p:dana": { text: "Snores" } } });
    claimed();
    expect(offer({ actor: "m:next" }).container).toBeEmptyDOMElement();
  });

  it("copies what is ticked after it was looked at, and takes nothing from the guest", async () => {
    put(
      { "g:1": { "p:dana": { text: "Snores" }, "s:gone": { text: "Cheats" } } },
      { pins: { "g:1|event": ["p:dana", "p:kj"] }, lines: { "g:1|event": "The lawyers" } },
    );
    claimed();
    offer();
    expect(screen.getByText(/A display and 2 edition notes, from before you were Sam/)).toBeInTheDocument(); // prettier-ignore
    expect(notes()["m:me"]).toBeUndefined();
    const sheet = await open();
    expect(sheet.getByText("The lawyers")).toBeInTheDocument();
    expect(sheet.getByText("Snores")).toBeInTheDocument();
    await userEvent.click(
      sheet.getByRole("checkbox", { name: "A note on a card that can't be shown now" }),
    );
    await userEvent.click(sheet.getByRole("button", { name: "Copy 2 of 3" }));

    expect(notes()["m:me"]).toEqual({ "p:dana": { text: "Snores" } });
    expect(Object.keys(notes()["g:1"]!)).toHaveLength(2);
    expect(showcase()).toMatchObject({
      pins: { "g:1|event": ["p:dana", "p:kj"], "m:me|event": ["p:dana", "p:kj"] },
      lines: { "g:1|event": "The lawyers", "m:me|event": "The lawyers" },
    });
    // The one that was not copied can still be.
    expect(screen.getByText(/1 edition note, from before/)).toBeInTheDocument();
  });

  it("shows both where they have one of their own, and keeps theirs unless they tick it", async () => {
    put(
      { "g:1": { "p:dana": { text: "Snores" } }, "m:me": { "p:dana": { text: "A saint" } } },
      { pins: { "g:1|event": ["p:kj"], "m:me|event": ["p:dana"] } },
    );
    claimed();
    offer();
    const sheet = await open();
    const note = sheet.getByRole("checkbox", { name: "The note on Dana" });
    expect(note).not.toBeChecked();
    expect(note).toHaveAccessibleDescription(/one of your own, and it stays/);
    expect(sheet.getByText("A saint")).toBeInTheDocument();
    expect(sheet.getByRole("button", { name: "Copy 0 of 2" })).toBeDisabled();
    await userEvent.click(note);
    expect(note).toHaveAccessibleDescription(/This one of yours goes/);
    await userEvent.click(sheet.getByRole("button", { name: "Copy 1 of 2" }));
    expect(notes()["m:me"]).toEqual({ "p:dana": { text: "Snores" } });
    expect(showcase().pins).toMatchObject({ "m:me|event": ["p:dana"] });
  });

  it("goes on to what an earlier guest made, once the last one's is all copied", async () => {
    put({ "g:1": { "p:kj": { text: "Cheats" } }, "g:2": { "p:dana": { text: "Snores" } } });
    claimed("1");
    claimed("2");
    offer();
    let sheet = await open();
    expect(sheet.getByText("Snores")).toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: "Copy 1 of 1" }));
    sheet = await open();
    expect(sheet.getByText("Cheats")).toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: "Copy 1 of 1" }));
    expect(notes()["m:me"]).toEqual({ "p:dana": { text: "Snores" }, "p:kj": { text: "Cheats" } });
    expect(screen.queryByRole("button", { name: "See what to copy" })).toBeNull();
  });

  it("goes on to an earlier guest also when the last one has nothing any more", () => {
    put({ "g:1": { "p:kj": { text: "Cheats" } }, "g:2": { "p:dana": { text: "Snores" } } });
    claimed("1");
    claimed("2");
    now({ "g:1": { "p:kj": { text: "Cheats" } } });
    offer();
    expect(screen.getByText(/1 edition note, from before/)).toBeInTheDocument();
  });

  it("does not offer the first ones again when they change a copy", async () => {
    put({ "g:1": { "p:dana": { text: "Snores" } } });
    claimed();
    const view = offer();
    const sheet = await open();
    await userEvent.click(sheet.getByRole("button", { name: "Copy 1 of 1" }));
    view.unmount();
    now({ "g:1": { "p:dana": { text: "Snores" } }, "m:me": { "p:dana": { text: "A saint" } } });
    expect(offer().container).toBeEmptyDOMElement();
  });

  // Two guests wrote about the same card. Copying the second one's note must not bring the first
  // one's back, also while the app has no event to look a display up for.
  it("does not go round between two guests, with no event either", async () => {
    put({ "g:1": { "p:dana": { text: "Cheats" } }, "g:2": { "p:dana": { text: "Snores" } } });
    claimed("1");
    claimed("2");
    offer({ eventId: null });
    let sheet = await open();
    await userEvent.click(sheet.getByRole("button", { name: "Copy 1 of 1" }));
    sheet = await open();
    await userEvent.click(sheet.getByRole("checkbox", { name: "The note on Dana" }));
    await userEvent.click(sheet.getByRole("button", { name: "Copy 1 of 1" }));
    expect(notes()["m:me"]).toEqual({ "p:dana": { text: "Cheats" } });
    expect(screen.queryByRole("button", { name: "See what to copy" })).toBeNull();
  });

  it("still offers the display of another event once everything of this one is copied", async () => {
    put({ "g:1": { "p:dana": { text: "Snores" } } }, { pins: { "g:1|last": ["p:kj"] } });
    claimed();
    const view = offer();
    const sheet = await open();
    await userEvent.click(sheet.getByRole("button", { name: "Copy 1 of 1" }));
    view.unmount();
    offer({ eventId: "last" });
    expect(screen.getByText(/A display, from before/)).toBeInTheDocument();
  });

  it("does not come back once they have said to leave it", async () => {
    put({ "g:1": { "p:dana": { text: "Snores" } } });
    claimed();
    const view = offer();
    const sheet = await open();
    await userEvent.click(sheet.getByRole("button", { name: "Leave them with the guest" }));
    view.unmount();
    expect(offer().container).toBeEmptyDOMElement();
    expect(Object.keys(notes())).toEqual(["g:1"]);
  });

  it("asks again about one they wrote in another tab while the sheet was up", async () => {
    const theirs = { "p:dana": { text: "Snores" }, "p:kj": { text: "Cheats" } };
    put({ "g:1": theirs });
    claimed();
    offer();
    const sheet = await open();
    now({ "g:1": theirs, "m:me": { "p:dana": { text: "A saint" } } });
    await userEvent.click(sheet.getByRole("button", { name: "Copy 2 of 2" }));

    expect(notes()["m:me"]).toEqual({ "p:dana": { text: "A saint" } });
    expect(sheet.getByRole("alert")).toHaveTextContent(/has changed since you opened this/);
    expect(sheet.getByRole("checkbox", { name: "The note on Dana" })).not.toBeChecked();
    expect(sheet.getByText("A saint")).toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: "Copy 1 of 2" }));
    expect(notes()["m:me"]).toEqual({ "p:dana": { text: "A saint" }, "p:kj": { text: "Cheats" } });
  });

  it("asks again about a display that was changed there too", async () => {
    const pins = { "g:1|event": ["p:dana"] };
    put({}, { pins });
    claimed();
    offer();
    const sheet = await open();
    now({}, { pins: { ...pins, "m:me|event": ["p:kj"] }, lines: { "m:me|event": "Mine" } });
    await userEvent.click(sheet.getByRole("button", { name: "Copy 1 of 1" }));
    expect(showcase().pins).toMatchObject({ "m:me|event": ["p:kj"] });
    expect(sheet.getByText("Mine")).toBeInTheDocument();
    expect(sheet.getByRole("button", { name: "Copy 0 of 1" })).toBeDisabled();
  });

  it("puts nothing in the place of theirs once the guest's display was emptied there", async () => {
    put({}, { pins: { "g:1|event": ["p:dana"] } });
    claimed();
    offer();
    const sheet = await open();
    now({}, { pins: { "g:1|event": [], "m:me|event": ["p:kj"] }, lines: { "m:me|event": "Mine" } });
    await userEvent.click(sheet.getByRole("button", { name: "Copy 1 of 1" }));
    expect(showcase()).toMatchObject({
      pins: { "m:me|event": ["p:kj"] },
      lines: { "m:me|event": "Mine" },
    });
  });

  it("leaves one alone that was copied there, and changed by them since", async () => {
    const theirs = { "p:dana": { text: "Snores" }, "p:kj": { text: "Cheats" } };
    put({ "g:1": theirs });
    claimed();
    offer();
    const sheet = await open();
    localStorage.setItem(
      STORAGE_KEYS.guestClaims,
      JSON.stringify({ v: 1, claims: { "g:1": { to: "m:me", copied: ["p:dana"] } } }),
    );
    now({ "g:1": theirs, "m:me": { "p:dana": { text: "Snores, and denies it" } } });
    await userEvent.click(sheet.getByRole("button", { name: "Copy 2 of 2" }));
    expect(notes()["m:me"]).toEqual({
      "p:dana": { text: "Snores, and denies it" },
      "p:kj": { text: "Cheats" },
    });
  });

  it("leaves it alone when they try a refused copy again as well", async () => {
    const theirs = { "p:dana": { text: "Snores" }, "p:kj": { text: "Cheats" } };
    put({ "g:1": theirs });
    claimed();
    offer();
    const sheet = await open();
    const no = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("no room", "QuotaExceededError");
    });
    await userEvent.click(sheet.getByRole("button", { name: "Copy 2 of 2" }));
    no.mockRestore();
    localStorage.setItem(
      STORAGE_KEYS.guestClaims,
      JSON.stringify({ v: 1, claims: { "g:1": { to: "m:me", copied: ["p:dana"] } } }),
    );
    now({ "g:1": theirs, "m:me": { "p:dana": { text: "Snores, and denies it" } } });
    await userEvent.click(sheet.getByRole("button", { name: "Try again" }));
    expect(notes()["m:me"]).toEqual({
      "p:dana": { text: "Snores, and denies it" },
      "p:kj": { text: "Cheats" },
    });
  });

  it("counts an emptied Showcase with a title as one of their own", async () => {
    put(
      {},
      {
        pins: { "g:1|event": ["p:dana"], "m:me|event": [] },
        lines: { "m:me|event": "Coming soon" },
      },
    );
    claimed();
    offer();
    const sheet = await open();
    const box = sheet.getByRole("checkbox", { name: "Your Showcase" });
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription(/one of your own, and it stays/);
    expect(sheet.getByText("Coming soon")).toBeInTheDocument();
    expect(sheet.getByText("No cards in it.")).toBeInTheDocument();
  });

  it("stays up, and says so, when the phone would not save that they leave it", async () => {
    put({ "g:1": { "p:dana": { text: "Snores" } } });
    claimed();
    const view = offer();
    const sheet = await open();
    const no = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("no room", "QuotaExceededError");
    });
    await userEvent.click(sheet.getByRole("button", { name: "Leave them with the guest" }));
    expect(sheet.getByRole("alert")).toHaveTextContent(/The offer stays for now/);
    no.mockRestore();
    await userEvent.click(sheet.getByRole("button", { name: "Leave them with the guest" }));
    expect(view.container).toBeEmptyDOMElement();
  });

  it("says when the phone would not save the copies, and that the guest still has them", async () => {
    put({ "g:1": { "p:dana": { text: "Snores" } } });
    claimed();
    offer();
    const sheet = await open();
    const no = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("no room", "QuotaExceededError");
    });
    await userEvent.click(sheet.getByRole("button", { name: "Copy 1 of 1" }));
    expect(sheet.getByRole("alert")).toHaveTextContent(/didn't save them.*still has the first/);
    no.mockRestore();
    await userEvent.click(sheet.getByRole("button", { name: "Try again" }));
    expect(notes()["m:me"]).toEqual({ "p:dana": { text: "Snores" } });
  });
});
