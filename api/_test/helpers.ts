// A whole Dialtone server with a throwaway database and a pretend phone company. Every number is invented.
// Set TEST_DATABASE_URL to use a real Postgres server, which also tests requests that truly overlap.

import { PGlite } from "@electric-sql/pglite";
import { createHmac, generateKeyPairSync, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { makeApp } from "../_src/app.ts";
import { connect, type Db, type Query } from "../_src/db.ts";
import { provider } from "../_src/provider.ts";
import { readSettings } from "../_src/settings.ts";

const schema = readdirSync(new URL("../../db/", import.meta.url)).filter((f) => f.match(/^\d+_.*\.sql$/)).sort()
  .map((f) => readFileSync(new URL(`../../db/${f}`, import.meta.url), "utf8")).join("\n");

async function testDb(): Promise<Db & { end: () => Promise<void> }> {
  const url = process.env.TEST_DATABASE_URL;
  if (url) {
    const name = `t_${randomBytes(6).toString("hex")}`;
    const db = connect(`${url}?options=-c%20search_path%3D${name}`);
    await db.query(`create schema ${name}`);
    await db.query(schema);
    return { ...db, async end() { await db.query(`drop schema ${name} cascade`); await db.end(); } };
  }
  const lite = new PGlite();
  await lite.exec(schema);
  return {
    query: async (sql, values) => (await lite.query(sql, values)).rows as Record<string, unknown>[],
    tx: (work) => lite.transaction((t) => work((async (sql, values) => (await t.query(sql, values)).rows) as Query)),
    end: () => lite.close(),
  };
}

export const SITE = "https://dialtone.example";
export const PARTNER = "https://homefix.example";
export const PHONE = "+263700000001";
export const TEST_PHONE = "+263700000002";
export const GATE = { item: "Sliding gate", lengthMm: 3000, quantity: 1 };
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });

export type Sent = { url: string; headers: Headers; body: string };
type Way = "ok" | "timeout" | "error" | "refused";

export async function server(t: TestContext, env: Record<string, string> = {}) {
  const db = await testDb();
  t.after(() => db.end());
  const world = { now: new Date("2027-01-11T08:00:00Z"), way: "ok" as Way, sent: [] as Sent[], calls: 0 }; // Monday, 10:00 in Harare
  const settings = readSettings({
    LIVE_CALLS: "true", PUBLIC_URL: SITE, PARTNER_ORIGINS: PARTNER, TEST_PHONE,
    ADMIN_SECRET: "admin-secret", VOICE_SECRET: "voice-secret", SESSION_KEY: "session-key", CRON_SECRET: "cron-secret",
    PHONE_KEY: Buffer.alloc(32, 7).toString("base64"), RECEIPT_KEY: JSON.stringify(privateKey.export({ format: "jwk" })),
    TWILIO_ACCOUNT_SID: "AC_test", TWILIO_AUTH_TOKEN: "twilio-token", TWILIO_FROM_NUMBER: "+263700000009",
    ELEVENLABS_API_KEY: "eleven-key", ELEVENLABS_AGENT_ID: "agent_test", ...env,
  });
  const phoneCompany = (async (url: string | URL, init: RequestInit) => {
    world.sent.push({ url: String(url), headers: new Headers(init.headers), body: String(init.body) });
    if (String(url).includes("elevenlabs")) return new Response("<Response><Connect/></Response>", { headers: { "content-type": "application/xml" } });
    world.calls++;
    if (world.way === "timeout") throw new DOMException("The operation timed out", "TimeoutError");
    if (world.way === "error") return new Response("oops", { status: 502 });
    if (world.way === "refused") return Response.json({ message: `cannot call ${PHONE}` }, { status: 400 });
    return Response.json({ sid: `CA${world.calls}` }, { status: 201 });
  }) as typeof fetch;
  const app = makeApp({ db, settings, provider: provider(settings, phoneCompany), now: () => world.now });

  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const response = await app(new Request(`${SITE}/api/${path}`, {
      method, headers: { origin: SITE, ...headers }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }));
    const text = await response.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, headers: response.headers, text, json };
  }
  const as = (secret: string) => ({ authorization: `Bearer ${secret}` });

  /** A new browser: its cookie and a one-use token. */
  async function browser() {
    const { headers, json } = await call("POST", "session", {});
    const cookie = headers.get("set-cookie")!.split(";")[0]!;
    return { cookie, "x-dialtone-token": json.token as string };
  }
  const owner = async (slug = "demo-gates", more: Record<string, unknown> = {}) => {
    const added = await call("POST", "admin/businesses", {
      action: "add", slug, name: "Demo Gates", trade: "Welder", area: "Mbare", services: ["Gates"], phone: PHONE,
      callHours: { days: [1, 2, 3, 4, 5], start: "08:00", end: "17:00" }, ...more,
    }, as("admin-secret"));
    await call("POST", "admin/businesses", { action: "verify", slug, code: added.json.code, consentVersion: 1, agreed: true, method: "in person" }, as("admin-secret"));
    return call("POST", "admin/businesses", { action: "publish", slug, ownerSawPage: true }, as("admin-secret"));
  };
  const ring = async (more: Record<string, unknown> = {}, who?: Record<string, string>) =>
    call("POST", "tickets", { business: "demo-gates", ...GATE, ...more }, who ?? await browser());

  /** A signed update from the pretend Twilio. */
  const status = (ticketId: string, CallStatus: string, more: Record<string, string> = {}) => {
    const fields: Record<string, string> = { CallSid: `CA${world.calls}`, CallStatus, To: PHONE, ...more };
    const url = `${SITE}/api/voice/status?ticket=${ticketId}`;
    const signed = url + Object.keys(fields).sort().map((k) => k + fields[k]).join("");
    return call("POST", `voice/status?ticket=${ticketId}`, new URLSearchParams(fields).toString(), {
      "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": createHmac("sha1", "twilio-token").update(signed).digest("base64"),
    });
  };

  /** Talks to the voice route the way ElevenLabs does, sending the whole conversation each time. */
  function conversation(ticketId: string) {
    const opening = JSON.parse(world.sent.find((s) => s.url.includes("elevenlabs"))!.body).conversation_initiation_client_data.dynamic_variables.opening;
    const messages: { role: string; content: string }[] = [{ role: "system", content: "x" }, { role: "assistant", content: opening }];
    const send = async (list = messages) => {
      const { status, text } = await call("POST", "voice/answer/chat/completions", {
        messages: list, stream: true, tools: [{ type: "function", function: { name: "end_call" } }],
      }, { ...as("voice-secret"), "x-dialtone-ticket": ticketId });
      const chunks = text.split("\n\n").filter((l) => l.startsWith("data: {")).map((l) => JSON.parse(l.slice(6)).choices[0].delta);
      return { status, line: chunks.map((c) => c.content ?? "").join(""), hungUp: chunks.some((c) => c.tool_calls?.[0].function.name === "end_call") };
    };
    const say = async (words: string) => {
      messages.push({ role: "user", content: words });
      const reply = await send();
      messages.push({ role: "assistant", content: reply.line });
      return reply;
    };
    return { messages, send, say };
  }
  const count = async (table: string) => Number((await db.query(`select count(*) as n from ${table}`))[0]!.n);
  return { db, world, call, as, browser, owner, ring, status, conversation, count };
}
