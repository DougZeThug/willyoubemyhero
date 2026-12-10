// The dust handlers, against a fake PostgREST.
//
// Everything about WHETHER a spend is allowed lives in SQL under the participant
// row lock, and tests/db/dust.test.ts is where that is pinned. What is asserted
// here is the half these handlers actually own: that the participant comes off
// the verified token and never off the payload, that a soft failure comes back as
// a reason rather than a throw, and that no response carries a total.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { callServerFn, memberHeaders } from "@/test/server-fn";
import { createSupabaseMock, type SupabaseResponses } from "@/test/supabase-mock";
import { signAdminToken, signMemberToken } from "@/lib/session.server";
import { adminHeaders } from "@/test/server-fn";

let mock = createSupabaseMock();

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mock.client;
  },
}));

const ME = "11111111-1111-4111-8111-111111111111";
const THEM = "22222222-2222-4222-8222-222222222222";
const COPY = "33333333-3333-4333-8333-333333333333";
const PULL_ID = "77777777-7777-4777-8777-777777777777";
const REQ = "44444444-4444-4444-8444-444444444444";
const EVENT = "55555555-5555-4555-8555-555555555555";

function withDb(responses: SupabaseResponses = {}) {
  mock = createSupabaseMock(responses);
}

const asMe = () => memberHeaders(signMemberToken(ME).token);

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  withDb();
});

type Mod = typeof import("./dust.functions");

async function call<T = unknown>(
  name: keyof Mod,
  data?: unknown,
  headers: Record<string, string> = asMe(),
) {
  const mod = await import("./dust.functions");
  return callServerFn<T>(mod[name] as Parameters<typeof callServerFn>[0], { data, headers });
}

const MILL = { cardCopyId: COPY };
const SELL = { secretPullId: PULL_ID };
const BUY = { requestId: REQ };
const REROLL = { cardCopyId: COPY, requestId: REQ };
const BONUS_PULL = {
  pullId: "p",
  cardId: "c",
  day: "2026-08-25",
  duplicate: false,
  tier: "rare",
  granted: true,
  completedCollection: null,
};

// Unlike recordCardPulls next door, these throw: there is nothing to show a
// guest and a silent zero would read as "you have spent it all". dust_ledger is
// keyed on a participant, so there is nothing for a guest to sell into either,
// even though a guest can hold secrets.
it.each([
  ["getDustBalance", undefined],
  ["millCardCopy", MILL],
  ["sellSecretCard", SELL],
  ["buyBonusSecretPull", BUY],
  ["rerollCopyEdition", REROLL],
] satisfies [keyof Mod, unknown][])("%s refuses a caller with no account", async (name, data) => {
  await expect(call(name, data, {})).rejects.toThrow();
});

it.each([
  ["millCardCopy", { cardCopyId: "../../etc" }],
  ["sellSecretCard", { secretPullId: "../../etc" }],
] satisfies [keyof Mod, unknown][])("%s rejects an id that is not a uuid", async (name, data) => {
  await expect(call(name, data)).rejects.toThrow();
});

describe("getDustBalance", () => {
  it.each([
    ["the token holder's balance and nobody else's", 140, 140],
    ["an empty ledger as nought rather than null", null, 0],
  ])("reads %s", async (_, answer, balance) => {
    withDb({ "rpc.dust_balance": { data: answer } });
    expect(await call("getDustBalance")).toEqual(expect.objectContaining({ balance }));
    expect(mock.client.rpc).toHaveBeenCalledWith("dust_balance", { _participant_id: ME });
  });
});

