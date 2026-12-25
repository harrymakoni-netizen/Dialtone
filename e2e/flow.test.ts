// Both real sites in a real browser, with a pretend phone company. No phone can ring here.
// Playwright must be installed. Set SHOTS to a folder to keep pictures.

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { after, before } from "node:test";
import type { Provider } from "../api/_src/provider.ts";
import { startDev } from "../scripts/dev.ts";

const { chromium } = createRequire(import.meta.url)("playwright");
const DIALTONE = "http://127.0.0.1:8080";
const HOMEFIX = "http://localhost:8081";
const dialled: { ticketId: string; opening: string }[] = [];
const pretend: Provider = { dial: async (call) => { dialled.push(call); return { placed: true, callId: `CA${dialled.length}` }; }, readUpdate: () => { throw new Error("not used"); } };
const SAID = ["Yes", "Eighty", "Per metre, with the steel, but fitting is separate", "US dollars", "Transport is extra", "Yes"];

let site: Awaited<ReturnType<typeof startDev>>;
let browser: any;
before(async () => {
  [site, browser] = await Promise.all([startDev({ pretend }), chromium.launch()]);
  // A business that can be "rung". Its number is invented and is never dialled.
  const admin = async (body: object) => (await site.app(new Request(`${DIALTONE}/api/admin/businesses`, {
    method: "POST", headers: { authorization: `Bearer ${site.settings.need("ADMIN_SECRET")}` }, body: JSON.stringify({ slug: "a-test-welder", ...body }),
  }))).json() as Promise<{ code: string }>;
  const { code } = await admin({ action: "add", name: "A Test Welder", trade: "Welder", area: "Mbare", services: ["Gates"], phone: "+263700000001", callHours: { days: [1, 2, 3, 4, 5, 6, 7], start: "00:00", end: "23:59" } });
  await admin({ action: "verify", code, consentVersion: 1, agreed: true, method: "test" });
  await admin({ action: "publish", ownerSawPage: true });
});
after(async () => { await browser.close(); await site.stop(); });

/** A new browser tab that fails the test on any page error or blocked file. */
async function open(address: string, options: object = {}) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, ...options });
  const problems: string[] = [];
  context.on("console", (message: any) => { if (message.type() === "error") problems.push(message.text()); });
  context.on("weberror", (error: any) => problems.push(String(error.error())));
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  await page.goto(address);
  return { context, page, problems };
}
const shot = async (page: any, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); };

/** The owner's side of a call, sent the way ElevenLabs sends it. */
async function talk(ticketId: string, opening: string, said: string[]) {
  const messages = [{ role: "assistant", content: opening }];
  for (const content of said) {
    messages.push({ role: "user", content });
    const reply = await (await site.app(new Request(`${DIALTONE}/api/voice/answer/chat/completions`, {
      method: "POST", headers: { authorization: "Bearer voice", "x-dialtone-ticket": ticketId }, body: JSON.stringify({ messages }),
    }))).text();
    messages.push({ role: "assistant", content: JSON.parse(reply.split("\n\n")[0]!.slice(6)).choices[0].delta.content });
  }
}

