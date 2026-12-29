import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import {
  readAfresh,
  cardPullCountsKey,
  dustSparesKey,
  invalidateCardsMoved,
  invalidateSpares,
  myCardStatsKey,
  mySecretsKey,
  packStatusKey,
  tradeSparesKey,
} from "./query-keys";

const EVENT = "ev-1";
const ME = "p-me";
const ACTOR = "m:p-me";

function seeded(keys: readonly (readonly unknown[])[]) {
  const qc = new QueryClient();
  for (const k of keys) qc.setQueryData(k, 1);
  const stale = (k: readonly unknown[]) => qc.getQueryState(k)?.isInvalidated;
  return { qc, stale };
}

describe("readAfresh", () => {
  /** A list on screen whose answers arrive when the test says so. */
  function onScreen() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const answers: ((list: string) => void)[] = [];
    const queryFn = () => new Promise<string>((resolve) => answers.push(resolve));
    const list = new QueryObserver(qc, { queryKey: ["list"], queryFn });
    const leave = list.subscribe(() => {});
    return { qc, answers, list, leave };
  }

  it("does not take a first answer sent for before the change", async () => {
    const { qc, answers, list, leave } = onScreen();
    const settled = readAfresh(qc, ["list"]);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[0]("before the pack");
    await Promise.resolve();
    expect(list.getCurrentResult()).toMatchObject({ data: undefined, isError: false });
    answers[1]("with the pack");
    await settled;
    expect(list.getCurrentResult().data).toBe("with the pack");
    leave();
  });

  it("keeps what is on the screen until the new answer is there", async () => {
    const { qc, answers, list, leave } = onScreen();
    answers[0]("yesterday's");
    await vi.waitFor(() => expect(list.getCurrentResult().data).toBe("yesterday's"));
    const settled = readAfresh(qc, ["list"]);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    expect(list.getCurrentResult()).toMatchObject({ data: "yesterday's", isFetching: true });
    answers[1]("today's");
    await settled;
    expect(list.getCurrentResult().data).toBe("today's");
    leave();
  });
});

describe("invalidateSpares", () => {
  it("reaches both caches of the list, including a counterparty's under the viewer prefix", async () => {
    const theirs = tradeSparesKey(ME, "p-them");
    const { qc, stale } = seeded([theirs, dustSparesKey(ME), dustSparesKey("someone-else")]);
    await invalidateSpares(qc, ME);
    expect(stale(theirs)).toBe(true);
    expect(stale(dustSparesKey(ME))).toBe(true);
    expect(stale(dustSparesKey("someone-else"))).toBe(false);
  });
});

describe("invalidateCardsMoved", () => {
  it("marks everything a card leaving moves, and nothing about the pack", async () => {
    const moved = [
      tradeSparesKey(ME),
      dustSparesKey(ME),
      cardPullCountsKey(EVENT),
      myCardStatsKey(EVENT, ME),
      mySecretsKey(ACTOR),
    ];
    const { qc, stale } = seeded([...moved, packStatusKey(ACTOR)]);
    await invalidateCardsMoved(qc, { eventId: EVENT, participantId: ME, actor: ACTOR });
    for (const k of moved) expect(stale(k)).toBe(true);
    expect(stale(packStatusKey(ACTOR))).toBe(false);
  });

  it("does not match the secrets cache by a bare participant id", async () => {
    const { qc, stale } = seeded([mySecretsKey(ME)]);
    await invalidateCardsMoved(qc, { eventId: EVENT, participantId: ME, actor: ACTOR });
    expect(stale(mySecretsKey(ME))).toBe(false);
  });
});
