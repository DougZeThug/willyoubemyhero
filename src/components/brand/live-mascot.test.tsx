import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMatchMedia } from "@/test/setup";

const stage = vi.hoisted(() => ({
  canDraw: vi.fn<() => boolean>(),
  atHand: vi.fn<() => boolean>(),
  enter: vi.fn(),
}));
vi.mock("@/lib/mascot/actor", () => stage);
const cue = vi.hoisted(() => vi.fn());
vi.mock("@/lib/card-sfx", () => ({ cue }));

import { LiveMascot, LivePose } from "./live-mascot";
import { Paparazzi } from "./paparazzi";
import { callPaparazzi } from "@/lib/mascot/paparazzi";

interface Cues {
  onReady: () => void;
  onDone?: (clip: string) => void;
  onFail: () => void;
}
const actor = { play: vi.fn(), leave: vi.fn() };
/** What the last one to come on was given to answer with. */
const cues = () => stage.enter.mock.calls.at(-1)?.[3] as Cues;
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const shown = () => document.querySelector(".nf-live")?.getAttribute("data-show");

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  stage.canDraw.mockReturnValue(true);
  stage.atHand.mockReturnValue(true);
  stage.enter.mockReturnValue(actor);
});
afterEach(() => vi.useRealTimers());

describe("a pose that is acted out", () => {
  it("keeps the picture away until he comes up, then acts once and holds still", async () => {
    render(<LivePose pose="cheer" />);
    expect(shown()).toBe("coming");
    act(() => cues().onReady());
    expect(shown()).toBe("coming");
    await wait(300);
    expect(shown()).toBe("live");
    expect(actor.play.mock.calls).toEqual([["celebrate"]]);
    act(() => cues().onDone?.("celebrate"));
    await wait(60_000);
    expect(actor.play).toHaveBeenCalledOnce();
  });

  it("stands reading before he looks up, with his picture there from the start", async () => {
    render(<LivePose pose="read" />);
    expect(shown()).toBe("picture");
    act(() => cues().onReady());
    await wait(500);
    expect(actor.play).not.toHaveBeenCalled();
    // Still the picture: the two change places on the frame he starts to move.
    expect(shown()).toBe("picture");
    await wait(300);
    expect(shown()).toBe("live");
    expect(actor.play).toHaveBeenCalledWith("peek");
  });

  it("gives up on an entrance nobody has seen start, and shows the picture", async () => {
    render(<LivePose pose="shrug" />);
    await wait(700);
    expect(shown()).toBe("picture");
    expect(actor.leave).toHaveBeenCalled();
  });

  it("shows the picture when drawing fails on this device", () => {
    render(<LivePose pose="shrug" />);
    act(() => cues().onFail());
    expect(shown()).toBe("picture");
  });

  it.each([
    ["motion is turned down", () => setMatchMedia((q) => q.includes("reduce")), true],
    ["this browser can't draw off the page", () => stage.canDraw.mockReturnValue(false), true],
    ["there is nothing to act out", () => undefined, false],
  ])("is a picture and nothing else when %s", (_, arrange, acts) => {
    arrange();
    render(<LivePose pose="cheer" acts={acts} />);
    expect(shown()).toBe("picture");
    expect(stage.enter).not.toHaveBeenCalled();
  });

  it("goes when the screen does", () => {
    const { unmount } = render(<LivePose pose="cheer" />);
    unmount();
    expect(actor.leave).toHaveBeenCalledOnce();
  });
});

