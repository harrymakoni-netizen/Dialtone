// Whole calls through the real routes, play mode, receipts and the 30-day rule.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkReceipt } from "@dialtone/quote-engine/receipt";
import { GATE, server } from "./helpers.ts";

const TO_READ_BACK = ["Yes, go ahead", "Eighty", "Per metre, with the steel, but fitting is separate", "US dollars", "No, transport is extra", "Yes"];

test("a whole call: nothing is shown until his yes, then the exact quote", async (t) => {
  const s = await server(t);
  await s.owner();
  const { json: { ticketId, secret } } = await s.ring();
  const see = async () => (await s.call("GET", `tickets/${ticketId}`, undefined, s.as(secret))).json;
  await s.status(ticketId, "ringing");
  await s.status(ticketId, "in-progress");
  const talk = s.conversation(ticketId);
  assert.match(talk.messages[1]!.content, /automated assistant calling for Demo Gates/);
  const lines: string[] = [];
  for (const words of TO_READ_BACK) {
    lines.push((await talk.say(words)).line);
    const now = await see();
    assert.deepEqual([now.quote, now.rows], [null, []], words);
    assert.doesNotMatch(JSON.stringify(now), /8000|eighty/i, "the price is not shown early");
  }
  assert.match(lines.at(-1)!, /^Let me read that back\. One sliding gate, 3 metres\. 80 US dollars per metre, which makes 240 US dollars\./);
  assert.equal((await see()).state, "awaiting_yes");
  const end = await talk.say("Yes, that's right");
  assert.match(end.line, /^Thank you\. The buyer will see this until/);
  assert.equal(end.hungUp, true);
  await s.status(ticketId, "completed", { CallDuration: "74" });
  const clear = await see();
  assert.deepEqual([clear.state, clear.quote.subtotalMinor, clear.quote.totalStatus, clear.quote.evidence.amountMinor.words], ["clear", 24000, "incomplete", "Eighty"]);
  const [call] = await s.db.query("select billed_seconds, outcome from calls");
  assert.deepEqual([call!.billed_seconds, call!.outcome], [74, "clear"]);
});

test("half a sentence sent early is replaced by the whole one", async (t) => {
  const s = await server(t);
  await s.owner();
  const { json: { ticketId, secret } } = await s.ring();
  const talk = s.conversation(ticketId);
  await talk.say("Yes");
  await talk.send([...talk.messages, { role: "user", content: "Eighty US" }]);
  assert.match((await talk.say("Eighty US... no, ninety US, per metre, everything included")).line, /seven days/);
  await talk.say("Yes");
  await talk.say("Yes");
  assert.equal((await s.call("GET", `tickets/${ticketId}`, undefined, s.as(secret))).json.quote.amountMinor, 9000);
  assert.equal(await s.count("answers"), Number((await s.db.query("select count(distinct position) as n from answers"))[0]!.n));
});

test("a yes over half a read-back does not count, and silence is not an answer", async (t) => {
  const s = await server(t);
  await s.owner();
  const { json: { ticketId, secret } } = await s.ring();
  const talk = s.conversation(ticketId);
  for (const words of TO_READ_BACK) await talk.say(words);
  const whole = talk.messages.at(-1)!.content;
  talk.messages.at(-1)!.content = whole.slice(0, 40);
  const again = await talk.say("Yes");
  assert.equal(again.line, whole, "it is read again");
  const silent = await talk.send([...talk.messages, { role: "user", content: "..." }]);
  assert.equal(silent.line, whole);
  const state = async () => (await s.call("GET", `tickets/${ticketId}`, undefined, s.as(secret))).json.state;
  assert.equal(await state(), "awaiting_yes");
  await talk.say("Yes");
  assert.equal(await state(), "clear");
});

