// The reveal stand's contract. Motion does not tick in jsdom, so this pins what the flight must
// never do (offer a card early, strand the route) and that a secret is a step like any other.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PackStand } from "./pack-stand";
import type { StandSlot } from "@/lib/stand-view";
import { rarityStyle } from "@/lib/card-rarity";
import type { PackHandoff } from "@/lib/pack-handoff";
import type { PackRosterSlot, PackSecretSlot } from "@/lib/pack";
import { playEditionShine } from "@/lib/card-sfx";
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

describe("mounting without a ceremony behind it", () => {
  it("shows the card straight away and reports nothing to land", () => {
    // A resumed pack, a skipped ceremony, or reduced motion. All of them mount
    // the stand with no geometry, and all of them must simply be a card.
    const { onEntered } = renderStand();
    expect(screen.getByRole("button", { name: /alice ace/i })).toBeInTheDocument();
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

  it("wears the breathing ring while face-down, and drops it once turned", () => {
    const { container, rerender } = withSecretSecond();
    expect(container.querySelector(".secret-seal")).not.toBeNull();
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

  it("says what a secret is, before it is turned", () => {
    withSecretSecond();
    expect(screen.getByText(/not on the roster/i)).toBeInTheDocument();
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

  it("holds on 'Something else…' while it peeks", () => {
    withSecretSecond({ peeking: true });
    expect(screen.getByText("Something else…")).toBeInTheDocument();
  });
});

describe("the peek line", () => {
  it("promises a new card, or a better one", () => {
    renderStand({ slots: [roster(0, { outcome: "new" })], peeking: true });
    expect(screen.getByText("New card…")).toBeInTheDocument();
  });

  it("says a better copy is coming", () => {
    renderStand({ slots: [roster(0, { outcome: "upgrade" })], peeking: true });
    expect(screen.getByText("Better than yours…")).toBeInTheDocument();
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
    expect(screen.getByText(/tap the card to turn it/i)).toBeInTheDocument();
    await userEvent.click(card);
    expect(onReveal).toHaveBeenCalledWith(0);
  });

  it("refuses it, and stops advertising it, while the card before is still revealing", async () => {
    // revealAt clears `peeking` before its celebration, so this card used to take, and drop, a tap
    // while the latch was still held.
    const onReveal = vi.fn();
    const { container } = renderStand({ onReveal, revealing: true });
    const card = faceDown(container);

    expect(card).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByText(/tap the card to turn it/i)).toBeNull();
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

  it("announces the level beside the pips on a fresh pull", () => {
    // The caption already says the tier, so the pips add only the rank, or a screen reader hears it
    // twice.
    renderStand(onSecret);
    expect(screen.getByRole("img", { name: /^Level \d of \d$/ })).toBeInTheDocument();
  });

  it("still names the level when a duplicate replaces the caption", () => {
    // The regression: a duplicate's caption never says the level, so the pips must, or it goes
    // unheard.
    renderStand({
      slots: [secret({ outcome: "duplicate", copies: 2, slot: { duplicate: true } })],
      cursor: 0,
      revealed: [0],
    });
    expect(screen.getByText(/already yours/i)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /^Common, \d of \d$/ })).toBeInTheDocument();
  });

  it("keeps the level line on an upgrade", () => {
    renderStand({
      slots: [secret({ outcome: "upgrade", copies: 2, slot: { duplicate: true, tierBefore: "common" } })], // prettier-ignore
      cursor: 0,
      revealed: [0],
    });
    expect(screen.queryByText(/already yours/i)).toBeNull();
    expect(screen.getByText(/0\.5%|common ·/i)).toBeInTheDocument();
  });
});

describe("the finish on the stand", () => {
  /** The printed chip only. HoloCard's sr-only title names tier and finish before the turn too, so
   * the art decodes in time; the visible badge is what the ceremony withholds. */
  const chips = (pattern: RegExp) =>
    screen.queryAllByText(pattern).filter((el) => !el.closest(".sr-only"));

  it.each([
    // The whole reason a pack is worth opening. A badge on a face-down card
    // spends the reveal before it happens.
    ["prints no badge before the card is turned over", "platinum", [], 0],
    ["names the finish once the card is revealed", "platinum", [0], 1],
  ] as const)("%s", (_, edition, revealed, badges) => {
    renderStand({ slots: [roster(0, { slot: { edition } })], revealed: [...revealed] });
    expect(chips(/^Platinum$/i)).toHaveLength(badges);
  });

  it.each([
    ["says nothing at all for a standard finish", [roster(0, { slot: { edition: "standard" } })]],
    ["renders a standard card for a finish the server has not decided", THREE],
  ])("%s", (_, slots) => {
    renderStand({ slots, revealed: [0] });
    expect(chips(/^(Platinum|Gold|Silver|Bronze)$/i)).toHaveLength(0);
    expect(screen.getByRole("button", { name: /alice ace/i })).toBeInTheDocument();
  });

  it("reads the finish for the card actually on the stand", () => {
    renderStand({
      slots: [roster(0, { slot: { edition: "platinum" } }), roster(1, { slot: { edition: "bronze" } })], // prettier-ignore
      cursor: 1,
      revealed: [1],
    });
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

/** New, better or another one. By role, since the glyph is aria-hidden and the label is what
 * VoiceOver says. */
describe("the NEW / ×N / ↑ ribbon", () => {
  /** The stamp waits for `settled`, a flip after the tap (540ms roster, 1140ms secret); 3s clears
   * both. */
  const ribbon = (name: string | RegExp) => screen.findByRole("img", { name }, { timeout: 3000 });

  /** Real timers, for the same reason the beat above uses them. */
  const waitOutTheFlip = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 700));
    });

  it("says nothing at all before the card is turned", () => {
    // Same rule the badge follows. A ribbon on a face-down card answers the
    // question the flip exists to ask.
    renderStand({ slots: [roster(0, { outcome: "new", copies: 1 })] });
    expect(screen.queryByRole("img", { name: /new card|you now hold/i })).toBeNull();
  });

  it("waits for the turn to finish rather than stamping a card edge-on", async () => {
    // `isRevealed` flips on the tap, half a second before there is a face to read, so the ribbon
    // waits like the badge.
    renderStand({ slots: [roster(0, { copies: 3 })], revealed: [0] });
    expect(screen.queryByRole("img", { name: /you now hold/i })).toBeNull();
    expect(await ribbon("You now hold 3 of this card")).toBeInTheDocument();
  });

  it("shows nothing for a card the route could not count", async () => {
    // Silence beats a guess: assuming 1 here would stamp NEW on a card this
    // component knows nothing about.
    renderStand({ revealed: [0] });
    await waitOutTheFlip();
    expect(screen.queryByRole("img", { name: /new card|you now hold/i })).toBeNull();
  });

  it.each([
    ["calls a roster card held zero times NEW", [roster(0, { outcome: "new", copies: 1 })], 0, "New card", null], // prettier-ignore
    ["counts a roster card already held twice as the third copy", [roster(0, { copies: 3 })], 0, "You now hold 3 of this card", "New card"], // prettier-ignore
    ["reads the count for the card actually on the stand", [roster(0, { copies: 4 }), roster(1, { outcome: "new", copies: 1 })], 1, "New card", null], // prettier-ignore
    ["calls a secret that is not a duplicate NEW", [secret()], 0, "New card", null],
    ["counts a duplicate secret", [secret({ outcome: "duplicate", copies: 2, slot: { duplicate: true } })], 0, "You now hold 2 of this card", "New card"], // prettier-ignore
    ["names the level an upgraded secret climbed to", [secret({ outcome: "upgrade", copies: 2, slot: { duplicate: true, tierBefore: "common" } })], 0, /^Upgraded to Common/, null], // prettier-ignore
  ])("%s", async (_, slots, cursor, name, absent) => {
    renderStand({ slots, cursor, revealed: [cursor] });
    expect(await ribbon(name)).toBeInTheDocument();
    if (absent) expect(screen.queryByRole("img", { name: absent })).toBeNull();
  });

  it("names the rung a better copy climbed to", async () => {
    renderStand({
      slots: [roster(0, { outcome: "upgrade", copies: 2, slot: { edition: "gold" } })],
      revealed: [0],
    });
    expect(await ribbon(/^Upgraded to Gold/)).toHaveTextContent("↑ Gold");
  });
});

/** The spare copy is worth something, and this is where that is said. */
describe("the sell hint", () => {
  const worth = () =>
    screen.queryAllByText(/^Sell for \d+$/).filter((el) => !el.closest(".sr-only"));

  it("offers a price for a spare when dust is on", () => {
    renderStand({ slots: [roster(0, { copies: 2, sellValue: 40 })], revealed: [0] });
    expect(worth()).toHaveLength(1);
    expect(worth()[0]).toHaveTextContent("Sell for 40");
  });

  it("prices a duplicate secret beside the wink", () => {
    renderStand({
      slots: [secret({ outcome: "duplicate", copies: 2, sellValue: 30, slot: { duplicate: true } })], // prettier-ignore
      cursor: 0,
      revealed: [0],
    });
    expect(worth()[0]).toHaveTextContent("Sell for 30");
  });

  it("stays quiet when the route offers no price", () => {
    // Which covers all three of the route's gates at once — a first copy, a
    // guest, and dust switched off all arrive here as null.
    renderStand({ slots: [roster(0, { outcome: "new", copies: 1 })], revealed: [0] });
    expect(worth()).toHaveLength(0);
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
