// Calls that a person makes to a real owner: the same rules, an honest label, and no way to dial.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { GATE, PARTNER, PHONE, server } from "./helpers.ts";

const SAID = ["Yes", "Eighty", "Per metre, with the steel, but fitting is separate", "US dollars", "Transport is extra", "Yes"];
async function office(t: TestContext) {
  const s = await server(t, { LIVE_CALLS: "false" });
  await s.owner();
  const admin = s.as("admin-secret");
  const start = (more: object = {}, headers: Record<string, string> = admin) => s.call("POST", "relay", { business: "demo-gates", ...GATE, ...more }, headers);
  const say = (id: string, turn: number, words: string, headers: Record<string, string> = admin) => s.call("POST", `relay/${id}/answer`, { turn, words }, headers);
  return { ...s, admin, start, say };
}

test("a person-made call: honest words, no price before the yes, and its own label for ever", async (t) => {
  const s = await office(t);
  const { json: call } = await s.start();
  assert.match(call.says, /^Hello, I am calling for Dialtone/);
  assert.doesNotMatch(call.says, /automated/);
  let reply: any = call;
  for (const words of SAID) {
    reply = (await s.say(call.ticketId, reply.turn, words)).json;
    assert.equal(reply.quote, null);
  }
  assert.equal(reply.state, "awaiting_yes");
  assert.match(reply.says, /Is that right\?$/);
  reply = (await s.say(call.ticketId, reply.turn, "Yes")).json;
  assert.deepEqual([reply.state, reply.relayed, reply.simulated, reply.quote.channel], ["clear", true, false, "relayed"]);
  const seen = await s.call("GET", `tickets/${call.ticketId}`, undefined, { ...s.as(call.secret), origin: PARTNER });
  assert.deepEqual([seen.json.relayed, seen.headers.get("access-control-allow-origin")], [true, PARTNER]);
  const receipt = await s.call("GET", `receipts/${call.ticketId}`, undefined, s.as(call.secret));
  assert.equal(receipt.status, 200);
  assert.match(receipt.text, /"relayed"/);
  assert.equal(s.world.sent.length, 0, "nothing was sent to a phone or voice company");
  assert.equal(await s.count("calls"), 0);
});

test("only the admin can start or answer one, and only from Dialtone's own page", async (t) => {
  const s = await office(t);
  for (const headers of [{}, s.as("wrong"), { ...s.admin, origin: PARTNER }]) assert.equal((await s.start({}, headers as Record<string, string>)).status, 403);
  const { json: call } = await s.start();
  for (const headers of [{}, s.as(call.secret)]) assert.equal((await s.say(call.ticketId, 1, "Yes", headers as Record<string, string>)).status, 403);
  // A visitor's play ticket cannot be turned into a real owner's quote.
  const play = await s.call("POST", "play", { business: "demo-gates", ...GATE });
  assert.equal((await s.say(play.json.ticketId, 1, "Yes")).status, 404);
  const { status } = await s.call("POST", `play/${call.ticketId}/answer`, { turn: 1, words: "Yes" }, s.as(call.secret));
  assert.equal(status, 403);
});

test("consent, hours, the daily limit, one call at a time and the off switch all still count", async (t) => {
  const s = await office(t);
  const code = async (work = s.start()) => (await work).json.error?.code;
  const { json: open } = await s.start();
  assert.equal(await code(), "owner_busy");
  await s.call("POST", `relay/${open.ticketId}/answer`, { hangUp: true }, s.admin);
  assert.equal((await s.call("GET", `tickets/${open.ticketId}`, undefined, s.as(open.secret))).json.state, "no_answer");
  for (let i = 0; i < 2; i++) await s.call("POST", `relay/${(await s.start()).json.ticketId}/answer`, { hangUp: true }, s.admin);
  assert.equal(await code(), "owner_limit");
  s.world.now = new Date("2027-01-12T02:00:00Z");
  assert.equal(await code(), "outside_hours");
  s.world.now = new Date("2027-01-12T08:00:00Z");
  await s.db.query("update consents set withdrawn_at = now()");
  assert.equal(await code(), "no_consent");
  await s.db.query("update consents set withdrawn_at = null");
  await s.db.query("update businesses set is_demo = true");
  assert.equal(await code(), "demo_business");
  await s.db.query("update businesses set is_demo = false");
  await s.call("POST", "admin/stop", { all: true }, s.admin);
  assert.equal(await code(), "calls_stopped");
});

test("an owner can take a quote back, and \"stop calling me\" removes them", async (t) => {
  const s = await office(t);
  const finish = async () => {
    let reply = (await s.start()).json;
    const id = reply.ticketId;
    for (const words of [...SAID, "Yes"]) reply = (await s.say(id, reply.turn, words)).json;
    assert.equal(reply.state, "clear");
    return { id, turn: reply.turn };
  };
  const first = await finish();
  const back = (await s.say(first.id, first.turn, "No, wait, that is wrong")).json;
  assert.deepEqual([back.state, back.quote], ["withdrawn", null]);
  assert.equal((await s.call("GET", "businesses")).json.businesses.length, 1);
  const { json: second } = await s.start();
  assert.equal((await s.say(second.ticketId, 1, "Stop calling me")).json.state, "withdrawn");
  assert.equal((await s.call("GET", "businesses")).json.businesses.length, 0);
  assert.equal((await s.start()).json.error.code, "not_listed");
});

test("a repeated answer counts once, and a call left open for 20 minutes is unknown", async (t) => {
  const s = await office(t);
  const { json: call } = await s.start();
  await s.say(call.ticketId, 1, "Yes");
  assert.equal((await s.say(call.ticketId, 1, "Yes")).json.turn, 2);
  s.world.now = new Date(s.world.now.getTime() + 10 * 60_000);
  assert.equal((await s.call("GET", `tickets/${call.ticketId}`, undefined, s.as(call.secret))).json.state, "talking");
  s.world.now = new Date(s.world.now.getTime() + 11 * 60_000);
  assert.equal((await s.call("GET", `tickets/${call.ticketId}`, undefined, s.as(call.secret))).json.state, "unknown");
});

test("this code cannot reach the phone company, and no reply holds the number", async (t) => {
  const code = readFileSync(new URL("../_src/relay.ts", import.meta.url), "utf8");
  assert.doesNotMatch(code, /from "\.\/(provider|voice)\.ts"|askOwner|decryptPhone|phone_encrypted/);
  const s = await office(t);
  assert.ok(!(await s.start()).text.includes(PHONE.slice(4)));
});
