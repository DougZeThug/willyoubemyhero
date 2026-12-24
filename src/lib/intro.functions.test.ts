// Introductions from the server's side: who may send one, and which tickets a screen may believe.
// Real admin tokens and real ticket signatures throughout; only the database and Realtime are fake.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseMock, type SupabaseResult } from "@/test/supabase-mock";
import { adminHeaders, callServerFn, memberHeaders } from "@/test/server-fn";
import { introduceAthlete, openIntroduction } from "./intro.functions";
import { signIntroTicket } from "./intro-ticket.server";
import { INTRO_EVENT, introTopic, parseIntroTicket } from "./introductions";
import { hmac, signAccountAdminToken, signAdminToken, signMemberToken } from "./session.server";

let mock = createSupabaseMock();
vi.mock("@supabase/supabase-js", () => ({ createClient: () => mock.client }));

const EVENT_ID = "00000000-0000-4000-8000-0000000000ff";
const OTHER_EVENT = "00000000-0000-4000-8000-0000000000ee";
const ALICE = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const NOW = Date.parse("2026-08-20T18:00:00.000Z");

const row = (id: string, participation_status: string) => ({ id, participation_status });
const roster = (answer: SupabaseResult) => {
  mock = createSupabaseMock({ "event_participants.select": answer });
};

/** Everything sent to Realtime, as the message it carried. */
let sent: { topic: string; event: string; payload: { ticket: string }; private: boolean }[] = [];
function realtimeAnswers(status: number | "nothing") {
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init: RequestInit) => {
      if (status === "nothing") return Promise.reject(new Error("network down"));
      sent.push(...JSON.parse(String(init.body)).messages);
      return Promise.resolve(new Response(null, { status }));
    }),
  );
}

const asAdmin = (eventId = EVENT_ID) => adminHeaders(signAdminToken(eventId).token);
const introduce = (headers: Record<string, string> = asAdmin(), eventParticipantId = ALICE) =>
  callServerFn(introduceAthlete, { data: { eventId: EVENT_ID, eventParticipantId }, headers });
const open = (ticket: string, eventId = EVENT_ID) =>
  callServerFn(openIntroduction, { data: { eventId, ticket } });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  roster({ data: [row(ALICE, "queued"), row(BOB, "finished")] });
  realtimeAnswers(202);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("introduceAthlete", () => {
  it.each<[string, Record<string, string>]>([
    ["no token", {}],
    ["a member token", memberHeaders(signMemberToken(ALICE).token)],
    ["an admin of another event", asAdmin(OTHER_EVENT)],
    ["a tampered admin token", adminHeaders(`${signAdminToken(EVENT_ID).token}x`)],
  ])("AC 1: throws for %s, and reads and broadcasts nothing", async (_label, headers) => {
    await expect(introduce(headers)).rejects.toThrow("Admin PIN required");
    expect(mock.calls).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends one signed ticket to this event's own topic, and nothing about the athlete beside it", async () => {
    await expect(introduce()).resolves.toEqual({ ok: true });
    expect(sent).toEqual([
      {
        topic: introTopic(EVENT_ID),
        event: INTRO_EVENT,
        payload: { ticket: signIntroTicket(EVENT_ID, ALICE) },
        private: false,
      },
    ]);
    const [read] = mock.callsFor("event_participants", "select");
    expect(mock.eqValue(read, "event_id")).toBe(EVENT_ID);
  });

  it.each([
    ["an athlete of another event", [row(BOB, "queued")], "not_in_event"],
    ["a scratched athlete", [row(ALICE, "scratched")], "out_of_field"],
    ["a disqualified athlete", [row(ALICE, "dq")], "out_of_field"],
    ["anybody on the clock", [row(ALICE, "queued"), row(BOB, "running")], "on_clock"],
    ["the athlete being on the clock already", [row(ALICE, "running")], "on_clock"],
  ])("AC 2: refuses %s and broadcasts nothing", async (_label, data, reason) => {
    roster({ data });
    await expect(introduce()).resolves.toEqual({ ok: false, reason });
    expect(sent).toHaveLength(0);
  });

  it("refuses when the roster cannot be read, rather than taking it for nobody running", async () => {
    roster({ error: { message: "db unavailable" } });
    await expect(introduce()).resolves.toEqual({ ok: false, reason: "unread" });
    expect(sent).toHaveLength(0);
  });

  it.each([500, "nothing"] as const)("says so when Realtime answers %s", async (status) => {
    realtimeAnswers(status);
    await expect(introduce()).resolves.toEqual({ ok: false, reason: "not_sent" });
  });

  it("writes nothing to the database", async () => {
    await introduce();
    expect(mock.calls.map((call) => call.op)).toEqual(["select"]);
  });
});

