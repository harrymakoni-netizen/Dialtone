// Checks Dialtone's network, manifest, actions and bridge together, with the official runtime.
// No AI provider and no server: the replies below are invented.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { AgentNetwork, validateNetwork } from "../runtime/kernel.js";
import { buildToolTable } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { StubDocument } from "./stub_document.mjs";

const BASE = "http://127.0.0.1:8080";
const NAME = "dialtone";
const KEY = `${"a".repeat(22)}.${"s".repeat(22)}`;
const file = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
globalThis.document = StubDocument.fromHtml(await file("index.html"), `${BASE}/`);
const store = new Map();
globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };

const world = { callsOn: true, sent: [], state: "ringing" };
const BUSINESSES = [
  { slug: "real-welding", name: "Real Welding", trade: "Welder", area: "Mbare", services: ["Gates"], language: "English", callHours: {}, isDemo: false },
  { slug: "demo-tailor", name: "Demo Tailor", trade: "Tailor", area: "Glen View", services: [], language: "English", callHours: {}, isDemo: true },
];
const ticket = () => ({
  ticketId: KEY.slice(0, 22), state: world.state, simulated: false, open: world.state !== "clear", missing: ["currency"], decision: null,
  business: { slug: "real-welding", name: "Real Welding" }, job: { item: "Gate", lengthMm: 3000, areaMm2: null, quantity: 1 },
  quote: world.state === "clear" ? { amountMinor: 8000, totalStatus: "incomplete", validUntil: "2027-01-17T21:59:59Z", evidence: { amountMinor: { words: "Eighty, my brother" } } } : null,
  rows: world.state === "clear" ? [{ label: "Price", text: "80 US dollars per metre" }, { label: "Fitting", text: "Extra" }] : [],
});
globalThis.fetch = async (url, { method = "GET", headers = {}, body } = {}) => {
  const path = String(url).split("/api/")[1];
  if (!path) throw new Error(`This test does not expect ${url}`);
  world.sent.push({ method, path, headers, body });
  if (path === "businesses") return Response.json({ businesses: BUSINESSES, callsOn: world.callsOn });
  if (path === "session") return Response.json({ token: "one-use" });
  if (path === "tickets") return Response.json({ ...ticket(), secret: KEY.slice(23) });
  if (path.endsWith("/decision")) return Response.json({ ...ticket(), decision: JSON.parse(body).decision });
  if (path.startsWith("tickets/")) return Response.json(ticket());
  const found = BUSINESSES.find((b) => path === `businesses/${b.slug}`);
  return found ? Response.json(found) : Response.json({ error: { code: "not_listed", message: "There is no listed business with that name." } }, { status: 404 });
};
const { registerActions } = await import("../site-actions.js");
const { AssistantMount } = await import("../site.js");
const { Home } = await import("../js/home.js");
const { PARTNERS } = await import("../js/sites.js");
const bridge = await import("../bridge/bridge-actions.js");
Home.show = () => {};
const posts = () => world.sent.filter((s) => s.method === "POST").map((s) => s.path);

const config = JSON.parse(await file(`${NAME}.network.json`));
const manifest = JSON.parse(await file("agent-manifest.json"));
const network = new AgentNetwork(config, NAME);
const scope = { base: BASE, network: NAME };
function registry(register = registerActions) {
  const actions = new ActionRegistry();
  register({ register: (definition) => actions.register(scope, definition) });
  return actions;
}
async function run(actions, name, args, answer = async () => true) {
  const { ref } = actions.catalog(scope).find((entry) => entry.name === name);
  const plan = actions.prepare({ kind: "action", action: ref, arguments: args });
  return (await actions.execute(plan, answer, `test-${Math.random()}`))?.[0];
}
const JOB = { business: "real-welding", item: "Sliding gate", lengthMm: 3000 };

test("the network is valid, and each agent gets exactly the tools in the plan", async () => {
  assert.deepEqual(validateNetwork(network).errors, []);
  assert.equal(network.findFrontMan(), manifest.networks[0].front_man);
  assert.deepEqual(manifest.allowed_peers, []);
  const tools = async (agent, actions) => {
    const ctx = { network, manifest, actions, baseOrigin: BASE, displayOrigin: "127.0.0.1:8080", trace: new TraceBus(), isTop: true, frontMan: network.findFrontMan(), history: [], confirmWebsiteActions: async () => true };
    return [...(await buildToolTable(ctx, network.getAgentSpec(agent), [], null)).toolByName.keys()].filter((name) => name !== "render_cruse").sort();
  };
  assert.deepEqual(await tools("dialtone_desk", registry()), ["call_clerk", "website_find_businesses", "website_get_business", "website_get_quote_status"]);
  assert.deepEqual(await tools("call_clerk", registry()), ["website_approve_quote", "website_get_business", "website_request_owner_answer"]);
});

