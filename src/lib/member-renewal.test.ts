// Renewing a member token inside its last month, client side.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { REFUSED_KEY, renewMemberTokenIfDue, RENEW_WITHIN_MS, type Renew } from "./member-renewal";

const KEY = "wwbh:member-token";
const NAME_KEY = "wwbh:member-name";
const PARTICIPANT_ID = "00000000-0000-4000-8000-0000000000aa";
const OTHER_ID = "00000000-0000-4000-8000-0000000000bb";
const DAY = 24 * 60 * 60 * 1000;

const tokenFor = (expiresAt: number, id = PARTICIPANT_ID) => `m.${id}.${expiresAt}.signature`;

function store(token: string, name = "Doug") {
  window.localStorage.setItem(KEY, token);
  window.localStorage.setItem(NAME_KEY, name);
}

function renewing(token: string): Renew & ReturnType<typeof vi.fn> {
  return vi.fn(() =>
    Promise.resolve({ ok: true as const, token, expiresAt: Number(token.split(".")[2]) }),
  );
}

/** A token `days` from expiry, for this player unless another is named. */
const tokenIn = (days: number, id = PARTICIPANT_ID) => tokenFor(Date.now() + days * DAY, id);
/** A token inside its last month, stored on this device. */
function due() {
  const token = tokenIn(10);
  store(token);
  return token;
}
const stored = () => window.localStorage.getItem(KEY);
const refusing = (reason: string) => vi.fn(() => Promise.resolve({ ok: false as const, reason }));

type Renewed = { ok: true; token: string; expiresAt: number };
/** A renewal the test answers by hand, so the device can change while it is out. */
function held() {
  let resolve!: (answer: Renewed) => void;
  const renew = vi.fn(() => new Promise<Renewed>((done) => (resolve = done)));
  return {
    renew,
    answer: (token = tokenIn(90)) =>
      resolve({ ok: true, token, expiresAt: Number(token.split(".")[2]) }),
  };
}

beforeEach(() => {
  window.localStorage.clear();
});

describe("renewMemberTokenIfDue", () => {
  it("renews a token with under thirty days left, once, and stores the new one", async () => {
    due();
    const fresh = tokenIn(90);
    const renew = renewing(fresh);

    expect(await renewMemberTokenIfDue(renew)).toBe(true);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(stored()).toBe(fresh);
    // The cached name rides along untouched: a renewal is not a new identity.
    expect(window.localStorage.getItem(NAME_KEY)).toBe("Doug");
  });

  it("asks once when the mount and a tick land together", async () => {
    due();
    const { renew, answer } = held();
    const first = renewMemberTokenIfDue(renew);
    const second = renewMemberTokenIfDue(renew);
    answer();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it("leaves a token with more than thirty days left alone", async () => {
    const token = tokenFor(Date.now() + RENEW_WITHIN_MS + DAY);
    store(token);
    const renew = renewing(tokenIn(90));
    expect(await renewMemberTokenIfDue(renew)).toBe(false);
    expect(renew).not.toHaveBeenCalled();
    expect(stored()).toBe(token);
  });

  it("never sends an absent or expired token", async () => {
    const renew = renewing(tokenIn(90));
    expect(await renewMemberTokenIfDue(renew)).toBe(false);
    store(tokenFor(Date.now() - 1));
    expect(await renewMemberTokenIfDue(renew)).toBe(false);
    expect(renew).not.toHaveBeenCalled();
  });

  it("keeps the old token when the request fails, and tries again only on a later call", async () => {
    const token = due();
    const fresh = tokenIn(90);
    const renew = vi
      .fn<Renew>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ ok: true, token: fresh, expiresAt: Date.now() + 90 * DAY });
    expect(await renewMemberTokenIfDue(renew)).toBe(false);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(stored()).toBe(token);
    expect(window.localStorage.getItem(NAME_KEY)).toBe("Doug");

    expect(await renewMemberTokenIfDue(renew)).toBe(true);
    expect(stored()).toBe(fresh);
  });

  it.each([
    [
      // The request was out when the phone switched player; the old identity's
      // renewal must not be written back over the new one.
      "once the device has become somebody else",
      () => {
        const theirs = tokenIn(90, OTHER_ID);
        store(theirs, "Bob");
        return theirs;
      },
    ],
    [
      "after a sign-out",
      () => {
        window.localStorage.removeItem(KEY);
        return null;
      },
    ],
    [
      "when another token for the same person landed meanwhile, even one that expired",
      () => {
        const other = tokenIn(80);
        store(other);
        return other;
      },
    ],
  ] satisfies [string, () => string | null][])("drops a late answer %s", async (_, meanwhile) => {
    due();
    const { renew, answer } = held();
    const pending = renewMemberTokenIfDue(renew);
    const now = meanwhile();
    answer();
    expect(await pending).toBe(false);
    expect(stored()).toBe(now);
  });

  describe("a refusal that will not change", () => {
    // The token keeps working until it runs out, exactly as a rotation promises;
    // it is simply not extended.
    it.each(["rotated", "no_player"])(
      "keeps the old token, remembered for that token and not asked again (%s)",
      async (reason) => {
        const token = due();
        const renew = refusing(reason);
        expect(await renewMemberTokenIfDue(renew)).toBe(false);
        expect(window.localStorage.getItem(REFUSED_KEY)).toBe(token);
        expect(await renewMemberTokenIfDue(renew)).toBe(false);
        expect(await renewMemberTokenIfDue(renew)).toBe(false);
        expect(renew).toHaveBeenCalledTimes(1);
        expect(stored()).toBe(token);
        expect(window.localStorage.getItem(NAME_KEY)).toBe("Doug");
      },
    );

    it("is forgotten once the device holds a different token", async () => {
      due();
      const fresh = tokenIn(90);
      const renew = vi
        .fn<Renew>()
        .mockResolvedValueOnce({ ok: false, reason: "rotated" })
        .mockResolvedValue({ ok: true, token: fresh, expiresAt: Date.now() + 90 * DAY });
      await renewMemberTokenIfDue(renew);
      // A fresh claim with the new code: a different string.
      store(tokenIn(9));
      expect(await renewMemberTokenIfDue(renew)).toBe(true);
      expect(renew).toHaveBeenCalledTimes(2);
      expect(window.localStorage.getItem(REFUSED_KEY)).toBeNull();
    });

    it.each([
      ["a transient failure", () => vi.fn<Renew>().mockRejectedValue(new Error("offline"))],
      ["a refusal it does not know to be permanent", () => refusing("busy")],
    ])("does not remember %s", async (_, makeRenew) => {
      due();
      const renew = makeRenew();
      await renewMemberTokenIfDue(renew);
      await renewMemberTokenIfDue(renew);
      expect(renew).toHaveBeenCalledTimes(2);
      expect(window.localStorage.getItem(REFUSED_KEY)).toBeNull();
    });
  });

  it("takes a renewal for a token that expired while the request was out, because the stored string is the one renewed", async () => {
    const t0 = Date.now();
    store(tokenFor(t0 + 1_000));
    const { renew, answer } = held();
    const pending = renewMemberTokenIfDue(renew);
    // The old token lapses before the answer lands.
    const later = vi.spyOn(Date, "now").mockReturnValue(t0 + 5_000);
    try {
      const fresh = tokenFor(t0 + 90 * DAY);
      answer(fresh);
      expect(await pending).toBe(true);
      expect(stored()).toBe(fresh);
      expect(window.localStorage.getItem(NAME_KEY)).toBe("Doug");
    } finally {
      later.mockRestore();
    }
  });
});