describe("openIntroduction", () => {
  it("opens the ticket an admin's press sent, for a screen with no token at all", async () => {
    await introduce();
    await expect(open(sent[0].payload.ticket)).resolves.toEqual({
      ok: true,
      eventParticipantId: ALICE,
      at: NOW,
    });
    expect(mock.calls.every((call) => call.op === "select")).toBe(true);
  });

  const good = () => signIntroTicket(EVENT_ID, ALICE);
  const sigOf = (ticket: string) => ticket.split(".")[2];
  it.each([
    ["with a made-up signature", () => `${ALICE}.${NOW}.${"A".repeat(43)}`],
    [
      "signed with another secret",
      () => `${ALICE}.${NOW}.${hmac(`intro:v1:${EVENT_ID}:${ALICE}:${NOW}`, "guess")}`,
    ],
    ["altered to another athlete", () => `${BOB}.${NOW}.${sigOf(good())}`],
    ["altered to a later time", () => `${ALICE}.${NOW + 1}.${sigOf(good())}`],
    ["signed for another event", () => signIntroTicket(OTHER_EVENT, ALICE)],
    [
      "with the last letter of its signature changed",
      () => good().replace(/.$/, (c) => (c === "A" ? "B" : "A")),
    ],
    ["that is really an admin token", () => signAdminToken(EVENT_ID).token],
    ["that is really an account's admin token", () => signAccountAdminToken(ALICE, EVENT_ID).token],
    ["with something on the end", () => `${good()}.x`],
    ["that is empty", () => ""],
  ])("AC 3: refuses a ticket %s, without a database read", async (_label, make) => {
    await expect(open(make())).resolves.toEqual({ ok: false });
    expect(mock.calls).toHaveLength(0);
  });

  it.each([
    [20_000, true],
    [20_001, false],
    [-2_000, true],
    [-2_001, false],
  ])("AC 3: a ticket %i ms old on the server's clock: opens is %s", async (age, opens) => {
    const ticket = good();
    vi.setSystemTime(NOW + age);
    await expect(open(ticket)).resolves.toMatchObject({ ok: opens });
  });

  it.each([
    ["somebody has gone on the clock", { data: [row(ALICE, "queued"), row(BOB, "running")] }],
    ["the roster cannot be read", { error: { message: "db unavailable" } }],
    ["the athlete was scratched meanwhile", { data: [row(ALICE, "scratched")] }],
    ["the athlete was taken off the roster", { data: [] }],
  ])("AC 3: refuses a genuine ticket when %s", async (_label, answer) => {
    const ticket = good();
    roster(answer);
    await expect(open(ticket)).resolves.toEqual({ ok: false });
  });

  it("refuses every ticket on a server with no secret", async () => {
    const ticket = good();
    vi.stubEnv("SESSION_SECRET", "");
    await expect(open(ticket)).resolves.toEqual({ ok: false });
    vi.unstubAllEnvs();
  });
});

describe("the ticket's shape", () => {
  it("is one the screens recognise", () => {
    const ticket = signIntroTicket(EVENT_ID, ALICE);
    expect(parseIntroTicket(ticket)).toMatchObject({ eventParticipantId: ALICE, at: NOW });
  });
});

it("AC 17: every new server function has its key in the e2e DEFAULT_RESPONSES", () => {
  // Read as text: importing the fixtures would pull Playwright into this suite.
  const fixtures = readFileSync("e2e/fixtures.ts", "utf8");
  const defaults = fixtures.slice(fixtures.indexOf("export const DEFAULT_RESPONSES"));
  for (const name of ["introduceAthlete", "openIntroduction", "uploadCardIntro"]) {
    expect(defaults).toMatch(new RegExp(`^  ${name}:`, "m"));
  }
});
