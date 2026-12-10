// Token signing and verification.
//
// Every write in this app runs as service_role, so these two functions are the
// entire authorization boundary. A regression here is not a broken feature, it
// is an open admin console.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hashCode,
  hashPin,
  MEMBER_TOKEN_TTL_MS,
  memberTokenIssuedAt,
  signAdminToken,
  signGuestToken,
  signMemberToken,
  timingSafeEq,
  verifyAdminToken,
  verifyGuestToken,
  verifyMemberToken,
} from "./session.server";

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const PARTICIPANT_ID = "00000000-0000-4000-8000-0000000000aa";
const GUEST_ID = "00000000-0000-4000-8000-0000000000e1";

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("hashPin", () => {
  it.each([
    ["is deterministic for the same salt and pin", ["salt", "1234"], ["salt", "1234"], true],
    ["changes with the salt", ["salt-a", "1234"], ["salt-b", "1234"], false],
    ["changes with the pin", ["salt", "1234"], ["salt", "1235"], false],
    [
      "does not normalise the pin — a PIN is typed, not read off paper",
      ["salt", " 1234"],
      ["salt", "1234"],
      false,
    ],
  ] satisfies [string, [string, string], [string, string], boolean][])(
    "%s",
    (_, first, second, same) => {
      // prettier-ignore
      expect(hashPin(...first) === hashPin(...second)).toBe(same);
    },
  );
});

describe("hashCode", () => {
  it("ignores case and surrounding whitespace, and still distinguishes different codes", () => {
    const canonical = hashCode("salt", "ACDEF4");
    expect(hashCode("salt", "acdef4")).toBe(canonical);
    expect(hashCode("salt", "  AcDeF4  ")).toBe(canonical);
    expect(hashCode("salt", "ACDEF6")).not.toBe(canonical);
  });
});

describe("timingSafeEq", () => {
  it.each([
    ["abc", "abc", true],
    ["abc", "abd", false],
    // node:crypto's timingSafeEqual throws when the buffers differ in length,
    // so the length guard has to come first.
    ["abc", "abcdef", false],
    ["", "a", false],
  ])("compares %j with %j as %s, without throwing", (first, second, equal) => {
    expect(timingSafeEq(first, second)).toBe(equal);
  });
});

describe("admin tokens", () => {
  it("round-trips the event id, for 12 hours", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-28T12:00:00Z"));
    const { token, expiresAt } = signAdminToken(EVENT_ID);
    expect(verifyAdminToken(token)).toEqual({ eventId: EVENT_ID, expiresAt });
    expect(expiresAt - Date.now()).toBe(12 * 60 * 60 * 1000);
  });

  it.each([null, undefined, "", "only.two", "a.b.c.d"])("rejects %j", (token) => {
    expect(verifyAdminToken(token)).toBeNull();
  });

  /** A fresh admin token, taken apart and put back together by `forge`. */
  const forged = (
    forge: (eventId: string, exp: string, sig: string, expiresAt: number) => string,
  ) => {
    const { token, expiresAt } = signAdminToken(EVENT_ID);
    const [eventId, exp, sig] = token.split(".");
    return forge(eventId, exp, sig, expiresAt);
  };

  it.each([
    [
      "a tampered signature",
      (eventId, exp, sig) => `${eventId}.${exp}.${sig[0] === "A" ? "B" : "A"}${sig.slice(1)}`,
    ],
    [
      "a token whose event id was swapped",
      (_, exp, sig) => `00000000-0000-4000-8000-000000000bad.${exp}.${sig}`,
    ],
    // The most obvious attack: keep the signature, push the deadline out.
    [
      "an extended expiry",
      (eventId, _, sig, expiresAt) => `${eventId}.${expiresAt + 60_000}.${sig}`,
    ],
    ["a non-numeric expiry", (eventId, _, sig) => `${eventId}.soon.${sig}`],
  ] satisfies [string, Parameters<typeof forged>[0]][])("rejects %s", (_, forge) => {
    // prettier-ignore
    expect(verifyAdminToken(forged(forge))).toBeNull();
  });

  it("rejects an expired token", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-28T12:00:00Z"));
    const { token } = signAdminToken(EVENT_ID);
    expect(verifyAdminToken(token)).not.toBeNull();

    vi.setSystemTime(new Date("2026-07-29T12:00:01Z"));
    expect(verifyAdminToken(token)).toBeNull();
  });

  it("rejects a token signed with a different secret", () => {
    const { token } = signAdminToken(EVENT_ID);
    vi.stubEnv("SESSION_SECRET", "a-different-secret");
    expect(verifyAdminToken(token)).toBeNull();
  });

  it("verifies nothing, and throws rather than signing with undefined, when SESSION_SECRET is unset", () => {
    const { token } = signAdminToken(EVENT_ID);
    vi.stubEnv("SESSION_SECRET", "");
    expect(verifyAdminToken(token)).toBeNull();
    expect(() => signAdminToken(EVENT_ID)).toThrow(/SESSION_SECRET/);
  });
});

