// Everything Dialtone says in a call (DIALTONE.md, section 2) and what the buyer reads afterwards.

import { createHash } from "node:crypto";
import { canonical } from "./canonical.ts";
import type { Job, Line, Quote, QuoteField, Ticket } from "./contract.ts";
import { harareDate, MONTHS, WEEKDAYS } from "./dates.ts";
import { isRange } from "./numbers.ts";
import { decide } from "./rules.ts";

const BASIS = { whole_job: "for the whole job", each: "each", per_metre: "per metre", per_square_metre: "per square metre" };

const list = (names: string[]): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** 8050 -> "80.50 US dollars". */
function money(cents: number, currency: NonNullable<Quote["currency"]>): string {
  const whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+$)/g, ",");
  const part = cents % 100 === 0 ? "" : `.${String(cents % 100).padStart(2, "0")}`;
  return `${whole}${part} ${currency === "USD" ? "US dollars" : "ZiG"}`;
}

/** 1200 thousandths -> "1.2". Exact, with no rounding. */
function decimal(value: number, places: number): string {
  const text = String(value).padStart(places + 1, "0");
  return `${text.slice(0, -places)}.${text.slice(-places)}`.replace(/\.?0+$/, "");
}

/** "one sliding gate, 3 metres". */
export function describeJob({ item, lengthMm, areaMm2, quantity }: Job): string {
  const name = /^[A-Z][a-z]/.test(item) ? item.charAt(0).toLowerCase() + item.slice(1) : item;
  const plural = (size: string, unit: string) => `${size} ${unit}${size === "1" ? "" : "s"}`;
  const sizes = [
    lengthMm === null ? "" : plural(decimal(lengthMm, 3), "metre"),
    areaMm2 === null ? "" : plural(decimal(areaMm2, 6), "square metre"),
  ].filter(Boolean);
  const size = sizes.length ? `, ${list(sizes)}${quantity > 1 ? " each" : ""}` : "";
  return `${quantity === 1 ? "one" : quantity} ${name}${size}`;
}

/** "Sunday 17 January" when spoken, "17 January 2027" when written. */
function day(validUntil: string, style: "spoken" | "written"): string {
  const date = harareDate(new Date(validUntil));
  const [year, month, dayOfMonth] = date.split("-").map(Number) as [number, number, number];
  const text = `${dayOfMonth} ${MONTHS[month - 1]}`;
  return style === "spoken" ? `${WEEKDAYS[new Date(date).getUTCDay()]} ${text}` : `${text} ${year}`;
}

const priceText = (quote: Quote): string | null =>
  quote.amountMinor === null || quote.currency === null || quote.basis === null
    ? null
    : `${money(quote.amountMinor, quote.currency)} ${BASIS[quote.basis]}`;

const COVERED = ["materials", "fitting", "transport"] as const;

/** The exact words read back to the owner. */
function readBackText(quote: Quote): string {
  const parts = [`${capital(describeJob(quote.job))}.`];
  const sum = quote.subtotalMinor !== null && quote.subtotalMinor !== quote.amountMinor
    ? `, which makes ${money(quote.subtotalMinor, quote.currency!)}` : "";
  parts.push(`${priceText(quote)}${sum}.`);
  for (const [value, says] of [
    ["included", "included"], ["extra", "extra"], ["not_offered", "not offered"], [null, "not confirmed"],
  ] as const) {
    const names = COVERED.filter((field) => quote[field] === value);
    if (names.length) parts.push(`${capital(list(names))} ${names.length > 1 || names[0] === "materials" ? "are" : "is"} ${says}.`);
  }
  // Tax, conditions and lead time are read back only if he brought them up.
  if (quote.tax) parts.push(`Tax is ${quote.tax === "included" ? "included" : "not included"}.`);
  if (quote.conditions) parts.push(`You also said: ${quote.conditions}.`);
  if (quote.leadTimeDays !== null) parts.push(`It takes ${quote.leadTimeDays} ${quote.leadTimeDays === 1 ? "day" : "days"}.`);
  parts.push(`The price holds until ${day(quote.validUntil!, "spoken")}.`);
  return `Let me read that back. ${parts.join(" ")} Is that right?`;
}

