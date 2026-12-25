// Checks HomeFix's network, manifest, actions and plan, with the official runtime.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { AgentNetwork, validateNetwork } from "../runtime/kernel.js";
import { StubDocument } from "./stub_document.mjs";

const file = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
globalThis.document = StubDocument.fromHtml(await file("index.html"), "http://localhost:8081/");
globalThis.sessionStorage = { getItem: () => null, setItem() {} };
const { registerActions } = await import("../site-actions.js");
const { Plan } = await import("../js/plan.js");
const { DIALTONE } = await import("../js/dialtone.js");
Plan.draw = () => {};
const actions = {};
registerActions({ register: (definition) => { actions[definition.name] = definition; } });
const config = JSON.parse(await file("homefix_planner.network.json"));
const manifest = JSON.parse(await file("agent-manifest.json"));
const quote = (more) => ({ business: { name: "Demo Welding" }, simulated: true, state: "clear", rows: [], quote: { currency: "USD", subtotalMinor: 24000, totalStatus: "incomplete", ...more } });

test("the network is valid and calls only Dialtone", () => {
  const network = new AgentNetwork(config, "homefix_planner");
  assert.deepEqual(validateNetwork(network).errors, []);
  const front = network.getAgentSpec(network.findFrontMan());
  assert.deepEqual(front.tools.filter((tool) => tool.startsWith("http")), [`${DIALTONE}/dialtone`]);
  assert.deepEqual(manifest.allowed_peers, [DIALTONE]);
  assert.equal(manifest.peer_policy.mode, "closed");
  assert.deepEqual(front.allow.from_downstream.sly_data, ["dialtone_ticket"]);
  assert.deepEqual(config.metadata.sample_queries, manifest.networks[0].sample_queries);
});

test("the sum is never called a total too early, and two currencies are never added", () => {
  Plan.ticket = null;
  assert.deepEqual(Plan.sum(), { label: "Subtotal, without the gate", text: "$80.50" });
  Plan.ticket = quote();
  assert.deepEqual(Plan.sum(), { label: "Subtotal", text: "$320.50" });
  Plan.ticket = quote({ totalStatus: "complete" });
  assert.equal(Plan.sum().label, "Total");
  Plan.ticket = quote({ currency: "ZWG" });
  assert.match(Plan.sum().text, /^\$80\.50 .*not added/);
});

test("a new size removes the old quote, and bad sizes change nothing", () => {
  Plan.key = "old";
  Plan.ticket = quote();
  assert.equal(actions.update_gate.execute({ lengthMm: 99 }).ok, false);
  assert.equal(Plan.lengthMm, 3000);
  assert.equal(actions.update_gate.execute({ lengthMm: 4000 }).ok, true);
  assert.equal(Plan.ticket, null);
  Plan.follow("old");
  assert.equal(Plan.key, null, "the old ticket does not come back");
  assert.equal(actions.get_gate_plan.execute({}).gatePrice, "missing");
});
