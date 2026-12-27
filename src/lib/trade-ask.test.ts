// What somebody asked for on their way to getting a name. Kept on the phone, so what is pinned
// here is how it goes away again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STORAGE_KEYS } from "./storage-keys";
import { dropAskOffPath, tradeAsk } from "./trade-ask";

const ASK = { eventId: "e1", eventParticipantId: "ep-aj", name: "AJ Dewalt", at: Date.now() };
const kept = () => localStorage.getItem(STORAGE_KEYS.tradeAsk);

beforeEach(() => tradeAsk.set(null));
afterEach(() => vi.useRealTimers());

describe("the ask", () => {
  it("is there on the next page, and after a round trip off the site", () => {
    tradeAsk.set(ASK);
    expect(tradeAsk.load()).toEqual(ASK);
  });

  it("leaves nothing on the phone once it is used", () => {
    tradeAsk.set(ASK);
    tradeAsk.set(null);
    expect(kept()).toBeNull();
    expect(tradeAsk.load()).toBeNull();
  });

  it("is over after an hour", () => {
    tradeAsk.set(ASK);
    vi.useFakeTimers({ now: ASK.at + 59 * 60_000 });
    expect(tradeAsk.load()).toEqual(ASK);
    vi.setSystemTime(ASK.at + 61 * 60_000);
    expect(tradeAsk.load()).toBeNull();
  });

  it.each(["", "null", "{", "[]", JSON.stringify({ ...ASK, eventParticipantId: 7 })])(
    "reads junk under its key as nothing asked: %s",
    (raw) => {
      localStorage.setItem(STORAGE_KEYS.tradeAsk, raw);
      expect(tradeAsk.load()).toBeNull();
    },
  );

  it.each(["/players/trade", "/claim", "/auth"])("comes along to %s", (path) => {
    tradeAsk.set(ASK);
    dropAskOffPath(path);
    expect(kept()).not.toBeNull();
  });

  it.each(["/players", "/players/ep-aj", "/you", "/players/shop"])(
    "is dropped by going to %s instead",
    (path) => {
      tradeAsk.set(ASK);
      dropAskOffPath(path);
      expect(kept()).toBeNull();
    },
  );
});
