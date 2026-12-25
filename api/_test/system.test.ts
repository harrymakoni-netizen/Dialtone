// Section 11, "System tests", and the rules of sections 7 to 9.

import assert from "node:assert/strict";
import test from "node:test";
import { GATE, PARTNER, PHONE, server, SITE, TEST_PHONE } from "./helpers.ts";

test("two identical requests at once ring once", async (t) => {
  const s = await server(t);
  await s.owner();
  const who = await s.browser();
  const replies = await Promise.all([1, 2, 3, 4].map(() => s.ring({}, who)));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409, 409, 409]);
  assert.equal(s.world.calls, 1);
  assert.deepEqual([await s.count("tickets"), await s.count("calls")], [1, 1]);
  await assert.rejects(s.db.query("insert into calls (ticket_id, started_at) select ticket_id, now() from calls"), /unique|duplicate/i);
});

test("many buyers at once cannot ring one owner twice, or pass the daily limit", async (t) => {
  const s = await server(t);
  await s.owner();
  const browsers = await Promise.all(Array.from({ length: 6 }, () => s.browser()));
  const replies = await Promise.all(browsers.map((who) => s.ring({}, who)));
  assert.equal(replies.filter((r) => r.status === 200).length, 1);
  assert.equal(replies.filter((r) => r.json.error?.code === "owner_busy").length, 5);
  assert.equal(s.world.calls, 1);
});

test("a repeated webhook changes nothing", async (t) => {
  const s = await server(t);
  await s.owner();
  const { json: { ticketId, secret } } = await s.ring();
  for (let i = 0; i < 3; i++) assert.equal((await s.status(ticketId, "ringing")).status, 204);
  assert.equal((await s.call("GET", `tickets/${ticketId}`, undefined, s.as(secret))).json.state, "ringing");
  for (let i = 0; i < 3; i++) await s.status(ticketId, "busy", { CallDuration: "0" });
  assert.equal((await s.call("GET", `tickets/${ticketId}`, undefined, s.as(secret))).json.state, "no_answer");
  const events = await s.db.query("select type from events where ticket_id = $1 order by id", [ticketId]);
  assert.deepEqual(events.map((e) => e.type), ["requested", "placing", "call_ringing", "ringing", "call_not_answered", "no_answer"]);
});

test("webhooks out of order never move a ticket backwards", async (t) => {
  const s = await server(t);
  await s.owner();
  const { json: { ticketId, secret } } = await s.ring();
  const state = async () => (await s.call("GET", `tickets/${ticketId}`, undefined, s.as(secret))).json.state;
  await s.status(ticketId, "completed", { CallDuration: "12" });
  assert.equal(await state(), "unknown");
  await s.status(ticketId, "ringing");
  await s.status(ticketId, "in-progress");
  assert.equal(await state(), "unknown");
  await s.status(ticketId, "no-answer");
  assert.equal(await state(), "no_answer", "a late signed update settles it");
});

test("an unsigned, wrongly signed or misdirected update is refused", async (t) => {
  const s = await server(t);
  await s.owner();
  const { json: { ticketId, secret } } = await s.ring();
  const forged = await s.call("POST", `voice/status?ticket=${ticketId}`, "CallStatus=busy&CallSid=CA1", { "x-twilio-signature": "AAAA" });
  assert.equal(forged.status, 403);
  assert.equal((await s.call("POST", `voice/status?ticket=${ticketId}`, "CallStatus=busy&CallSid=CA1")).status, 403);
  await s.status(ticketId, "busy", { CallSid: "CA_another_call" });
  assert.equal((await s.call("GET", `tickets/${ticketId}`, undefined, s.as(secret))).json.state, "placing");
});

for (const way of ["timeout", "error", "refused"] as const) {
  test(`the phone provider's reply is a ${way}: unknown, and never dialled again`, async (t) => {
    const s = await server(t);
    await s.owner();
    s.world.way = way;
    const who = await s.browser();
    const { status, json } = await s.ring({}, who);
    assert.deepEqual([status, json.state, json.quote], [200, "unknown", null]);
    s.world.way = "ok";
    assert.equal((await s.ring({}, who)).json.error.code, "already_sent");
    await s.call("GET", `tickets/${json.ticketId}`, undefined, s.as(json.secret));
    assert.equal(s.world.calls, 1);
    const late = await s.conversation(json.ticketId).say("Yes");
    assert.deepEqual(late, { status: 200, line: "Sorry, this request has already ended. Goodbye.", hungUp: true });
  });
}

test("a wrong ticket secret shows nothing", async (t) => {
  const s = await server(t);
  await s.owner();
  const { json: { ticketId, secret } } = await s.ring();
  const wrong = [undefined, s.as("wrong"), s.as(secret.slice(0, -1)), { authorization: secret }];
  for (const headers of wrong) {
    for (const path of [`tickets/${ticketId}`, `receipts/${ticketId}`]) {
      const reply = await s.call("GET", path, undefined, headers);
      assert.equal(reply.status, 404);
      assert.doesNotMatch(reply.text, /gate|state/i);
    }
  }
  const [saved] = await s.db.query("select secret_hash from tickets");
  assert.notEqual(saved!.secret_hash, secret);
  assert.equal(Buffer.from(secret, "base64url").length, 16, "128 bits");
});