describe("the head in the masthead", () => {
  const head = (offstage = false) => (
    <a href="#home">
      <LiveMascot offstage={offstage} />
      <span>Home</span>
    </a>
  );
  const tapHim = () => fireEvent.click(document.querySelector(".nf-live") as Element);
  /** He is on and has done his first blink. */
  async function settled() {
    const view = render(head());
    await wait(2700);
    act(() => cues().onReady());
    act(() => cues().onDone?.("blink"));
    actor.play.mockClear();
    return view;
  }

  it("asks for nothing while the app is opening, then does something small", async () => {
    render(head());
    await wait(2000);
    expect(stage.enter).not.toHaveBeenCalled();
    await wait(700);
    expect(shown()).toBe("picture");
    act(() => cues().onReady());
    expect(shown()).toBe("live");
    expect(actor.play).toHaveBeenCalledOnce();
    expect(["blink", "doubleBlink", "tidy"]).toContain(actor.play.mock.calls[0][0]);
  });

  it("keeps still for seconds between two of them", async () => {
    await settled();
    await wait(5900);
    expect(actor.play).not.toHaveBeenCalled();
    await wait(10_200);
    expect(actor.play).toHaveBeenCalledOnce();
  });

  it("keeps still for as long as something else has the screen", async () => {
    const { rerender } = await settled();
    rerender(head(true));
    await wait(120_000);
    expect(actor.play).not.toHaveBeenCalled();
    rerender(head(false));
    await wait(17_000);
    expect(actor.play).toHaveBeenCalledOnce();
  });

  it("grins at whoever taps him, and only blinks at somebody who keeps on", async () => {
    await settled();
    tapHim();
    expect(actor.play).toHaveBeenLastCalledWith("greet");
    // Still at it: a second tap doesn't start him over.
    tapHim();
    expect(actor.play).toHaveBeenCalledOnce();
    act(() => cues().onDone?.("greet"));
    tapHim();
    expect(actor.play).toHaveBeenLastCalledWith("doubleBlink");
    act(() => cues().onDone?.("doubleBlink"));
    await wait(21_000);
    tapHim();
    expect(actor.play).toHaveBeenLastCalledWith("greet");
  });

  it("answers a tap that comes before he does", () => {
    render(head());
    tapHim();
    act(() => cues().onReady());
    expect(actor.play).toHaveBeenCalledWith("greet");
  });

  it("does not stand between a tap and where the link goes", async () => {
    await settled();
    const click = vi.fn();
    screen.getByRole("link").addEventListener("click", click);
    tapHim();
    expect(click).toHaveBeenCalledOnce();
    expect(click.mock.calls[0][0].defaultPrevented).toBe(false);
  });

  it("is a picture with motion turned down, tapped or not", async () => {
    setMatchMedia((q) => q.includes("reduce"));
    render(head());
    tapHim();
    await wait(60_000);
    expect(stage.enter).not.toHaveBeenCalled();
  });
});

describe("the paparazzi", () => {
  it("comes up when a card is shared, takes one picture, and is gone", () => {
    render(<Paparazzi />);
    expect(stage.enter).not.toHaveBeenCalled();
    void callPaparazzi();
    expect(stage.enter.mock.calls[0].slice(1, 3)).toEqual(["corner", "snap"]);
    expect(actor.play.mock.calls).toEqual([["snap"]]);
    expect(cue.mock.calls).toEqual([["shutter"]]);
    act(() => cues().onDone?.("snap"));
    expect(actor.leave).toHaveBeenCalledOnce();
  });

  it("stays away, and holds nothing up, with motion turned down", async () => {
    setMatchMedia((q) => q.includes("reduce"));
    render(<Paparazzi />);
    await callPaparazzi();
    expect(stage.enter).not.toHaveBeenCalled();
  });

  it("stays away, and holds nothing up, where he would have to be fetched first", async () => {
    stage.atHand.mockReturnValue(false);
    render(<Paparazzi />);
    await callPaparazzi();
    expect(stage.enter).not.toHaveBeenCalled();
    expect(cue).not.toHaveBeenCalled();
  });

  it("is sent for before anybody has shared anything, unless motion is turned down", async () => {
    const { unmount } = render(<Paparazzi />);
    await wait(5000);
    expect(stage.atHand).toHaveBeenCalledOnce();
    unmount();
    setMatchMedia((q) => q.includes("reduce"));
    render(<Paparazzi />);
    await wait(5000);
    expect(stage.atHand).toHaveBeenCalledOnce();
  });

  it("can't be read out or touched", () => {
    render(<Paparazzi />);
    expect(document.querySelector(".nf-paparazzi")).toHaveAttribute("aria-hidden", "true");
  });
});
