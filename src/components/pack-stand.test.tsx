// The reveal stand's contract. Motion does not tick in jsdom, so this pins what the flight must
// never do (offer a card early, strand the route) and that a secret is a step like any other.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PackStand } from "./pack-stand";
import { SECRET_FLIP_MS, type StandSlot } from "@/lib/stand-view";
import { burst } from "@/lib/card-confetti";
import { FILM_SITS_MS } from "@/lib/film-landing";
import { rarityStyle } from "@/lib/card-rarity";
import type { PackHandoff } from "@/lib/pack-handoff";
import type { PackRosterSlot, PackSecretSlot } from "@/lib/pack";
import { cue, playEditionShine, playLadderStep } from "@/lib/card-sfx";
import { secretFoil } from "@/lib/secret-cards";
import { NEUTRAL_LIGHT, secretLadder, stepAt } from "@/lib/reveal-ladder";
import { find } from "@/test/dom";
import { setMatchMedia } from "@/test/setup";
import { hasLiveGyro, requestGyroAccess, setTiltWanted } from "@/lib/gyro";

// The sensor's two answers. The stored preference stays real.
vi.mock("@/lib/gyro", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gyro")>()),
  hasLiveGyro: vi.fn(() => Promise.resolve(true)),
  requestGyroAccess: vi.fn(() => Promise.resolve("granted")),
}));

// jsdom has no canvas, so the lazily imported canvas-confetti throws once a test yields. Not under
// test.
vi.mock("@/lib/card-confetti", () => ({
  burst: vi.fn(async () => {}),
  celebrate: vi.fn(async () => {}),
  celebrateSecret: vi.fn(async () => {}),
  celebrateUpgrade: vi.fn(async () => {}),
}));

// The stand owns the finish's second cue, so what plays and when is contract. `playFlip` is here
// because HoloCard calls it on every turn.
vi.mock("@/lib/card-sfx", () => ({
  cue: vi.fn(),
  playEditionShine: vi.fn(),
  playFlip: vi.fn(),
  playLadderStep: vi.fn(),
}));

const PACK = [
  { id: "ep-1", participant_id: "p-1", running_order: 1, bib_number: 1, selected_draft_position: null, participant: { name: "Alice Ace" } }, // prettier-ignore
  { id: "ep-2", participant_id: "p-2", running_order: 2, bib_number: 2, selected_draft_position: null, participant: { name: "Bob Blitz" } }, // prettier-ignore
  { id: "ep-3", participant_id: "p-3", running_order: 3, bib_number: 3, selected_draft_position: null, participant: { name: "Carol Crush" } }, // prettier-ignore
];

/** A roster slot, resolved the way the route resolves one. */
function roster(
  i: number,
  over: Omit<Partial<StandSlot>, "slot"> & { slot?: Partial<PackRosterSlot> } = {},
): StandSlot {
  const ep = PACK[i];
  const { slot, ...rest } = over;
  return {
    place: ep.id,
    slot: {
      kind: "roster",
      id: ep.id,
      edition: "standard",
      heldBefore: 0,
      editionBefore: null,
      ...slot,
    },
    rarity: rarityStyle("base"),
    // Null is "not decided", which is what a route with no answer yet passes.
    edition: slot?.edition === undefined ? null : slot.edition,
    outcome: "duplicate",
    copies: null,
    now: null,
    sellValue: null,
    ep,
    ...rest,
  };
}

/** A secret slot, dealt into the pack. */
function secret(
  over: Omit<Partial<StandSlot>, "slot"> & { slot?: Partial<PackSecretSlot> } = {},
): StandSlot {
  const { slot, ...rest } = over;
  return {
    place: "sec-1",
    slot: {
      kind: "secret",
      id: "sec-1",
      // Spelled out, not left to `toSecretTier`'s fallback: the level decides the second beat.
      card: { id: "sec-1", name: "Pickles", flavour: null, foil: "rosette", borderFx: "spin", collection: null, artUrl: null, backUrl: null, tier: "common" }, // prettier-ignore
      duplicate: false,
      tierBefore: null,
      completedCollection: null,
      ...slot,
    },
    rarity: rarityStyle("base"),
    edition: null,
    outcome: "new",
    copies: 1,
    now: null,
    sellValue: null,
    ep: null,
    ...rest,
  };
}

const THREE = [roster(0), roster(1), roster(2)];

/** A deck that was genuinely measured — what a real browser would hand over. */
const MEASURED: PackHandoff = {
  w: 187,
  cards: [
    { cx: 160, cy: 420, w: 187, rotate: 0 },
    { cx: 164, cy: 426, w: 184, rotate: 1.1 },
    { cx: 168, cy: 432, w: 181, rotate: 2.2 },
  ],
};