/** The read-back and a digest of the exact quote version. The digest is different each time it is read. Null unless a yes is awaited. */
export function buildReadBack(ticket: Ticket): { text: string; digest: string } | null {
  if (ticket.state !== "awaiting_yes") return null;
  const { evidence: _evidence, ...quote } = ticket.quote;
  const reading = ticket.asked.filter((a) => a.question === "read_back").length + 1;
  const digest = createHash("sha256").update(canonical({ ticketId: ticket.ticketId, reading, quote })).digest("hex");
  return { text: readBackText(ticket.quote), digest };
}

/** The next thing to say. Null when there is no call to say it in. */
export function nextLine(ticket: Ticket): Line | null {
  const { quote, state } = ticket;
  const end = (text: string): Line => ({ question: null, text, digest: null });
  switch (state) {
    case "clear": return end(`Thank you. The buyer will see this until ${day(quote.validUntil!, "spoken")}. You can say "stop calling me" at any time.`);
    case "no_answer": return end("Thank you. Goodbye.");
    case "no_price": return end("Thank you for your time. Goodbye.");
    case "withdrawn": return end("Understood. We will not call you again. Goodbye.");
    case "unknown": case "expired": case "replaced": case "cancelled": return null;
  }

  const next = decide(ticket);
  if (next === "no_price") return null; // cannot happen: applyAnswer() has already ended the call
  const ask = (text: string): Line => ({ question: next.question, text, digest: null });
  const missing = COVERED.filter((field) => quote[field] === null);
  switch (next.question) {
    case "good_time": return ask(`Hello, this is Dialtone, an automated assistant calling for ${ticket.businessName}. You agreed to take price questions. Is now a good time?`);
    case "price": return ask(next.repeat && isRange(ticket.answers.at(-1)?.words ?? "")
      ? "Can you give me one price for that?"
      : `A buyer wants ${describeJob(quote.job)}. How much would you charge?`);
    case "cover": return ask("What does that price cover?");
    case "currency": return ask("Is that US dollars or ZiG?");
    case "basis": return ask("Is that for the whole job, or per metre?");
    case "inclusions": return ask(`Does that include ${list(missing)}?`);
    case "expiry": return ask("Can the buyer rely on that price for seven days?");
    case "until_when": return ask("Until when?");
    case "correction": return ask("What should I change?");
    case "read_back": return { question: "read_back", ...buildReadBack(ticket)! };
  }
}

const SHOWN = { included: "Included", extra: "Extra", not_offered: "Not offered", excluded: "Not included" };

/** The quote as rows for a page. A gap is shown as "Not confirmed", never hidden or guessed. */
export function quoteRows(quote: Quote): { label: string; text: string }[] {
  const rows: { label: string; text: string }[] = [];
  const price = priceText(quote);
  if (price) rows.push({ label: "Price", text: price });
  for (const field of [...COVERED, "tax"] as const satisfies QuoteField[]) {
    const value = quote[field];
    rows.push({ label: capital(field), text: value === null ? "Not confirmed" : SHOWN[value] });
  }
  if (quote.conditions) rows.push({ label: "Condition", text: quote.conditions });
  if (quote.leadTimeDays !== null) rows.push({ label: "Ready in", text: `${quote.leadTimeDays} ${quote.leadTimeDays === 1 ? "day" : "days"}` });
  if (price && quote.subtotalMinor !== null) {
    rows.push({ label: quote.totalStatus === "complete" ? "Total" : "Subtotal", text: money(quote.subtotalMinor, quote.currency!) });
  }
  if (quote.validUntil) rows.push({ label: "Good until", text: day(quote.validUntil, "written") });
  return rows;
}
