// HomeFix's agent asks Dialtone's agent, in a real browser. The AI's replies are scripted, so no key is used,
// and the phone company is a pretend one.

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import type { Provider } from "../api/_src/provider.ts";
import { startDev } from "../scripts/dev.ts";

const { chromium } = createRequire(import.meta.url)("playwright");

test("a price asked for in HomeFix's chat goes through Dialtone's agents and window, and no model sees the ticket's secret", async (t) => {
  const dialled: string[] = [];
  const pretend: Provider = { dial: async ({ ticketId }) => { dialled.push(ticketId); return { placed: true, callId: "CA1" }; }, readUpdate: () => { throw new Error("not used"); } };
  const [site, browser] = await Promise.all([startDev({ pretend }), chromium.launch()]);
  t.after(async () => { await browser.close(); await site.stop(); });
  const admin = async (body: object) => (await site.app(new Request("http://127.0.0.1:8080/api/admin/businesses", {
    method: "POST", headers: { authorization: `Bearer ${site.settings.need("ADMIN_SECRET")}` }, body: JSON.stringify({ slug: "a-test-welder", ...body }),
  }))).json() as Promise<{ code: string }>;
  const { code } = await admin({ action: "add", name: "A Test Welder", trade: "Welder", area: "Mbare", services: ["Gates"], phone: "+263700000001", callHours: { days: [1, 2, 3, 4, 5, 6, 7], start: "00:00", end: "23:59" } });
  await admin({ action: "verify", code, consentVersion: 1, agreed: true, method: "test" });
  await admin({ action: "publish", ownerSawPage: true });

  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  context.setDefaultTimeout(15_000);
  // Each agent is known by its tools, and answers from this script.
  const script: Record<string, (object | string)[]> = {
    homefix: [{ dialtone: { request: "Ask a welder for a price: 1 sliding gate, 3 metres long." } }, "The welder is being asked. Your plan will update."],
    desk: [{ website_find_businesses: { query: "welder" } }, { call_clerk: { request: "a-test-welder, 1 sliding gate, 3000 mm" } }, "The owner is being asked."],
    clerk: [{ website_open_call_window: { business: "a-test-welder", item: "Sliding gate", lengthMm: 3000, quantity: 1 } }, "The owner is being asked. There is no price yet."],
  };
  const seen: string[] = [];
  await context.route("https://api.otari.ai/**", async (route: any) => {
    if (route.request().method() !== "POST") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, json: { data: [] } });
    const body = route.request().postData();
    const tools: string[] = (JSON.parse(body).tools ?? []).map((tool: any) => tool.function.name);
    const who = tools.includes("website_update_gate") ? "homefix" : tools.includes("call_clerk") ? "desk" : "clerk";
    seen.push(`${who} ${tools.filter((name) => name !== "render_cruse").sort().join(" ")}\n${body}`);
    const next = script[who]!.shift() ?? "Done.";
    const [name, args] = typeof next === "string" ? [] : Object.entries(next)[0]!;
    const delta = name ? { tool_calls: [{ index: 0, id: `c${seen.length}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] } : { content: next };
    await route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "access-control-allow-origin": "*" }, body: `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: name ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n` });
  });
  await context.addInitScript(() => { try {
    sessionStorage.setItem("nsweb-byok-tab-key", "stand-in-key");
    sessionStorage.setItem("nsweb-byok-router", "https://api.otari.ai/v1");
  } catch { /* a sandboxed frame has no storage */ } });
  const page = await context.newPage();
  await page.goto("http://localhost:8081/");
  await page.getByText("Assistant connected to this page.").waitFor();
  const popups: any[] = [];
  context.on("page", (popup: any) => popups.push(popup));
  const chat = page.locator("[data-ns-slot=chat]");
  await chat.locator("#ns-input").fill("Ask a welder on Dialtone for a price for my gate.");
  await page.keyboard.press("Enter");

  // The visitor first agrees that HomeFix may ask Dialtone, and then to open its window.
  await chat.getByRole("button", { name: "Allow", exact: true }).click();
  await chat.getByRole("button", { name: "Open Dialtone" }).click();
  await page.waitForTimeout(500);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/agents.png`, fullPage: true });
  assert.equal(popups.length, 1, `Dialtone's window opened. The models were asked ${seen.length} times. The page says: ${(await chat.innerText()).slice(-900)}`);
  const popup = popups[0];
  await popup.getByText("one sliding gate, 3 metres").waitFor();
  assert.equal(dialled.length, 0);
  await popup.getByRole("button", { name: "Ring the owner" }).click();
  await page.getByText("Ringing the welder").waitFor();
  await chat.getByText("Your plan will update").waitFor();
  assert.equal(dialled.length, 1);

  const key: string = await page.evaluate(() => JSON.parse(sessionStorage.getItem("homefix_plan")!)[2]);
  assert.equal(key.split(".")[0], dialled[0]);
  assert.ok(!seen.join("").includes(key.split(".")[1]!), "no model was sent the secret");
  assert.match(seen.find((s) => s.startsWith("clerk"))!.split("\n")[0]!, /website_open_call_window/);
  assert.doesNotMatch(seen.find((s) => s.startsWith("clerk"))!.split("\n")[0]!, /request_owner_answer|approve_quote/);
});