test("he takes the quote back before hanging up", async (t) => {
  const s = await server(t);
  await s.owner();
  const { json: { ticketId, secret } } = await s.ring();
  const talk = s.conversation(ticketId);
  for (const words of [...TO_READ_BACK, "Yes"]) await talk.say(words);
  const { line, hungUp } = await talk.say("No wait, ninety");
  assert.deepEqual([line, hungUp], ["I have cancelled that quote. The buyer will not see it. Goodbye.", true]);
  assert.equal((await s.call("GET", `tickets/${ticketId}`, undefined, s.as(secret))).json.quote, null);
  assert.equal((await s.call("GET", "businesses")).json.businesses.length, 1, "he is still listed");
});

test("the call drops before the yes: unknown, and no price", async (t) => {
  const s = await server(t);
  await s.owner();
  const { json: { ticketId, secret } } = await s.ring();
  const talk = s.conversation(ticketId);
  for (const words of TO_READ_BACK) await talk.say(words);
  await s.status(ticketId, "completed", { CallDuration: "60" });
  const { json } = await s.call("GET", `tickets/${ticketId}`, undefined, s.as(secret));
  assert.deepEqual([json.state, json.quote], ["unknown", null]);
});

for (const when of [0, 1, 4, 7]) {
  test(`"stop calling me" after ${when} answers takes the owner off Dialtone`, async (t) => {
    const s = await server(t);
    await s.owner();
    const { json: { ticketId, secret } } = await s.ring();
    const talk = s.conversation(ticketId);
    for (const words of [...TO_READ_BACK, "Yes"].slice(0, when)) await talk.say(words);
    const { line, hungUp } = await talk.say("Stop calling me");
    assert.deepEqual([line, hungUp], ["Understood. We will not call you again. Goodbye.", true]);
    assert.equal((await s.call("GET", `tickets/${ticketId}`, undefined, s.as(secret))).json.state, "withdrawn");
    assert.deepEqual((await s.call("GET", "businesses")).json.businesses, []);
    assert.equal((await s.ring()).json.error.code, "not_listed");
    assert.equal((await s.db.query("select 1 from consents where withdrawn_at is null")).length, 0);
  });
}

test("the voice route needs its secret", async (t) => {
  const s = await server(t);
  assert.equal((await s.call("POST", "voice/answer/chat/completions", { messages: [] })).status, 403);
  assert.equal((await s.call("POST", "voice/answer", { messages: [] }, s.as("wrong"))).status, 403);
});

test("a new price for the same job replaces the old quote", async (t) => {
  const s = await server(t);
  await s.owner();
  const who = await s.browser();
  const quote = async () => {
    const { json: { token } } = await s.call("POST", "session", {}, { cookie: who.cookie });
    const { json } = await s.ring({}, { cookie: who.cookie, "x-dialtone-token": token });
    const talk = s.conversation(json.ticketId);
    for (const words of [...TO_READ_BACK, "Yes"]) await talk.say(words);
    await s.status(json.ticketId, "completed");
    return async () => (await s.call("GET", `tickets/${json.ticketId}`, undefined, s.as(json.secret))).json;
  };
  const [first, second] = [await quote(), await quote()];
  assert.equal((await first()).state, "replaced");
  assert.equal((await first()).quote, null);
  assert.ok((await second()).quote.replaces);
});

test("the receipt, the decision and the last day", async (t) => {
  const s = await server(t);
  await s.owner();
  const who = await s.browser();
  const { json: { ticketId, secret } } = await s.ring({}, who);
  assert.equal((await s.call("GET", `receipts/${ticketId}`, undefined, s.as(secret))).status, 409);
  const talk = s.conversation(ticketId);
  for (const words of [...TO_READ_BACK, "Yes"]) await talk.say(words);

  const receipt = (await s.call("GET", `receipts/${ticketId}`, undefined, s.as(secret))).json;
  const { keyId, publicKey } = (await s.call("GET", "receipts/key")).json;
  assert.equal(publicKey.d, undefined);
  const key = await crypto.subtle.importKey("jwk", publicKey, { name: "ECDSA", namedCurve: "P-256" }, true, ["verify"]);
  assert.equal(receipt.keyId, keyId);
  assert.equal(await checkReceipt(receipt, key), true);
  assert.equal(await checkReceipt({ ...receipt, quote: { ...receipt.quote, amountMinor: 8001 } }, key), false);
  assert.doesNotMatch(JSON.stringify(receipt), /evidence|eighty/i);

  const decide = (decision: string, headers: Record<string, string>) => s.call("POST", `tickets/${ticketId}/decision`, { decision }, { ...s.as(secret), ...headers });
  assert.equal((await decide("interested", {})).status, 403, "another browser");
  assert.equal((await decide("buy", who)).status, 400);
  assert.equal((await decide("interested", who)).json.decision, "interested");

  s.world.now = new Date("2027-01-18T21:59:58Z");
  assert.equal((await s.call("GET", `tickets/${ticketId}`, undefined, s.as(secret))).json.state, "clear");
  s.world.now = new Date("2027-01-18T22:00:00Z");
  const late = (await s.call("GET", `tickets/${ticketId}`, undefined, s.as(secret))).json;
  assert.deepEqual([late.state, late.quote], ["expired", null]);
  assert.equal((await decide("declined", who)).status, 409);
});