test("a request on HomeFix rings the owner through Dialtone's window, and the quote fills in on HomeFix", async () => {
  const { context, page, problems } = await open(HOMEFIX);
  await page.getByText("No price yet").waitFor();
  await page.getByLabel("Length in metres").fill("4,5");
  await page.getByLabel("How many?").click();
  await page.getByText("Sliding gate, 4.5 m").waitFor();
  await page.getByLabel("Length in metres").fill("3");
  await page.getByLabel("How many?").click();
  await page.getByText("Sliding gate, 3 m").waitFor();
  const [popup] = await Promise.all([context.waitForEvent("page"), page.getByRole("button", { name: "Ask Dialtone" }).click()]);
  await popup.getByText("one sliding gate, 3 metres").waitFor();
  assert.equal(new URL(popup.url()).origin, DIALTONE);
  assert.equal(dialled.length, 0, "opening the window rings nobody");
  // A click made by a script does not count.
  await popup.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Ring the owner")!.click());
  await popup.waitForTimeout(300);
  assert.equal(dialled.length, 0);
  await shot(popup, "call-window");
  await popup.getByRole("button", { name: "Ring the owner" }).click();
  await page.getByText("Ringing the welder").waitFor();
  assert.equal(dialled.length, 1);
  await talk(dialled[0]!.ticketId, dialled[0]!.opening, SAID);
  await page.getByText("hearing the quote read back").waitFor({ timeout: 8000 });
  assert.doesNotMatch(await page.innerText("body"), /240/);
  await talk(dialled[0]!.ticketId, dialled[0]!.opening, [...SAID, "Yes"]);
  await page.getByText("A Test Welder confirmed this quote").waitFor({ timeout: 8000 });
  assert.match(await page.innerText("#plan-rows"), /240 US dollars\s+subtotal/);
  assert.match(await page.innerText("#plan-sum"), /Subtotal\s+\$320\.50/);
  await shot(page, "homefix-clear");
  assert.deepEqual(problems, []);
  await context.close();
});

