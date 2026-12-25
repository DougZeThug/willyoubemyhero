// Anybody with the public key can broadcast on this topic, so what is not a ticket has to go no
// further than the channel: acceptance criterion 4, "a malformed broadcast causes no request".
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useIntroductions } from "@/hooks/use-introductions";
import { INTRO_EVENT, introTopic } from "./introductions";
import { openIntroduction } from "./intro.functions";
import { EVENT_ID, uuid } from "@/test/fixtures";

const realtime = vi.hoisted(() => ({
  topics: [] as string[],
  events: [] as (string | undefined)[],
  hear: [] as ((message: unknown) => void)[],
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    channel: (topic: string) => {
      realtime.topics.push(topic);
      const channel = {
        on: (_type: string, config: { event?: string }, hear: (message: unknown) => void) => {
          realtime.events.push(config.event);
          realtime.hear.push(hear);
          return channel;
        },
        subscribe: () => channel,
      };
      return channel;
    },
    removeChannel: () => Promise.resolve("ok"),
  },
}));
vi.mock("./intro.functions", () => ({ openIntroduction: vi.fn() }));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: (fn: unknown) => fn,
}));

const ALICE = uuid(1);
const ticket = (at: number, who = ALICE) => `${who}.${at}.${"s".repeat(43)}`;
const broadcast = (payload: unknown) =>
  act(async () => {
    for (const hear of realtime.hear) hear({ type: "broadcast", event: INTRO_EVENT, payload });
    await vi.advanceTimersByTimeAsync(0);
  });
const asked = () =>
  vi
    .mocked(openIntroduction)
    .mock.calls.map(([call]) => (call?.data as { ticket: string } | undefined)?.ticket);

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(openIntroduction).mockReset().mockResolvedValue({ ok: false });
});
afterEach(() => {
  vi.useRealTimers();
});

async function listen() {
  const heard = renderHook(() => useIntroductions(EVENT_ID));
  await act(() => vi.advanceTimersByTimeAsync(0));
  return heard;
}

it("listens on the topic the server sends to", async () => {
  await listen();
  expect(realtime.topics).toEqual([introTopic(EVENT_ID)]);
  expect(realtime.events).toEqual([INTRO_EVENT]);
});

it("AC 4: a malformed broadcast causes no request", async () => {
  const { result } = await listen();
  for (const payload of [
    undefined,
    null,
    {},
    "ticket",
    { ticket: 7 },
    { ticket: { toString: () => ticket(1_800_000_000_000) } },
    { ticket: "" },
    { ticket: ALICE },
    { ticket: `${ALICE}.1800000000000` },
    { ticket: `${ALICE}.180000000000.${"s".repeat(43)}` },
    { ticket: `not-an-athlete.1800000000000.${"s".repeat(43)}` },
    { ticket: `${ticket(1_800_000_000_000)}.more` },
    { ticket: `${ticket(1_800_000_000_000)}${"s".repeat(100_000)}` },
  ]) {
    await broadcast(payload);
  }
  expect(openIntroduction).not.toHaveBeenCalled();
  expect(result.current.introduction).toBeNull();
});

it("asks the server about a real one, and believes only the server", async () => {
  const { result } = await listen();
  await broadcast({ ticket: ticket(1_800_000_000_000) });
  expect(asked()).toEqual([ticket(1_800_000_000_000)]);
  expect(result.current.introduction).toBeNull();

  const answer = { ok: true as const, eventParticipantId: ALICE, at: 1_800_000_001_000 };
  vi.mocked(openIntroduction).mockResolvedValue(answer);
  await broadcast({ ticket: ticket(1_800_000_001_000) });
  expect(result.current.introduction).toEqual({ eventParticipantId: ALICE, at: answer.at });
});

it("has one request out and one waiting, however many somebody sends", async () => {
  const { result } = await listen();
  let answer: (value: { ok: false }) => void = () => undefined;
  vi.mocked(openIntroduction).mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  for (let i = 0; i < 50; i++) await broadcast({ ticket: ticket(1_800_000_000_000 + i) });
  expect(openIntroduction).toHaveBeenCalledTimes(1);

  await act(async () => answer({ ok: false }));
  expect(asked()).toEqual([ticket(1_800_000_000_000), ticket(1_800_000_000_049)]);
  expect(result.current.introduction).toBeNull();
});

it("does not go back to an older introduction that arrives late", async () => {
  const { result } = await listen();
  const answers = [1_800_000_005_000, 1_800_000_001_000];
  for (const at of answers) {
    vi.mocked(openIntroduction).mockResolvedValueOnce({ ok: true, eventParticipantId: ALICE, at });
    await broadcast({ ticket: ticket(at) });
  }
  expect(result.current.introduction?.at).toBe(1_800_000_005_000);
});

it("survives the server not answering", async () => {
  const { result } = await listen();
  vi.mocked(openIntroduction).mockRejectedValueOnce(new Error("offline"));
  await broadcast({ ticket: ticket(1_800_000_000_000) });
  expect(result.current.introduction).toBeNull();

  const at = 1_800_000_003_000;
  vi.mocked(openIntroduction).mockResolvedValueOnce({ ok: true, eventParticipantId: ALICE, at });
  await broadcast({ ticket: ticket(at) });
  expect(result.current.introduction?.at).toBe(at);
});