function renderStand(over: Partial<React.ComponentProps<typeof PackStand>> = {}) {
  const onEntered = vi.fn();
  const view = render(
    <PackStand
      slots={THREE}
      bundle={null}
      cursor={0}
      cards={undefined}
      revealed={[]}
      universalBack={null}
      pullCounts={undefined}
      peeking={false}
      busy={false}
      revealing={false}
      onEntered={onEntered}
      onReveal={() => {}}
      onAdvance={() => {}}
      {...over}
    />,
  );
  return { ...view, onEntered };
}

/** Wait for the face: what the stand prints under a card waits for it, by 540ms for a roster card
 * and 1140ms for a secret. */
const faceUp = () => screen.findByTestId("stand-news", {}, { timeout: 4000 });
/** The words over the card, apart from the same words printed on the card itself. */
const caption = () => find(document.body, '.nf-pack-head [role="status"]');
/** The one button under the card. */
const go = (name: "Reveal card" | "Next card" | "Finish pack") =>
  screen.getByRole("button", { name });

describe("mounting without a ceremony behind it", () => {
  it("shows the card straight away and reports nothing to land", () => {
    // A resumed pack, a skipped ceremony, or reduced motion. All of them mount
    // the stand with no geometry, and all of them must simply be a card.
    const { onEntered } = renderStand();
    // Which card it is waits for the turn, for a screen reader as much as for an eye.
    expect(screen.getByRole("button", { name: /your next card/i })).toBeInTheDocument();
    expect(screen.queryByText(/alice ace/i)).toBeNull();
    expect(onEntered).toHaveBeenCalledTimes(1);
  });

  it("says which card of how many, for the suite that drives the sequence", () => {
    renderStand();
    expect(screen.getByTestId("stand-step")).toHaveTextContent("1 / 3");
  });
});

/** The most valuable assertion here: e2e finds the stand's card by `[role="button"][aria-pressed]`,
 * so if the landing stopped hiding it, the suite would click a card still in flight. */
describe("while the deck is still landing", () => {
  /** jsdom measures everything as zero, so `canFly` refuses and the landing never runs. A real box
   * is the only way to reach the branch under test. */
  function withLayout<T>(run: () => T): T {
    const real = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      return { left: 40, top: 200, width: 280, height: 392, right: 320, bottom: 592, x: 40, y: 200, toJSON: () => ({}) } as DOMRect; // prettier-ignore
    };
    try {
      return run();
    } finally {
      Element.prototype.getBoundingClientRect = real;
    }
  }

  it("holds the real card out of reach until the flight has landed", () => {
    const { container } = withLayout(() => renderStand({ enteringFrom: MEASURED }));

    // Mounted so its art decodes in flight, but hidden from a thumb and from Playwright's
    // actionability check.
    const tappable = container.querySelectorAll('[role="button"][aria-pressed]');
    expect(tappable.length).toBeGreaterThan(0);
    for (const el of tappable) {
      expect(el.closest(".invisible")).not.toBeNull();
    }
  });

  it("hides the card at once, and draws no second deck under the one flying in", () => {
    const { container } = withLayout(() => renderStand({ enteringFrom: MEASURED }));
    const held = container.querySelector(".invisible")!;
    // Without this the faces keep their half-a-turn delay and the card shows through the flight.
    expect(held.className).toContain("[&_.holo-face]:transition-none");
    // The three cards in the air and the one on the stand: no resting deck until they are down.
    const deck = container.querySelectorAll(".nf-pack-here > [aria-hidden]:not([data-testid])");
    expect([...deck].filter((el) => el.tagName !== "CANVAS")).toHaveLength(0);
  });

  it("has not told the route it has landed yet", () => {
    const { onEntered } = withLayout(() => renderStand({ enteringFrom: MEASURED }));
    // Motion never ticks here, which is the point: `onEntered` waits for the flight, not the mount.
    expect(onEntered).not.toHaveBeenCalled();
  });

  it("puts the flying deck on screen, and hides it from the reader", () => {
    const { container } = withLayout(() => renderStand({ enteringFrom: MEASURED }));
    // Three cards fly, hidden from screen readers as a camera move. Scoped to the entrance: the
    // resting deck is also aria-hidden and made this pass with nothing flying.
    const flight = container.querySelector('[data-testid="stand-entrance"]')!;
    expect(flight).not.toBeNull();
    expect(flight.children.length).toBe(MEASURED.cards.length);
  });
});

describe("landing with nothing to catch", () => {
  it("never leaves the route waiting for a landing that cannot happen", () => {
    // A slot with no layout (jsdom, skip, reduced motion) must still report in, or the route sticks
    // in `entering`.
    const { onEntered } = renderStand({ enteringFrom: MEASURED });
    expect(onEntered).toHaveBeenCalledTimes(1);
  });
});

/** A secret can sit in any slot now, so the stand steps onto it like any card, same heading and
 * dots, and it still gets everything it is owed. */