test("play the owner from start to receipt, at 360 pixels, with only the keyboard", async () => {
  const { context, page, problems } = await open(`${DIALTONE}/play.html`, { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2 });
  /** Tabs to a control by its words, as a keyboard user would, and presses Enter. */
  const press = async (words: string) => {
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press("Tab");
      if ((await page.evaluate(() => document.activeElement?.textContent?.trim())) === words) return page.keyboard.press("Enter");
    }
    assert.fail(`The keyboard cannot reach "${words}"`);
  };
  const fits = async (where: string) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${where} is wider than 360 pixels`);
  await page.getByRole("button", { name: "Start the simulated call" }).waitFor();
  await fits("play");
  await shot(page, "play-360");
  await press("Start the simulated call");
  await page.getByRole("button", { name: "Answer", exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, "", "the secret leaves the address bar");
  await press("Answer");
  for (const words of [...SAID, "Yes"]) {
    await page.waitForFunction(() => document.activeElement?.id === "said" && !(document.activeElement as HTMLInputElement).disabled);
    const lines = await page.locator(".talk li").count();
    await page.keyboard.type(words);
    await page.keyboard.press("Enter");
    await page.waitForFunction((n: number) => document.querySelectorAll(".talk li").length > n, lines);
    await fits("the phone");
  }
  await page.getByText("Call ended.").waitFor();
  await shot(page, "owner-360");
  await press("Buyer");
  const card = page.locator("article.card");
  assert.equal(await card.getAttribute("data-state"), "clear");
  const text = await card.innerText();
  assert.match(text, /Simulated/);
  assert.match(text, /Subtotal\s+240 US dollars/);
  assert.match(text, /“Eighty”/);
  await fits("the ticket");
  await shot(page, "ticket-360");
  await page.locator("summary", { hasText: "Receipt" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Check this receipt" }).click();
  await page.getByText("This receipt matches").waitFor();
  const receipt = page.getByLabel("Receipt", { exact: true });
  await receipt.fill((await receipt.inputValue()).replace("8000", "9000"));
  await page.getByRole("button", { name: "Check this receipt" }).click();
  await page.getByText("does not match").waitFor();
  await fits("the receipt");
  assert.equal(dialled.length, 1, "play mode dials nobody");
  assert.deepEqual(problems, []);
  await context.close();
});

test("every state of the quote card has its own words and picture", async () => {
  const { context, page, problems } = await open(`${DIALTONE}/how.html`);
  const seen = await page.evaluate(async () => {
    const [{ quoteCard }, { SAMPLE }] = await Promise.all(["/js/card.js", "/js/home.js"].map((path) => import(path)));
    const states = ["ringing", "talking", "awaiting_yes", "clear", "no_answer", "no_price", "unknown", "expired", "withdrawn"];
    const cards = states.map((state) => quoteCard({ ...SAMPLE, state, open: ["ringing", "talking", "awaiting_yes"].includes(state), missing: state === "talking" ? ["currency", "transport", "validUntil"] : [], ...(state === "clear" ? {} : { quote: null, rows: [] }) }));
    const box = document.querySelector("main")!;
    box.replaceChildren(...cards);
    box.style.cssText = "display:grid;grid-template-columns:repeat(3,1fr);gap:20px;align-items:start;max-width:1160px";
    return cards.map((card) => ({ title: card.querySelector("h3")!.textContent, picture: card.querySelector("path")!.getAttribute("d"), look: card.getAttribute("data-state"), price: /80/.test(card.textContent!), tag: /Simulated/.test(card.textContent!) }));
  });
  await shot(page, "cards");
  assert.equal(new Set(seen.map((s: any) => s.title)).size, seen.length, "each title is different");
  for (const s of seen) for (const t of seen) if (s.look !== t.look) assert.notEqual(s.picture, t.picture, `${s.look} and ${t.look} look alike`);
  assert.deepEqual(seen.filter((s: any) => s.price).map((s: any) => s.look), ["clear"], "only a clear card shows a price");
  assert.ok(seen.every((s: any) => s.tag));
  assert.deepEqual(problems, []);
  await context.close();
});

test("every page fits 360 pixels and works when the assistant cannot load", async () => {
  const { context, page } = await open(`${DIALTONE}/`, { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2 });
  await context.route("**/runtime/**", (route: any) => route.abort());
  for (const address of [`${DIALTONE}/`, `${DIALTONE}/business.html?slug=demo-welding-mbare`, `${DIALTONE}/how.html`, `${DIALTONE}/ticket.html`, `${DIALTONE}/test-call.html`, `${HOMEFIX}/`]) {
    await page.goto(address);
    await page.waitForLoadState("networkidle");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${address} is wider than 360 pixels`);
    assert.equal(await page.locator("h1").count(), 1);
    await shot(page, `360-${new URL(address).port}${new URL(address).pathname.replace(/\W/g, "-")}`);
  }
  await page.goto(`${DIALTONE}/`);
  await page.getByText("The assistant could not load").waitFor();
  await page.getByRole("link", { name: /Demo Welding Mbare/ }).click();
  await page.getByLabel("What do you need?").fill("Sliding gate");
  await page.getByRole("button", { name: "Ask for a price" }).click();
  await page.getByText("This is a demo business with no phone").waitFor();
  assert.equal(await page.getByRole("button", { name: "Ring the owner" }).count(), 0);
  await page.keyboard.press("Escape");
  await context.close();
});

test("play mode is usable on slow 3G", async (t) => {
  const { context, page } = await open("about:blank", { viewport: { width: 360, height: 740 } });
  const session = await context.newCDPSession(page);
  await session.send("Network.enable");
  await session.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 50_000 }); // 400 kbit/s
  for (const [address, ready] of [[`${DIALTONE}/`, "Demo Welding Mbare"], [`${DIALTONE}/play.html`, "Start the simulated call"]] as const) {
    const start = Date.now();
    await page.goto(address, { waitUntil: "commit" });
    await page.getByText(ready).last().waitFor({ timeout: 30_000 });
    const seconds = (Date.now() - start) / 1000;
    t.diagnostic(`${address} was ready in ${seconds.toFixed(1)} s`);
    assert.ok(seconds < 10, `${address} took ${seconds} s`);
  }
  await page.getByRole("button", { name: "Start the simulated call" }).click();
  await page.getByRole("button", { name: "Answer", exact: true }).click({ timeout: 20_000 });
  await page.getByText("Is now a good time?").waitFor();
  await context.close();
});