test("the owner's words are deleted after 30 days", async (t) => {
  const s = await server(t);
  await s.owner();
  const talk = s.conversation((await s.ring()).json.ticketId);
  for (const words of [...TO_READ_BACK, "Yes"]) await talk.say(words);
  const clean = () => s.call("GET", "admin/clean", undefined, s.as("cron-secret"));
  s.world.now = new Date("2027-02-09T08:00:00Z");
  await clean();
  assert.ok(await s.count("answers") > 0);
  s.world.now = new Date("2027-02-10T08:00:01Z");
  await clean();
  assert.equal(await s.count("answers"), 0);
  assert.deepEqual((await s.db.query("select evidence, amount_minor from quotes")).map((q) => [q.evidence, Number(q.amount_minor)]), [[{}, 8000]]);
  assert.equal((await s.call("GET", "admin/clean")).status, 403);
});

test("play the owner: the same call, typed, with calling switched off", async (t) => {
  const s = await server(t, { LIVE_CALLS: "false" });
  await s.owner();
  const begun = await s.call("POST", "play", { business: "demo-gates", ...GATE });
  const headers = { cookie: begun.headers.get("set-cookie")!.split(";")[0]!, ...s.as(begun.json.secret) };
  const answer = (body: object, h: Record<string, string> = headers) => s.call("POST", `play/${begun.json.ticketId}/answer`, body, h);
  assert.deepEqual([begun.json.simulated, begun.json.state], [true, "ringing"]);
  assert.match(begun.json.says, /Is now a good time/);
  assert.equal((await answer({ turn: 1, words: "Yes" }, s.as(begun.json.secret))).status, 403, "another browser");
  let turn = 1;
  let last;
  for (const words of [...TO_READ_BACK, "Yes"]) {
    last = (await answer({ turn, words })).json;
    await answer({ turn, words }); // a double click
    assert.equal(last.turn, ++turn);
  }
  assert.deepEqual([last.state, last.ended, last.quote.channel, last.quote.subtotalMinor], ["clear", true, "simulated", 24000]);
  assert.deepEqual([s.world.sent.length, await s.count("calls")], [0, 0]);

  const stop = await s.call("POST", "play", { business: "demo-gates", ...GATE }, headers);
  const reply = await s.call("POST", `play/${stop.json.ticketId}/answer`, { turn: 1, words: "Stop calling me" }, { ...headers, ...s.as(stop.json.secret) });
  assert.equal(reply.json.state, "withdrawn");
  assert.equal((await s.call("GET", "businesses")).json.businesses.length, 1, "a pretend owner cannot remove a real one");
});

test("play mode cannot reach the calling code", () => {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, next] of readFileSync(new URL(`../_src/${file}`, import.meta.url), "utf8").matchAll(/from "\.\/([\w-]+\.ts)"/g)) visit(next!);
  };
  visit("play.ts");
  assert.deepEqual([...seen].filter((file) => ["provider.ts", "tickets.ts", "voice.ts", "app.ts", "live.ts"].includes(file)), []);
  assert.ok(seen.size > 3);
});