test("outside the owner's hours no phone rings", async (t) => {
  const s = await server(t);
  await s.owner();
  for (const time of ["2027-01-11T05:59:59Z", "2027-01-11T15:00:00Z", "2027-01-16T08:00:00Z"]) { // 07:59 and 17:00 on Monday, and Saturday
    s.world.now = new Date(time);
    assert.equal((await s.ring()).json.error.code, "outside_hours", time);
  }
  assert.deepEqual([s.world.calls, await s.count("tickets")], [0, 0]);
  s.world.now = new Date("2027-01-11T06:00:00Z");
  assert.equal((await s.ring()).status, 200);
});

test("3 calls a day for one owner, 15 for everyone, 1 open request for one buyer", async (t) => {
  const s = await server(t);
  await s.owner();
  for (let i = 0; i < 3; i++) await s.status((await s.ring()).json.ticketId, "busy");
  assert.equal((await s.ring()).json.error.code, "owner_limit");
  for (let i = 1; i <= 4; i++) {
    await s.owner(`demo-gates-${i}`);
    for (let n = 0; n < 3; n++) await s.status((await s.ring({ business: `demo-gates-${i}` })).json.ticketId, "busy");
  }
  await s.owner("demo-gates-5");
  assert.equal((await s.ring({ business: "demo-gates-5" })).json.error.code, "daily_limit");
  assert.equal(s.world.calls, 15);
  s.world.now = new Date("2027-01-12T08:00:00Z");
  const who = await s.browser();
  assert.equal((await s.ring({}, who)).status, 200);
  const again = await s.call("POST", "session", {}, { cookie: who.cookie });
  assert.equal((await s.ring({ business: "demo-gates-1" }, { cookie: who.cookie, "x-dialtone-token": again.json.token })).json.error.code, "one_at_a_time");
});

test("LIVE_CALLS=false: no ticket, no call, whatever the setting looks like", async (t) => {
  for (const value of ["false", "", "TRUE", "1", "yes"]) {
    const s = await server(t, { LIVE_CALLS: value });
    await s.owner();
    assert.equal((await s.ring()).json.error.code, "calls_off");
    assert.equal((await s.ring({ business: "test-phone" }, { ...await s.browser(), ...s.as("admin-secret") })).json.error.code, "calls_off");
    assert.deepEqual([s.world.sent.length, await s.count("tickets"), await s.count("calls")], [0, 0, 0]);
  }
});

test("the off switch and withdrawing a business", async (t) => {
  const s = await server(t);
  await s.owner();
  assert.equal((await s.call("POST", "admin/stop", { all: true }, s.as("wrong"))).status, 403);
  await s.call("POST", "admin/stop", { all: true }, s.as("admin-secret"));
  assert.equal((await s.ring()).json.error.code, "calls_stopped");
  await s.call("POST", "admin/stop", { all: false }, s.as("admin-secret"));
  await s.call("POST", "admin/stop", { slug: "demo-gates" }, s.as("admin-secret"));
  assert.equal((await s.ring()).json.error.code, "not_listed");
  assert.deepEqual((await s.call("GET", "businesses")).json.businesses, []);
  assert.equal((await s.call("POST", "admin/businesses", { action: "publish", slug: "demo-gates", ownerSawPage: true }, s.as("admin-secret"))).status, 409, "needs a new consent");
  assert.equal(s.world.calls, 0);
});

test("consent: nobody is rung before their code, their yes and their page", async (t) => {
  const s = await server(t);
  const admin = (body: object) => s.call("POST", "admin/businesses", { slug: "new-one", ...body }, s.as("admin-secret"));
  const add = { action: "add", name: "New One", trade: "Tailor", area: "Glen View", services: [], phone: PHONE, callHours: { days: [1], start: "08:00", end: "17:00" } };
  assert.equal((await s.call("POST", "admin/businesses", { slug: "new-one", ...add })).status, 403);
  const { code } = (await admin(add)).json;
  const publish = { action: "publish", ownerSawPage: true };
  assert.equal((await admin(publish)).json.error.code, "not_verified");
  assert.equal((await admin({ action: "verify", code: "000000", consentVersion: 1, agreed: true, method: "in person" })).json.error.code, "wrong_code");
  assert.equal((await admin({ action: "verify", code, consentVersion: 1, agreed: false, method: "in person" })).json.error.code, "no_consent");
  assert.equal((await admin({ action: "verify", code, consentVersion: 1, agreed: true, method: "in person", alsoAgreed: ["study"] })).json.state, "verified");
  assert.equal((await s.ring({ business: "new-one" })).json.error.code, "not_listed");
  assert.equal((await admin({ action: "publish" })).json.error.code, "owner_must_see");
  assert.equal((await admin(publish)).json.state, "listed");
  assert.equal((await s.ring({ business: "new-one" })).status, 200);
});