describe("a secret in its slot", () => {
  const withSecretSecond = (over: Partial<React.ComponentProps<typeof PackStand>> = {}) =>
    renderStand({ slots: [roster(0), secret(), roster(2)], cursor: 1, ...over });

  it("counts as an ordinary step in the heading and the dots", () => {
    withSecretSecond();
    expect(screen.getByTestId("stand-step")).toHaveTextContent("2 / 3");
    expect(screen.queryByText(/one more card|pack complete/i)).toBeNull();
  });

  it("wears the breathing ring only while its light climbs, and drops it once turned", async () => {
    // At rest every back on the stand is the same back. A ring on a card nobody has touched
    // used to say which of the three was the secret.
    const resting = withSecretSecond();
    expect(resting.container.querySelector(".secret-seal")).toBeNull();
    resting.unmount();
    const { container, rerender } = withSecretSecond({ peeking: true });
    await waitFor(() => expect(container.querySelector(".secret-seal")).not.toBeNull());
    rerender(
      <PackStand
        slots={[roster(0), secret(), roster(2)]}
        bundle={null}
        cursor={1}
        cards={undefined}
        revealed={[1]}
        universalBack={null}
        pullCounts={undefined}
        peeking={false}
        busy={false}
        revealing={false}
        onReveal={() => {}}
        onAdvance={() => {}}
      />,
    );
    expect(container.querySelector(".secret-seal")).toBeNull();
  });

  it("asks the same question over it as over any card", () => {
    withSecretSecond();
    expect(screen.getByRole("heading", { name: "Who's inside?" })).toBeInTheDocument();
    expect(screen.getByText("Card 2 of 3")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/secret|roster/i);
  });

  it("never puts a finish on a secret", () => {
    // The reciprocal of the rule that no earned tier wears the prism ring: a
    // secret carries the ring and never an edition frame.
    const { container } = withSecretSecond({
      slots: [roster(0), secret({ edition: "platinum" }), roster(2)],
      revealed: [1],
    });
    expect(container.querySelector(".card-edition")).toBeNull();
  });

  it("shimmers a plain duplicate and not an upgrade", () => {
    const { container, rerender } = withSecretSecond({
      slots: [roster(0), secret({ outcome: "duplicate", copies: 2, slot: { duplicate: true } }), roster(2)], // prettier-ignore
      revealed: [1],
    });
    expect(container.querySelector(".secret-dupe-shimmer")).not.toBeNull();
    rerender(
      <PackStand
        slots={[roster(0), secret({ outcome: "upgrade", copies: 2, slot: { duplicate: true, tierBefore: "common" } }), roster(2)]} // prettier-ignore
        bundle={null}
        cursor={1}
        cards={undefined}
        revealed={[1]}
        universalBack={null}
        pullCounts={undefined}
        peeking={false}
        busy={false}
        revealing={false}
        onReveal={() => {}}
        onAdvance={() => {}}
      />,
    );
    expect(container.querySelector(".secret-dupe-shimmer")).toBeNull();
  });
});

/** The climb is the only thing that may tell, one step at a time. The stand used to say how good
 * the card was in words, in its ring and in its frame, all before the tap. */