test("the sample questions are the same in the network and the manifest", () => {
  assert.deepEqual(config.metadata.sample_queries, manifest.networks[0].sample_queries);
});

test("the irreversible actions have their own dialog, with who will be rung and the exact question", async () => {
  await Home.load();
  const content = AssistantMount.dialogContent({ action: "request_owner_answer", origin: BASE, effect: "irreversible", arguments: JOB });
  assert.equal(content.refusal, undefined);
  assert.deepEqual(content.details, { "Who will be rung": "Real Welding, Welder, Mbare", "What the owner will hear": "A buyer wants one sliding gate, 3 metres. How much would you charge?" });
  assert.doesNotMatch(JSON.stringify(AssistantMount.DIALOGS) + AssistantMount.GREETING, /TODO/);
});

test("nobody is rung when the visitor declines, calls are off, or the values are made up", async () => {
  world.sent = [];
  const actions = registry();
  await run(actions, "request_owner_answer", JOB, async () => false);
  world.callsOn = false;
  await Home.load();
  const review = (args) => AssistantMount.dialogContent({ action: "request_owner_answer", origin: BASE, effect: "irreversible", arguments: args }).refusal;
  assert.match(review(JOB), /switched off/);
  assert.match(review({ ...JOB, business: "demo-tailor" }), /demo business/);
  for (const args of [JOB, { ...JOB, business: "demo-tailor" }, { business: "Stage 1 check", item: "Stage 1 check" }]) assert.equal((await run(actions, "request_owner_answer", args)).result.ok, false);
  world.callsOn = true;
  assert.deepEqual(posts(), []);
});

test("one yes rings once, and the ticket's secret goes to private data and not to the model", async () => {
  await Home.load();
  world.sent = [];
  const receipt = await run(registry(), "request_owner_answer", JOB);
  assert.deepEqual(posts(), ["session", "tickets"]);
  assert.equal(receipt.result.ok, true);
  assert.doesNotMatch(JSON.stringify(receipt.result), /s{22}/);
  assert.deepEqual(receipt.slyData, { dialtone_ticket: KEY });
});

test("the agents get no price before the quote is clear, and never the owner's words", async () => {
  await Home.refresh();
  const actions = registry();
  world.state = "talking";
  const going = (await run(actions, "get_quote_status", {})).result;
  assert.deepEqual([going.quote, going.stillMissing], [null, ["currency"]]);
  world.state = "clear";
  const clear = (await run(actions, "get_quote_status", {})).result;
  assert.match(clear.quote.note, /subtotal/);
  assert.doesNotMatch(JSON.stringify(clear), /my brother|s{22}/);
  await Home.refresh();
  assert.equal((await run(actions, "approve_quote", { decision: "interested" })).result.decision, "interested");
});

test("the bridge: profiles for any site, tickets for partners, and a window only for partners", async () => {
  const seen = {};
  bridge.registerActions({ register: (d) => { seen[d.name] = d; } });
  assert.deepEqual(Object.keys(seen).sort(), ["find_businesses", "get_business", "get_quote_status", "open_call_window"]);
  assert.ok(PARTNERS.length && PARTNERS.every((origin) => new URL(origin).origin === origin), "partners are exact addresses, never *");
  assert.deepEqual([seen.find_businesses.callerOrigins, seen.get_business.callerOrigins], [["*"], ["*"]]);
  for (const name of ["get_quote_status", "open_call_window"]) assert.deepEqual(seen[name].callerOrigins, PARTNERS);
  assert.deepEqual([seen.open_call_window.effect, seen.open_call_window.confirmsInWindow], ["irreversible", true]);
  world.state = "clear";
  assert.equal((await seen.get_quote_status.execute({}, { slyData: { dialtone_ticket: KEY } })).state, "clear");
  assert.equal((await seen.get_quote_status.execute({}, { slyData: {} })).ok, false);
});

test("an AI key is never sent to Dialtone's server", async () => {
  for (const { headers } of world.sent) assert.doesNotMatch(JSON.stringify(headers), /sk-|otk_|api-key/i);
  const { default: vercel } = { default: JSON.parse(await readFile(new URL("../../../vercel.json", import.meta.url), "utf8")) };
  const policy = vercel.headers.flatMap((h) => h.headers).find((h) => h.key === "Content-Security-Policy").value;
  assert.match(policy, /script-src 'self';/);
  assert.doesNotMatch(policy, /https:\s|\*/);
});