// Member and guest tokens are both four parts and differ in nothing but the
// signed prefix, so they answer to the same forgeries.
describe.each([
  ["member", signMemberToken, verifyMemberToken, PARTICIPANT_ID],
  ["guest", signGuestToken, verifyGuestToken, GUEST_ID],
] as const)("%s tokens", (_, sign, verify, id) => {
  it("issues a 90 day token", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-01T12:00:00Z"));
    expect(sign(id).expiresAt).toBe(Date.parse("2026-10-30T12:00:00Z"));
  });

  it.each([
    [
      "a tampered id",
      (prefix: string, _id: string, exp: string, sig: string) =>
        `${prefix}.00000000-0000-4000-8000-000000000bad.${exp}.${sig}`,
    ],
    [
      "an extended expiry",
      (prefix: string, own: string, exp: string, sig: string) =>
        `${prefix}.${own}.${Number(exp) + 60_000}.${sig}`,
    ],
    [
      "a wrong prefix even when the rest is intact",
      (_prefix: string, own: string, exp: string, sig: string) => `x.${own}.${exp}.${sig}`,
    ],
  ])("rejects %s", (_label, forge) => {
    // prettier-ignore
    const [prefix, own, exp, sig] = sign(id).token.split(".");
    expect(verify(forge(prefix, own, exp, sig))).toBeNull();
  });

  it("rejects an expired token", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-01T12:00:00Z"));
    const { token } = sign(id);
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    expect(verify(token)).toBeNull();
  });

  it("throws when SESSION_SECRET is unset rather than signing with undefined", () => {
    vi.stubEnv("SESSION_SECRET", "");
    expect(() => sign(id)).toThrow();
  });
});

describe("round trips", () => {
  it("carries the member's participant id and the guest's guest id", () => {
    const member = signMemberToken(PARTICIPANT_ID);
    expect(verifyMemberToken(member.token)).toEqual({
      participantId: PARTICIPANT_ID,
      expiresAt: member.expiresAt,
    });
    expect(verifyGuestToken(signGuestToken(GUEST_ID).token)?.guestId).toBe(GUEST_ID);
  });

  it("recovers the signing time from a member token's expiry", () => {
    const now = Date.now();
    const spy = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      const { expiresAt } = signMemberToken(PARTICIPANT_ID);
      expect(memberTokenIssuedAt(expiresAt)).toBe(now);
      expect(MEMBER_TOKEN_TTL_MS).toBe(90 * 24 * 60 * 60 * 1000);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("the three token types cannot be interchanged", () => {
  // The prefix is inside the signed payload precisely so a signature cannot be
  // transplanted between the schemes. Nothing else pins that down — and it matters
  // most for the member/guest pair, which are both four parts and differ in
  // nothing but that prefix.
  it.each([
    ["an admin token as a member token", () => signAdminToken(EVENT_ID).token, verifyMemberToken],
    [
      "a member token as an admin token",
      () => signMemberToken(PARTICIPANT_ID).token,
      verifyAdminToken,
    ],
    [
      "a member token as a guest token",
      () => signMemberToken(PARTICIPANT_ID).token,
      verifyGuestToken,
    ],
    // The one that would matter most: a guest promoting themselves to a claimed
    // player would inherit that player's whole identity, not just a card.
    ["a guest token as a member token", () => signGuestToken(GUEST_ID).token, verifyMemberToken],
    ["a guest token as an admin token", () => signGuestToken(GUEST_ID).token, verifyAdminToken],
    // Same id, same expiry, admin's signature, member's 4-part shape.
    [
      "an admin signature inside a member envelope",
      () => {
        const { token, expiresAt } = signAdminToken(PARTICIPANT_ID);
        return `m.${PARTICIPANT_ID}.${expiresAt}.${token.split(".")[2]}`;
      },
      verifyMemberToken,
    ],
    [
      "a member signature inside an admin envelope",
      () => {
        const { token, expiresAt } = signMemberToken(EVENT_ID);
        return `${EVENT_ID}.${expiresAt}.${token.split(".")[3]}`;
      },
      verifyAdminToken,
    ],
    // Identical shape, identical id, identical expiry — only the signed prefix
    // differs, which is exactly the transplant the prefix exists to stop.
    [
      "a guest signature inside a member envelope",
      () => {
        const { token, expiresAt } = signGuestToken(PARTICIPANT_ID);
        return `m.${PARTICIPANT_ID}.${expiresAt}.${token.split(".")[3]}`;
      },
      verifyMemberToken,
    ],
    [
      "a member signature inside a guest envelope",
      () => {
        const { token, expiresAt } = signMemberToken(GUEST_ID);
        return `g.${GUEST_ID}.${expiresAt}.${token.split(".")[3]}`;
      },
      verifyGuestToken,
    ],
  ] satisfies [string, () => string, (token: string) => unknown][])(
    "does not verify %s",
    (_, forge, verify) => {
      // prettier-ignore
      expect(verify(forge())).toBeNull();
    },
  );
});