describe("spending dust", () => {
  it.each([
    // There is no participant parameter at all, which is the strongest version of
    // this rule — but a caller can still put one in the payload, and it must go
    // nowhere. Burning somebody else's spare would be the worst bug here.
    [
      "millCardCopy burns",
      "millCardCopy",
      "mill_card_copy",
      { ...MILL, participantId: THEM },
      { ok: true, awarded: 40, edition: "gold", eventParticipantId: "ep", balance: 40 },
      { _participant_id: ME, _card_copy_id: COPY },
    ],
    // The one that matters most: the RPC deletes the row it is handed, so a
    // participant id read off a payload would let anybody destroy somebody
    // else's mythic.
    [
      "sellSecretCard sells",
      "sellSecretCard",
      "sell_secret_card",
      { ...SELL, participantId: THEM },
      { ok: true, awarded: 120, tier: "legendary", secretCardId: "sc", balance: 120 },
      { _participant_id: ME, _secret_pull_id: PULL_ID },
    ],
    // The caller's request id goes along, so a lost response cannot charge twice.
    // The event is resolved server-side, the same reason recordCardPulls stopped
    // passing one.
    [
      "buyBonusSecretPull buys",
      "buyBonusSecretPull",
      "buy_bonus_secret_pull",
      BUY,
      { ok: true, price: 150, balance: 0, pull: BONUS_PULL },
      { _participant_id: ME, _event_id: null, _request_id: REQ },
    ],
    // Down, and reported as such. A re-roll is a gamble; a handler that only
    // surfaced improvements would be lying about what the fifty dust bought.
    [
      "rerollCopyEdition rolls",
      "rerollCopyEdition",
      "reroll_copy_edition",
      REROLL,
      { ok: true, price: 50, from: "gold", to: "standard", eventParticipantId: "ep", balance: 0 },
      { _participant_id: ME, _card_copy_id: COPY, _request_id: REQ },
    ],
  ] satisfies [string, keyof Mod, string, unknown, object, object][])(
    "%s for the token holder, whatever the payload claims, and reports what happened",
    async (_, name, rpc, data, answer, args) => {
      withDb({ [`rpc.${rpc}`]: { data: answer } });
      expect(await call(name, data)).toMatchObject(answer);
      expect(mock.client.rpc).toHaveBeenCalledWith(rpc, args);
    },
  );

  it("carries no total on a bought pull, so it cannot leak a set size", async () => {
    // The one number this whole feature withholds. A bought pull is still a pull.
    withDb({
      "rpc.buy_bonus_secret_pull": { data: { ok: true, price: 150, balance: 0, pull: BONUS_PULL } },
    });
    const json = JSON.stringify(await call("buyBonusSecretPull", BUY));
    expect(json).not.toContain("total");
    expect(json).not.toContain("remaining");
    expect(json).not.toContain("participant_id");
  });

  // Every one of these is something to say on the button and none of them is
  // something a retry would fix, so a throw would be an error nobody can act on.
  // `disabled` included: the commissioner's switch is enforced in Postgres —
  // every dust RPC checks dust_enabled() before it takes a lock — so what these
  // handlers owe is passing the refusal through as something the sheet can say.
  it.each([
    ["millCardCopy", MILL, "mill_card_copy", { ok: false, reason: "last_copy" }, { ok: false, reason: "last_copy" }, true], // prettier-ignore
    ["millCardCopy", MILL, "mill_card_copy", { ok: false, reason: "disabled" }, { ok: false, reason: "disabled" }, true], // prettier-ignore
    // A missing answer is a refusal, not a payout.
    ["millCardCopy", MILL, "mill_card_copy", null, { ok: false, reason: "not_found" }, true],
    // Nothing since 20260930120000 answers too_fresh — today's pull sells the day
    // it lands — but a phone can reach a server that predates it.
    ["sellSecretCard", SELL, "sell_secret_card", { ok: false, reason: "too_fresh" }, { ok: false, reason: "too_fresh" }, true], // prettier-ignore
    ["sellSecretCard", SELL, "sell_secret_card", { ok: false, reason: "disabled" }, { ok: false, reason: "disabled" }, true], // prettier-ignore
    ["sellSecretCard", SELL, "sell_secret_card", null, { ok: false, reason: "not_found" }, true],
    ["buyBonusSecretPull", BUY, "buy_bonus_secret_pull", { ok: false, reason: "insufficient", balance: 20 }, { ok: false, reason: "insufficient", balance: 20 }, false], // prettier-ignore
    ["buyBonusSecretPull", BUY, "buy_bonus_secret_pull", { ok: false, reason: "disabled" }, { ok: false, reason: "disabled" }, false], // prettier-ignore
    ["rerollCopyEdition", REROLL, "reroll_copy_edition", { ok: false, reason: "staked" }, { ok: false, reason: "staked", balance: undefined }, true], // prettier-ignore
  ] satisfies [keyof Mod, unknown, string, object | null, object, boolean][])(
    "%s passes a refusal back as a reason rather than throwing (%#)",
    async (name, data, rpc, answer, expected, exact) => {
      withDb({ [`rpc.${rpc}`]: { data: answer } });
      const res = await call(name, data);
      // Exact where the handler shapes the answer itself, partial where it
      // passes the RPC's own fields along.
      expect(res).toEqual(exact ? expected : expect.objectContaining(expected));
    },
  );
});

describe("setDustEnabled", () => {
  const toggle = (
    enabled: boolean,
    headers: Record<string, string> = adminHeaders(signAdminToken(EVENT).token),
  ) => call("setDustEnabled", { eventId: EVENT, enabled }, headers);

  it.each([
    // The one dust call a player must never make.
    ["a member", asMe],
    [
      "an admin token for a different event",
      () => adminHeaders(signAdminToken("66666666-6666-4666-8666-666666666666").token),
    ],
  ])("refuses %s", async (_, headers) => {
    await expect(toggle(true, headers())).rejects.toThrow();
  });

  it.each([true, false])("sets the flag to %s on the event the token is for", async (enabled) => {
    withDb({ "events.update": { data: null } });
    expect(await toggle(enabled)).toEqual({ ok: true, enabled });
    const [update] = mock.callsFor("events", "update");
    expect(update.payload).toEqual({ dust_enabled: enabled });
    expect(mock.eqValue(update, "id")).toBe(EVENT);
  });
});
