// The team's page in a real browser: add an owner, type a real call, and see the quote on HomeFix. Calls are off.

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { startDev } from "../scripts/dev.ts";

const { chromium } = createRequire(import.meta.url)("playwright");
const SAID = ["Yes", "Eighty", "Per metre, with the steel, but fitting is separate", "US dollars", "Transport is extra", "Yes", "Yes"];

test("add an owner, ring them by hand at 360 pixels, and show the labelled quote on HomeFix", async (t) => {
  const [site, browser] = await Promise.all([startDev(), chromium.launch()]);
  t.after(async () => { await browser.close(); await site.stop(); });
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2 });
  context.setDefaultTimeout(8000);
  const problems: string[] = [];
  context.on("console", (m: any) => { if (m.type() === "error") problems.push(m.text()); });
  context.on("weberror", (e: any) => problems.push(String(e.error())));
  const page = await context.newPage();
  const shot = async (p: any, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); };
  const press = (name: string, on = page) => on.getByRole("button", { name, exact: true }).click();
  const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "wider than 360 pixels");
  await page.goto("http://127.0.0.1:8080/owners.html");

  await page.getByLabel("Admin secret").fill("wrong");
  await press("Open");
  await page.getByText("not allowed").waitFor();
  assert.equal(await page.locator("#work").isVisible(), false);
  problems.length = 0; // the browser reports that refusal as an error
  await page.getByLabel("Admin secret").fill(site.settings.need("ADMIN_SECRET"));
  await press("Open");
  await page.getByText("No real owners yet").first().waitFor();

  await page.getByLabel("Business name").fill("A Test Welder");
  await page.getByLabel("Trade").fill("Welder");
  await page.getByLabel("Area").fill("Mbare, Harare");
  await page.getByLabel("Services").fill("Sliding gates, Burglar bars");
  await page.getByLabel("phone number").fill("+263 700 000 001");
  await page.getByLabel("Calls from").fill("00:00");
  await page.getByLabel("Calls until").fill("23:59");
  await page.getByLabel("Sunday").check();
  await fits();
  await press("Make their code");
  const code = await page.locator("#add strong").innerText();
  await page.getByLabel("The code they read back").fill(code);
  await page.getByLabel("They said yes to all of it").check();
  await page.getByLabel("How did they agree").fill("Phone call");
  await fits();
  await shot(page, "owners-consent");
  await press("Save their yes");
  await page.getByLabel("They saw it").check();
  await press("Put it online");

  await page.locator("#call select").waitFor();
  await press("Get the first line");
  await page.getByText("Ring the owner now").waitFor();
  await press("They picked up");
  for (const words of SAID) {
    const lines = await page.locator(".talk li").count();
    await page.getByLabel("The owner’s exact words").fill(words);
    await page.keyboard.press("Enter");
    await page.waitForFunction((n: number) => document.querySelectorAll(".talk li").length > n, lines);
  }
  const card = page.locator("article.card");
  await card.getByText("Clear quote").waitFor();
  assert.match(await card.innerText(), /Real owner, call made by a person/);
  assert.doesNotMatch(await card.innerText(), /Simulated/);
  await fits();
  await shot(page, "owners-call");

  const [homefix] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: "Show it on HomeFix" }).click()]);
  await homefix.getByText("A Test Welder confirmed this quote").waitFor();
  assert.match(await homefix.innerText("#plan-rows"), /240 US dollars\s+subtotal\s*Call made by a person/);
  assert.equal(new URL(homefix.url()).hash, "");
  await shot(homefix, "owners-homefix");
  assert.deepEqual(problems, []);
  const text = await page.innerText("body");
  assert.ok(!text.includes("700000001") && !text.includes("700 000 001"));
});