describe("face down, whatever the card is", () => {
  const level = (tier: string) =>
    secret({
      slot: { id: `id-${tier}`, card: { ...(secret().slot as PackSecretSlot).card, id: `id-${tier}`, name: `The ${tier}`, foil: tier === "mythic" ? "ember" : "rosette", artUrl: `/${tier}.webp`, tier } }, // prettier-ignore
      rarity: secretFoil(tier === "mythic" ? "ember" : "rosette", "spin", tier),
    });
  const finish = (edition: "platinum" | "standard") =>
    roster(edition === "platinum" ? 0 : 1, {
      outcome: "new",
      copies: 1,
      slot: { edition },
      rarity: rarityStyle(edition === "platinum" ? "champion" : "base"),
    });

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(async () => {
    // Motion's last frame, before the clock that owes it goes away.
    cleanup();
    await vi.advanceTimersByTimeAsync(100);
    vi.useRealTimers();
  });

  /** What is on the page, without what is allowed to differ: which card it is, its files, and how
   * far its entrance has slid. */
  async function markup(slot: StandSlot, peeking: boolean) {
    vi.mocked(playLadderStep).mockClear();
    const front = `/${slot.slot.id}.webp`;
    const { container, unmount } = renderStand({
      slots: [slot],
      cards: { [slot.slot.id]: { front: { thumb: front, medium: front, large: front }, back: null } }, // prettier-ignore
      peeking,
    });
    // The light's code is fetched once, by whichever card is first, and the glow that stands in
    // for it here only comes after. A card read before that is not the page anybody compares.
    await act(async () => {
      await vi.dynamicImportSettled();
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(vi.mocked(playLadderStep).mock.calls).toEqual(peeking ? [[1]] : []);
    expect(container.querySelectorAll("canvas + .transition-shadow")).toHaveLength(peeking ? 1 : 0);
    expect(screen.queryAllByRole("button", { name: /your next card/i })).toHaveLength(1);
    const page = container.cloneNode(true) as HTMLElement;
    for (const el of page.querySelectorAll<HTMLElement>("*")) {
      for (const name of ["src", "srcset", "id", "aria-labelledby"]) el.removeAttribute(name);
      // How long the turn will take goes with them: it says something only once it runs.
      for (const name of ["opacity", "transform", "transition-duration", "--holo-flip-ms", "--holo-flip-half", "--holo-shine-delay"]) el.style.removeProperty(name); // prettier-ignore
      if (!el.style.length) el.removeAttribute("style");
    }
    expect(container.querySelector('[data-face-down="true"]')).not.toBeNull();
    unmount();
    return page.innerHTML;
  }

  it.each([
    ["a mythic secret like a common one", level("mythic"), level("common")],
    ["a platinum champion like a standard base card", finish("platinum"), finish("standard")],
    ["a secret like a player's card", level("mythic"), finish("standard")],
  ])("looks and reads the same: %s", async (_, best, plain) => {
    const sealed = await markup(best, false);
    expect(sealed).toBe(await markup(plain, false));
    expect(sealed).not.toMatch(/mythic|platinum|champion/i);
    // And still does while the first step is lit, which every card has.
    expect(await markup(best, true)).toBe(await markup(plain, true));
  });

  it("says nothing while it holds: no word for what is coming, and no offer of a tap", () => {
    for (const slots of [
      [secret()],
      [roster(0, { outcome: "new" })],
      [roster(0, { outcome: "upgrade" })],
    ]) {
      const { container, unmount } = renderStand({ slots, peeking: true });
      expect(find(container, '.nf-pack-head [role="status"]')).toBeEmptyDOMElement();
      expect(screen.queryByRole("heading")).toBeNull();
      expect(go("Reveal card")).toBeDisabled();
      unmount();
    }
  });

  it("marks the card that is holding, for the suite that has to catch it", () => {
    const { container, unmount } = renderStand({ peeking: true });
    expect(container.querySelector('[data-face-down="true"][data-holding="true"]')).not.toBeNull();
    unmount();
    renderStand();
    expect(document.querySelector("[data-holding]")).toBeNull();
  });
});

describe("the climb", () => {
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const rare = () =>
    secret({ slot: { card: { ...(secret().slot as PackSecretSlot).card, tier: "rare" } } });
  const edge = (container: HTMLElement) =>
    find(container, '[data-holding="true"] > *').style.getPropertyValue("--seal-edge");

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(async () => {
    // Motion's last frame, before the clock that owes it goes away.
    cleanup();
    await vi.advanceTimersByTimeAsync(100);
    vi.useRealTimers();
  });

  it("starts in the light every card starts in, and arrives at the card's own", async () => {
    const { container } = renderStand({ slots: [rare()], peeking: true });
    expect(edge(container)).toBe(NEUTRAL_LIGHT);
    await pass(0);
    expect(edge(container)).toBe(NEUTRAL_LIGHT);
    await pass(stepAt(1));
    expect(edge(container)).toBe(secretLadder("rare").steps[1]);
    await pass(5000);
    expect(vi.mocked(playLadderStep).mock.calls).toEqual([[1], [2]]);
  });

  it("goes on through a refresh of the pack behind it", async () => {
    // The route builds the slots again whenever a query answers, which can be mid-climb.
    const props = { bundle: null, cursor: 0, cards: undefined, revealed: [], universalBack: null, pullCounts: undefined, peeking: true, busy: false, revealing: true, onReveal: () => {}, onAdvance: () => {} }; // prettier-ignore
    const { rerender } = render(<PackStand slots={[rare()]} {...props} />);
    await pass(300);
    rerender(<PackStand slots={[rare()]} {...props} />);
    await pass(300);
    expect(vi.mocked(playLadderStep).mock.calls).toEqual([[1], [2]]);
  });

  it("does not play for a card that turns straight over, or with reduced motion", async () => {
    renderStand({ slots: [roster(0, { outcome: "duplicate" })], peeking: true }).unmount();
    setMatchMedia((q) => q.includes("reduce"));
    const { container } = renderStand({ slots: [rare()], peeking: true });
    await pass(5000);
    expect(playLadderStep).not.toHaveBeenCalled();
    expect(edge(container)).toBe(NEUTRAL_LIGHT);
    expect(container.querySelector(".secret-seal")).toBeNull();
    expect(container.querySelector("canvas")).toBeNull();
  });

  it("stops shoving the card the moment somebody asks for less motion", async () => {
    const cancel = vi.fn();
    // On the div alone, which is what the shove moves. On Element, Motion would take it for a
    // browser that animates and build its own, which jsdom has no Animation for.
    HTMLDivElement.prototype.animate = vi.fn(() => ({ cancel }) as unknown as Animation);
    const props = { bundle: null, cursor: 0, cards: undefined, revealed: [], universalBack: null, pullCounts: undefined, peeking: true, busy: false, revealing: true, onReveal: () => {}, onAdvance: () => {} }; // prettier-ignore
    const { rerender } = render(<PackStand slots={[rare()]} {...props} />);
    await pass(100);
    expect(cancel).not.toHaveBeenCalled();
    setMatchMedia((q) => q.includes("reduce"));
    rerender(<PackStand slots={[rare()]} {...props} />);
    expect(cancel).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(HTMLDivElement.prototype, "animate");
  });
});

describe("a tap the stand will not take", () => {
  /** The face-down card, found as the landing test finds it. */
  const faceDown = (container: HTMLElement) =>
    container.querySelector('[role="button"][aria-pressed]') as HTMLElement;

  it("offers the tap when nothing is in the way", async () => {
    const onReveal = vi.fn();
    const { container } = renderStand({ onReveal });
    const card = faceDown(container);

    expect(card).not.toHaveAttribute("aria-disabled");
    await userEvent.click(card);
    expect(onReveal).toHaveBeenCalledWith(0);
  });

  it("does the same from the button under the card", async () => {
    // For a keyboard, a screen reader, and a thumb that never thought to touch the picture.
    const onReveal = vi.fn();
    renderStand({ onReveal, cursor: 1, revealed: [0] });
    await userEvent.click(go("Reveal card"));
    expect(onReveal).toHaveBeenCalledWith(1);
  });

  it("refuses it, and stops advertising it, while the card before is still revealing", async () => {
    // revealAt clears `peeking` before its celebration, so this card used to take, and drop, a tap
    // while the latch was still held.
    const onReveal = vi.fn();
    const { container } = renderStand({ onReveal, revealing: true });
    const card = faceDown(container);

    expect(card).toHaveAttribute("aria-disabled", "true");
    expect(go("Reveal card")).toBeDisabled();
    await userEvent.click(card);
    expect(onReveal).not.toHaveBeenCalled();
  });

  it("does not quietly flip the card instead", async () => {
    // Withholding onClick is not enough: HoloCard would fall through to its own flip.
    const { container } = renderStand({ revealing: true });
    const card = faceDown(container);

    expect(card).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(card);
    expect(card).toHaveAttribute("aria-pressed", "false");
  });

  it("refuses it while the automatic run owns the sequence", async () => {
    const onReveal = vi.fn();
    const { container } = renderStand({ onReveal, busy: true });

    await userEvent.click(faceDown(container));
    expect(onReveal).not.toHaveBeenCalled();
  });

  it("still takes the tap that turns a revealed card over", async () => {
    // Only unrevealed cards refuse: reading a revealed card's back stays live during its
    // celebration.
    const { container } = renderStand({ revealed: [0], revealing: true });
    const card = faceDown(container);

    expect(card).not.toHaveAttribute("aria-disabled");
    await userEvent.click(card);
    expect(card).toHaveAttribute("aria-pressed", "true");
  });
});

describe("the level on the stand", () => {
  const onSecret = { slots: [secret()], cursor: 0, revealed: [0] };

  it("says nothing under the card until its face is there", async () => {
    renderStand(onSecret);
    expect(caption()).toBeEmptyDOMElement();
    await faceUp();
    expect(caption()).toHaveTextContent("Pickles");
  });

  it("announces the level with the news on a fresh pull", async () => {
    renderStand(onSecret);
    expect(await faceUp()).toHaveTextContent("First pull/Common");
  });

  it("still names the level on a duplicate", async () => {
    // The regression: a duplicate's own line once pushed the level out, and it went unheard.
    renderStand({
      slots: [secret({ outcome: "duplicate", copies: 2, slot: { duplicate: true } })],
      cursor: 0,
      revealed: [0],
    });
    expect(await faceUp()).toHaveTextContent("Spare · 2 held/Common");
  });

  it("keeps the level line on an upgrade", async () => {
    renderStand({
      slots: [secret({ outcome: "upgrade", copies: 2, slot: { duplicate: true, tierBefore: "common" } })], // prettier-ignore
      cursor: 0,
      revealed: [0],
    });
    expect(await faceUp()).toHaveTextContent("Upgrade to Common/Common");
  });
});

describe("the finish on the stand", () => {
  /** The line over the card only: its own title and its back name the finish too, once turned. */
  const chips = (pattern: RegExp) => within(caption()).queryAllByText(pattern);

  it.each([
    // The whole reason a pack is worth opening. A badge on a face-down card
    // spends the reveal before it happens.
    ["prints no badge before the card is turned over", "platinum", [], 0],
    ["names the finish once the card is revealed", "platinum", [0], 1],
  ] as const)("%s", async (_, edition, revealed, badges) => {
    renderStand({ slots: [roster(0, { slot: { edition } })], revealed: [...revealed] });
    if (revealed.length > 0) await faceUp();
    expect(chips(/^Platinum$/i)).toHaveLength(badges);
  });

  it.each([
    ["says nothing at all for a standard finish", [roster(0, { slot: { edition: "standard" } })]],
    ["renders a standard card for a finish the server has not decided", THREE],
  ])("%s", async (_, slots) => {
    renderStand({ slots, revealed: [0] });
    await faceUp();
    expect(chips(/^(Platinum|Gold|Silver|Bronze)$/i)).toHaveLength(0);
    expect(screen.getByRole("button", { name: /alice ace/i })).toBeInTheDocument();
  });

  it("reads the finish for the card actually on the stand", async () => {
    renderStand({
      slots: [roster(0, { slot: { edition: "platinum" } }), roster(1, { slot: { edition: "bronze" } })], // prettier-ignore
      cursor: 1,
      revealed: [1],
    });
    await faceUp();
    expect(chips(/^Bronze$/i)).toHaveLength(1);
    expect(chips(/^Platinum$/i)).toHaveLength(0);
  });
});

/** Special pulls hold their face at 60% before the metal comes up; commons keep one beat. Pins
 * which earn it and when the cue lands, on real timers. */
describe("the second beat", () => {
  const tick = (ms: number) =>
    act(async () => {
      await new Promise((r) => setTimeout(r, ms));
    });

  /** The held light. aria-hidden, so a test id is the only honest handle on it. */
  const held = () => screen.queryByTestId("reveal-beat");

  /** Long enough for the hold, the release and the fade that follows it. */
  const gone = () => waitFor(() => expect(held()).toBeNull(), { timeout: 4000 });

  it("holds a gold pull dim, then blooms it with its own cue", async () => {
    renderStand({ slots: [roster(0, { slot: { edition: "gold" } })], revealed: [0] });

    // The card is on screen and the finish is not yet: that gap is the point.
    expect(held()).not.toBeNull();
    expect(playEditionShine).not.toHaveBeenCalled();

    await waitFor(() => expect(playEditionShine).toHaveBeenCalledWith("gold"), { timeout: 4000 });
    await gone();
  });

  it.each([
    [
      "a standard pull the single beat it always had",
      [roster(0, { slot: { edition: "standard" } })],
    ],
    // The `known` guard. An unanswered finish reads as standard, and a beat spent
    // on the fallback is a promise about a card nobody has decided yet.
    ["nothing held for a finish the server has not answered with", THREE],
    ["a Common secret the single beat", [secret()]],
  ])("gives %s", async (_, slots) => {
    renderStand({ slots, cursor: 0, revealed: [0] });
    expect(held()).toBeNull();
    await tick(900);
    expect(held()).toBeNull();
    expect(playEditionShine).not.toHaveBeenCalled();
  });

  it("still holds a champion the mint has not reached", () => {
    // Deliberately asymmetric: a champion is one the moment the pack is dealt, whatever the network
    // did.
    renderStand({ slots: [roster(0, { rarity: rarityStyle("champion") })], revealed: [0] });
    expect(held()).not.toBeNull();
  });

  it("has no dim and one beat when the device asks for less motion", async () => {
    setMatchMedia((q) => q.includes("prefers-reduced-motion"));
    renderStand({ slots: [roster(0, { slot: { edition: "gold" } })], revealed: [0] });

    // The cue is not a motion setting — see the note at the top of card-sfx.ts —
    // so it lands on the beat the card was turned rather than being dropped.
    expect(playEditionShine).toHaveBeenCalledWith("gold");
    await gone();
  });

  it("holds a Rare secret and leaves its bell where it was", async () => {
    // A secret's second beat is the ring alone: its chime and impact already sounded, so a fifth is
    // noise.
    renderStand({
      slots: [secret({ slot: { card: { ...(secret().slot as PackSecretSlot).card, tier: "rare" } } })], // prettier-ignore
      cursor: 0,
      revealed: [0],
    });
    expect(held()).not.toBeNull();
    await gone();
    expect(playEditionShine).not.toHaveBeenCalled();
  });
});

/** New, better or another one, said over the card once there is a face under it. */
describe("the news", () => {
  /** The news waits for `settled`, a flip after the tap (540ms roster, 1140ms secret). */
  const news = async () => (await faceUp()).querySelector("strong")?.textContent ?? null;

  it("says nothing at all before the card is turned", () => {
    // News over a face-down card answers the question the flip exists to ask.
    renderStand({ slots: [roster(0, { outcome: "new", copies: 1 })] });
    expect(screen.queryByTestId("stand-news")).toBeNull();
  });

  it("waits for the turn to finish rather than speaking over a card edge-on", async () => {
    // `isRevealed` flips on the tap, half a second before there is a face to read.
    renderStand({ slots: [roster(0, { copies: 3 })], revealed: [0] });
    expect(screen.queryByTestId("stand-news")).toBeNull();
    expect(await news()).toBe("Spare · 3 held");
  });

  it("claims nothing for a card the route could not count", async () => {
    // Silence beats a guess: assuming 1 here would call a card new that this component
    // knows nothing about.
    renderStand({ revealed: [0] });
    expect(await news()).toBeNull();
  });

  it.each<[string, StandSlot[], number, string]>([
    ["calls a roster card held zero times a first pull", [roster(0, { outcome: "new", copies: 1 })], 0, "First pull"], // prettier-ignore
    ["reads the count for the card actually on the stand", [roster(0, { copies: 4 }), roster(1, { outcome: "new", copies: 1 })], 1, "First pull"], // prettier-ignore
    ["calls a secret that is not a duplicate a first pull", [secret()], 0, "First pull"],
    ["counts a duplicate secret", [secret({ outcome: "duplicate", copies: 2, slot: { duplicate: true } })], 0, "Spare · 2 held"], // prettier-ignore
    ["names the level an upgraded secret climbed to", [secret({ outcome: "upgrade", copies: 2, slot: { duplicate: true, tierBefore: "common" } })], 0, "Upgrade to Common"], // prettier-ignore
    ["names the rung a better copy climbed to", [roster(0, { outcome: "upgrade", copies: 2, slot: { edition: "gold" } })], 0, "Upgrade to Gold"], // prettier-ignore
  ])("%s", async (_, slots, cursor, text) => {
    renderStand({ slots, cursor, revealed: [cursor] });
    expect(await news()).toBe(text);
  });

  it("puts no price on a card that has only just been turned", async () => {
    // What a spare is worth is the recap's to say, once the pack is over.
    renderStand({ slots: [roster(0, { copies: 2, sellValue: 40 })], revealed: [0] });
    await faceUp();
    expect(document.body.textContent).not.toMatch(/sell|dust/i);
  });
});

describe("the button under the card", () => {
  it("steps on once the face has landed, and not while it is still turning", async () => {
    const onAdvance = vi.fn();
    renderStand({ revealed: [0], onAdvance });
    expect(go("Next card")).toBeDisabled();
    await faceUp();
    await userEvent.click(go("Next card"));
    expect(onAdvance).toHaveBeenCalledOnce();
  });

  it("says when the next step is the end of the pack", () => {
    renderStand({ revealed: [2], cursor: 2 });
    expect(go("Finish pack")).toBeInTheDocument();
  });

  it("carries whatever the route puts under it", () => {
    renderStand({ footer: <button>Reveal all</button> });
    expect(screen.getByRole("button", { name: "Reveal all" })).toBeInTheDocument();
  });
});

describe("swiping the card away", () => {
  afterEach(() => vi.restoreAllMocks());

  /** The column that reads the throw — the card's pointer events bubble to it. */
  const column = () => screen.getByTestId("stand-step").closest("div.touch-pan-y") as HTMLElement;

  /** One drag from (100, 100). jsdom lays nothing out, and the clock is faked because the stand
   * reads the throw off `Date.now()`. */
  function drag(to: { dx: number; dy?: number }, ms: number) {
    let now = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const at = (dx: number, dy: number) => ({
      pointerId: 1,
      clientX: 100 + dx,
      clientY: 100 + dy,
    });
    fireEvent.pointerDown(column(), at(0, 0));
    now += ms / 2;
    fireEvent.pointerMove(column(), at(to.dx / 2, (to.dy ?? 0) / 2));
    now += ms / 2;
    fireEvent.pointerMove(column(), at(to.dx, to.dy ?? 0));
    fireEvent.pointerUp(column(), at(to.dx, to.dy ?? 0));
  }

  it.each([
    ["steps on once for a committed throw to the left", {}, { dx: -120 }, 150, 1],
    ["steps on for a short flick that is fast enough", {}, { dx: -30 }, 100, 1],
    ["does not step on for a short, slow drag", {}, { dx: -30 }, 600, 0],
    ["does not step on for a drag that is mostly vertical", {}, { dx: -80, dy: 120 }, 150, 0],
    ["does not step on for a drag to the right", {}, { dx: 120 }, 150, 0],
    ["does not step on while the card cannot step", { busy: true }, { dx: -120 }, 150, 0],
  ])("%s", (_, props, to, ms, steps) => {
    const onAdvance = vi.fn();
    renderStand({ revealed: [0], onAdvance, ...props });
    drag(to, ms);
    expect(onAdvance).toHaveBeenCalledTimes(steps);
  });
});

describe("leaning with the phone", () => {
  /** Whether the card on the stand answers to the sensor: a baseline, then a roll. */
  async function leans(container: HTMLElement) {
    for (const gamma of [0, 15]) {
      window.dispatchEvent(Object.assign(new Event("deviceorientation"), { beta: 0, gamma }));
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    const layer = find(container, ".holo-scene > div");
    return layer.style.transform.includes("rotateY(22deg)");
  }
  const pass = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

  beforeEach(() => vi.mocked(hasLiveGyro).mockResolvedValue(true));
  afterEach(() => act(() => setTiltWanted(false)));

  it("waits for the card to be turned, then follows a live grant without asking for one", async () => {
    setTiltWanted(true);
    const sealed = renderStand();
    await pass(0);
    expect(hasLiveGyro).not.toHaveBeenCalled();
    expect(await leans(sealed.container)).toBe(false);
    sealed.unmount();

    const { container } = renderStand({ revealed: [0] });
    // Longer than the turn, which is what puts the stats up.
    await pass(700);
    expect(hasLiveGyro).toHaveBeenCalledTimes(1);
    expect(await leans(container)).toBe(true);
    expect(requestGyroAccess).not.toHaveBeenCalled();
  });

  it.each([
    ["nobody turned Tilt on", false, true],
    ["the grant has lapsed", true, false],
  ])("stays still when %s", async (_, wanted, live) => {
    setTiltWanted(wanted);
    vi.mocked(hasLiveGyro).mockResolvedValue(live);
    const { container } = renderStand({ revealed: [0] });
    await pass(700);
    expect(await leans(container)).toBe(false);
    expect(requestGyroAccess).not.toHaveBeenCalled();
  });
});

describe("a secret with an introduction", () => {
  const filmed = (over: Partial<React.ComponentProps<typeof PackStand>> = {}) => (
    <PackStand
      slots={[secret()]}
      bundle={null}
      cursor={0}
      cards={undefined}
      revealed={[]}
      universalBack={null}
      pullCounts={undefined}
      peeking={false}
      busy={false}
      revealing
      onEntered={() => {}}
      onReveal={() => {}}
      onAdvance={() => {}}
      {...over}
    />
  );
  const flip = () => find(document.body, ".holo-scene").style.getPropertyValue("--holo-flip-ms");
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(cue).mockClear();
    vi.mocked(burst).mockClear();
  });
  afterEach(async () => {
    cleanup();
    await vi.advanceTimersByTimeAsync(100);
    vi.useRealTimers();
  });

  it("goes dark while the film is up, whatever the ladder still says", async () => {
    const { rerender, container } = render(filmed({ peeking: true }));
    // Or the glow of a browser without WebGL2 is not in yet.
    await act(() => vi.dynamicImportSettled());
    await pass(secretLadder("common").ms);
    const lights = () => container.querySelectorAll(".secret-seal, .transition-shadow.z-0");
    expect(lights()).toHaveLength(2);
    rerender(filmed({ film: "up" }));
    expect(lights()).toHaveLength(0);
    expect(screen.getByRole("button", { name: /your next card/i })).toBeInTheDocument();
  });

  it("is face up at once, with no second beat and no impact, and turns as usual by hand", async () => {
    const { rerender } = render(filmed({ film: "up" }));
    rerender(filmed({ film: "landed", revealed: [0] }));
    expect(flip()).toBe("0ms");
    expect(screen.queryByTestId("reveal-beat")).toBeNull();
    await pass(FILM_SITS_MS - 1);
    expect(burst).not.toHaveBeenCalled();
    await pass(1);
    expect(burst).toHaveBeenCalledTimes(1);
    expect(caption()).toHaveTextContent("Pickles");
    await pass(3_000);
    expect(burst).toHaveBeenCalledTimes(1);
    expect(cue).not.toHaveBeenCalledWith("secretImpact");

    // Changing the speed while it lies there would make the browser run the turn again.
    expect(flip()).toBe("0ms");
    fireEvent.click(screen.getByRole("button", { name: /^pickles/i }));
    expect(flip()).toBe(`${SECRET_FLIP_MS}ms`);
  });

  it("sets a long name smaller, and only the name: the words it takes over from keep their size", () => {
    const card = { ...(secret().slot as PackSecretSlot).card, name: "Brandon (Smooth Sliders)" };
    const long = secret({ slot: { card } });
    const { rerender } = render(filmed({ slots: [long] }));
    const block = (name: string) => screen.getByRole("heading", { name }).closest("[data-long]");
    expect(block("Who's inside?")).toBeNull();
    rerender(filmed({ slots: [long], film: "feted", revealed: [0] }));
    act(() => vi.advanceTimersByTime(3_000));
    expect(block("Brandon (Smooth Sliders)")).not.toBeNull();
  });

  it("throws nothing on top of a film that ended in a shower of its own", async () => {
    const { rerender } = render(filmed({ film: "up" }));
    rerender(filmed({ film: "feted", revealed: [0] }));
    await pass(3_000);
    expect(caption()).toHaveTextContent("Pickles");
    expect(burst).not.toHaveBeenCalled();
  });

  it("takes the button away under the film, whose ends would stick out as it comes down", () => {
    const { rerender, container } = render(filmed({ film: "up" }));
    const foot = () => find(container, ".nf-pack-foot");
    expect(foot()).toHaveAttribute("data-away");
    rerender(filmed({ film: "landed", revealed: [0] }));
    expect(foot()).not.toHaveAttribute("data-away");
  });
});
