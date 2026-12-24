// Totals, what the buyer reads, and receipts.

import assert from "node:assert/strict";
import test from "node:test";
import { isCurrent, nextLine, quoteRows, subtotal, totalStatus } from "../src/index.ts";
import type { Job, Quote } from "../src/index.ts";
import { checkReceipt, signReceipt } from "../src/receipt.ts";
import { answered, atReadBack, gate } from "./helpers.ts";

const quote = (changes: Partial<Quote>): Quote => ({ ...atReadBack().ticket.quote, ...changes });
const job = (changes: Partial<Job>): Job => ({ ...gate, ...changes });

test("subtotal: amount times quantity, exact, rounded half up", () => {
  const cases: [Partial<Quote>, number | null][] = [
    [{ basis: "per_metre", amountMinor: 8000, job: job({ lengthMm: 3000 }) }, 24000],
    [{ basis: "per_metre", amountMinor: 8000, job: job({ lengthMm: 3000, quantity: 2 }) }, 48000],
    [{ basis: "per_metre", amountMinor: 1, job: job({ lengthMm: 1500 }) }, 2], // 1.5 rounds up
    [{ basis: "per_metre", amountMinor: 1, job: job({ lengthMm: 1499 }) }, 1],
    [{ basis: "per_metre", amountMinor: 333, job: job({ lengthMm: 2500 }) }, 833], // 832.5
    [{ basis: "per_metre", amountMinor: 1005, job: job({ lengthMm: 1100 }) }, 1106], // 1105.5; plain fractions give 1105
    [{ basis: "per_square_metre", amountMinor: 1250, job: job({ lengthMm: null, areaMm2: 12_500_000 }) }, 15625],
    [{ basis: "each", amountMinor: 550, job: job({ lengthMm: null, quantity: 40 }) }, 22000],
    [{ basis: "whole_job", amountMinor: 21000, job: job({ quantity: 3 }) }, 21000],
    [{ basis: "per_metre", job: job({ lengthMm: null }) }, null], // no length, so no guess
    [{ basis: "per_square_metre", job: job({ areaMm2: null }) }, null],
    [{ basis: null }, null],
    [{ amountMinor: null }, null],
    [{ basis: "each", amountMinor: Number.MAX_SAFE_INTEGER, job: job({ quantity: 2 }) }, null],
  ];
  for (const [changes, expected] of cases) assert.equal(subtotal(quote(changes)), expected, JSON.stringify(changes));
});

test("a total is complete only when nothing is extra, unknown or missing", () => {
  const all = { materials: "included", fitting: "included", transport: "not_offered", tax: "included" } as const;
  assert.equal(totalStatus(quote(all)), "complete");
  assert.equal(totalStatus(quote({ ...all, tax: null })), "incomplete");
  assert.equal(totalStatus(quote({ ...all, tax: "excluded" })), "incomplete");
  assert.equal(totalStatus(quote({ ...all, materials: "extra" })), "incomplete");
  assert.equal(totalStatus(quote({ ...all, fitting: null })), "incomplete");
  assert.equal(totalStatus(quote({ ...all, job: job({ lengthMm: null }) })), "incomplete", "nothing to call a total");
});

test("what the buyer reads", () => {
  assert.deepEqual(quoteRows(atReadBack().say("Yes").ticket.quote), [
    { label: "Price", text: "80 US dollars per metre" },
    { label: "Materials", text: "Included" },
    { label: "Fitting", text: "Extra" },
    { label: "Transport", text: "Extra" },
    { label: "Tax", text: "Not confirmed" },
    { label: "Subtotal", text: "240 US dollars" },
    { label: "Good until", text: "17 January 2027" },
  ]);
  const full = answered(job({ item: "Window frame", lengthMm: 1200, quantity: 4 })).say(
    "Two thousand five hundred ZiG each, everything included, VAT included, half deposit first, ready in five days", {
      amountMinor: 250000, currency: "ZWG", basis: "each", materials: "included", fitting: "included", transport: "included",
      tax: "included", conditions: "half deposit first", leadTimeDays: 5,
    }).say("Yes", { validUntil: "yes" });
  assert.equal(full.line.text, "Let me read that back. 4 window frame, 1.2 metres each. 2,500 ZiG each, which makes 10,000 ZiG. "
    + "Materials, fitting and transport are included. Tax is included. You also said: half deposit first. It takes 5 days. "
    + "The price holds until Sunday 17 January. Is that right?");
  const rows = quoteRows(full.say("Yes").ticket.quote);
  assert.deepEqual(rows.find((r) => r.label === "Total"), { label: "Total", text: "10,000 ZiG" });
  assert.equal(rows.some((r) => r.label === "Subtotal"), false);
});

test("a draft shows no price", () => {
  const { ticket, now } = atReadBack();
  assert.equal(isCurrent(ticket.quote, now), false, "complete, but he has not said yes");
  const draft = answered().say("Eighty", { amountMinor: 8000 }).ticket.quote;
  assert.equal(quoteRows(draft).some((r) => /price|total/i.test(r.label)), false);
});

test("sizes are said exactly", () => {
  const say = (changes: Partial<Job>) => nextLine(answered(job(changes)).ticket)!.text;
  assert.equal(say({ lengthMm: 1000 }), "A buyer wants one sliding gate, 1 metre. How much would you charge?");
  assert.equal(say({ lengthMm: 10_000 }), "A buyer wants one sliding gate, 10 metres. How much would you charge?");
  assert.equal(say({ lengthMm: 450 }), "A buyer wants one sliding gate, 0.45 metres. How much would you charge?");
  assert.equal(say({ item: "PVC ceiling", lengthMm: null, areaMm2: 12_500_000 }), "A buyer wants one PVC ceiling, 12.5 square metres. How much would you charge?");
  assert.equal(say({ item: "school uniforms", lengthMm: null, quantity: 20 }), "A buyer wants 20 school uniforms. How much would you charge?");
});

test("receipts", async () => {
  const make = () => crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const [ours, other] = [await make(), await make()];
  const clear = atReadBack().say("Yes").ticket.quote;
  const receipt = await signReceipt(clear, "demo-key-1", ours.privateKey);

  assert.equal(await checkReceipt(receipt, ours.publicKey), true);
  assert.equal(await checkReceipt(JSON.parse(JSON.stringify(receipt)), ours.publicKey), true);
  assert.equal(await checkReceipt(receipt, other.publicKey), false, "someone else's key");
  assert.equal(await checkReceipt({ ...receipt, extra: 1 }, ours.publicKey), false, "a field added");
  for (const signature of [receipt.signature.toUpperCase(), receipt.signature.slice(2), `${receipt.signature} `, "", null]) {
    assert.equal(await checkReceipt({ ...receipt, signature }, ours.publicKey), false, "only one way to write a signature");
  }
  for (const junk of [null, undefined, 1, "x", {}, [], { signature: "00" }]) assert.equal(await checkReceipt(junk, ours.publicKey), false);

  const text = JSON.stringify(receipt);
  assert.equal("evidence" in receipt.quote, false);
  assert.equal(/US dollars|Per metre|Eighty/.test(text), false, "his words stay out of the receipt");
  await assert.rejects(signReceipt(atReadBack().ticket.quote, "demo-key-1", ours.privateKey), /Only a confirmed quote/);
});
