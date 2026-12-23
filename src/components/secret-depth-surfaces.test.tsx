// The places a secret is shown full size, and what each hands HoloCard as its front. The vault's
// viewer is the fourth, in players.index.test.tsx.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { setMatchMedia } from "@/test/setup";
import { SECRET_RARITY, type SecretCardView } from "@/lib/secret-cards";
import { BoughtPullReveal } from "./bought-pull-reveal";
import { MilestoneReveal } from "./milestone-reveal";
import { StandCardFace } from "./stand-card-face";

const fronts = vi.hoisted(() => [] as unknown[]);
vi.mock("@/components/holo-card", () => ({
  NO_FLICK: {},
  NO_FLICK_GYRO: {},
  HoloCard: (props: { frontUrl: unknown }) => {
    fronts.push(props.frontUrl);
    return null;
  },
}));
vi.mock("@/lib/card-confetti", () => ({ celebrateSecret: vi.fn() }));
vi.mock("@/lib/card-sfx", () => ({ cue: vi.fn(), playReveal: vi.fn(), playSecretRiser: vi.fn() }));

const ART = "https://signed/gary";
const LAYERS = { maps: `${ART}.maps.webp`, backdrop: `${ART}.backdrop.webp` };
const flat: SecretCardView = {
  id: "sec-1",
  name: "Gary",
  flavour: null,
  foil: "rosette",
  borderFx: "spin",
  collection: null,
  artUrl: ART,
  backUrl: null,
  tier: "rare",
};

const none = () => undefined;
const surfaces: [string, (card: SecretCardView) => React.ReactElement][] = [
  ["the bought pull", (card) => <BoughtPullReveal card={card} duplicate={false} onDone={none} />],
  [
    "the streak reward",
    (card) => (
      <MilestoneReveal
        milestone={3}
        streak={3}
        card={card}
        tierFloor={null}
        duplicate={false}
        onDone={none}
      />
    ),
  ],
  [
    "the pack stand",
    (card) => (
      <StandCardFace
        slotId="s"
        shownIndex={0}
        onSecret
        peeking={false}
        reduced
        landing={false}
        isRevealed
        isDupe={false}
        tapRefused={false}
        gyro={false}
        showStats={false}
        beat="none"
        flipped={false}
        setFlipped={none}
        rarity={SECRET_RARITY}
        edition={null}
        secret={card}
        ep={null}
        name={card.name}
        cards={undefined}
        universalBack={null}
        bundle={null}
        onReveal={none}
      />
    ),
  ],
];

beforeEach(() => {
  fronts.length = 0;
  // The streak reward goes straight to its card.
  setMatchMedia((query) => query.includes("reduce"));
});

describe.each(surfaces)("%s", (_label, surface) => {
  it("hands over the depth of a card that has it, on the same art url", async () => {
    render(surface({ ...flat, layers: LAYERS }));
    await waitFor(() => expect(fronts.length).toBeGreaterThan(0));
    expect(fronts.at(-1)).toEqual({ thumb: null, medium: null, large: ART, layers: LAYERS });
  });

  it("hands over exactly the url string for a card without", async () => {
    render(surface(flat));
    await waitFor(() => expect(fronts.length).toBeGreaterThan(0));
    expect(fronts.at(-1)).toBe(ART);
  });
});