test("a call cannot start from a GET, another site, an old page or a stranger", async (t) => {
  const s = await server(t);
  await s.owner();
  const who = await s.browser();
  assert.equal((await s.call("GET", "tickets", undefined, who)).status, 405);
  assert.equal((await s.ring({}, { ...who, origin: PARTNER })).json.error.code, "wrong_page");
  assert.equal((await s.ring({}, { cookie: who.cookie })).json.error.code, "bad_session");
  assert.equal((await s.ring({}, { ...await s.browser(), cookie: who.cookie })).json.error.code, "bad_session", "another browser's token");
  assert.equal((await s.ring({ callerOrigin: "https://stranger.example" }, who)).json.error.code, "not_a_partner");
  assert.equal((await s.ring({ item: "Call 0700 000 001" }, who)).json.error.code, "bad_job");
  assert.equal((await s.ring({ business: "test-phone" }, who)).status, 403);
  s.world.now = new Date(s.world.now.getTime() + 16 * 60_000);
  assert.equal((await s.ring({}, who)).json.error.code, "bad_session", "too old");
  assert.equal(s.world.calls, 0);
  assert.equal((await s.ring({ callerOrigin: PARTNER })).status, 200);
});

test("no reply, error or log ever holds a phone number or a key", async (t) => {
  const logged: string[] = [];
  for (const name of ["log", "error", "warn"] as const) t.mock.method(console, name, (...args: unknown[]) => void logged.push(args.join(" ")));
  const s = await server(t);
  await s.owner();
  s.world.way = "refused";
  const failed = await s.ring();
  s.world.way = "ok";
  const ok = await s.ring();
  await s.conversation(ok.json.ticketId).say(`Yes, my number is ${PHONE}`);
  const seen = [failed.text, ok.text, ...logged, ...await Promise.all(["businesses", "businesses/demo-gates", `tickets/${ok.json.ticketId}`]
    .map(async (path) => (await s.call("GET", path, undefined, s.as(ok.json.secret))).text))].join("\n");
  assert.doesNotMatch(seen, /2637\d+|admin-secret|eleven-key|twilio-token|voice-secret/);
  const [contact] = await s.db.query("select phone_encrypted from owner_contacts");
  assert.doesNotMatch(contact!.phone_encrypted + Buffer.from(contact!.phone_encrypted, "base64").toString("latin1"), /700000001/);
  const words = await s.db.query("select words from answers");
  assert.doesNotMatch(JSON.stringify(words), /700000001/);
});

test("what is sent to dial: one number, no recording, three minutes at most", async (t) => {
  const s = await server(t);
  const reply = await s.ring({ business: "test-phone" }, { ...await s.browser(), ...s.as("admin-secret") });
  assert.equal(reply.status, 200);
  assert.doesNotMatch(reply.text, /2637/);
  const form = new URLSearchParams(s.world.sent[1]!.body);
  assert.deepEqual([form.get("To"), form.get("Record"), form.get("TimeLimit"), form.get("Timeout")], [TEST_PHONE, "false", "180", "25"]);
  assert.equal(form.get("StatusCallback"), `${SITE}/api/voice/status?ticket=${reply.json.ticketId}`);
  assert.equal(JSON.parse(s.world.sent[0]!.body).conversation_initiation_client_data.dynamic_variables.secret__ticket, reply.json.ticketId);
});

test("a call that never sends an ending becomes unknown", async (t) => {
  const s = await server(t);
  await s.owner();
  const { json } = await s.ring();
  s.world.now = new Date(s.world.now.getTime() + 6 * 60_000);
  assert.equal((await s.call("GET", `tickets/${json.ticketId}`, undefined, s.as(json.secret))).json.state, "unknown");
  assert.equal(s.world.calls, 1);
});

test("who may read a ticket from another site", async (t) => {
  const s = await server(t);
  await s.owner();
  const { json } = await s.ring();
  const from = (origin: string) => s.call("GET", `tickets/${json.ticketId}`, undefined, { ...s.as(json.secret), origin });
  assert.equal((await from(PARTNER)).headers.get("access-control-allow-origin"), PARTNER);
  assert.equal((await from("https://stranger.example")).headers.get("access-control-allow-origin"), null);
  assert.equal((await s.call("OPTIONS", `tickets/${json.ticketId}`, undefined, { origin: PARTNER })).headers.get("access-control-allow-headers"), "authorization");
  assert.equal((await s.call("GET", "businesses", undefined, { origin: "https://stranger.example" })).headers.get("access-control-allow-origin"), "*");
  assert.equal((await s.call("OPTIONS", "tickets", undefined, { origin: PARTNER })).headers.get("access-control-allow-origin"), null);
  assert.equal(GATE.quantity, 1);
});
