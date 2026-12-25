// Turns what the owner said into the next step of the call, with no AI.
// It tries each value a field could have and keeps only those that evidence.ts finds in his words.
// Phone calls and play mode both use hear(), so the two behave the same.

import type { QuoteField, Ticket } from "./contract.ts";
import { harareDate, readDates } from "./dates.ts";
import { proofFor } from "./evidence.ts";
import { buildReadBack } from "./lines.ts";
import { readNumbers, readPrices } from "./numbers.ts";
import { decide } from "./rules.ts";
import { applyAnswer, confirm, moveTo } from "./ticket.ts";
import { asksToStop, refuses, tidy } from "./words.ts";

type Found = { field: QuoteField; value: string | number };

const INCLUSIONS = ["included", "extra", "not_offered"];
const OPTIONS: [QuoteField, string[]][] = [
  ["currency", ["USD", "ZWG"]],
  ["basis", ["whole_job", "each", "per_metre", "per_square_metre"]],
  ["materials", INCLUSIONS],
  ["fitting", INCLUSIONS],
  ["transport", INCLUSIONS],
  ["tax", ["included", "excluded"]],
];
const READY = /\b(?:ready|take|takes|finish|finished|done|complete|completed|lead time|make it in)\b/i;
const CONDITION = /\b(?:deposit|up ?front|in advance|cash only|half first|pay (?:first|before))\b/i;

/** Every field that this sentence settles. A sentence that supports two values settles neither. */
export function readAnswer(ticket: Ticket, words: string, turnId: string, at: Date): Found[] {
  const sameTurn = ticket.asked.at(-1)?.turnId === turnId;
  const next = decide(ticket);
  const question = sameTurn ? ticket.asked.at(-1)!.question : next === "no_price" ? null : next.question;
  if (question === null || question === "good_time") return [];
  const said = tidy(words);
  const open = (["materials", "fitting", "transport"] as const).filter((field) => ticket.quote[field] === null);
  const heard = { said, question, asked: question === "inclusions" ? open : [], at };
  const found: Found[] = [];

  const prices = new Set(readPrices(said).filter((p) => p.firm).map((p) => Math.max(...p.values)));
  // "Two fifty" is read as 250, not 2.50. The read-back says the full amount, so he can correct it.
  const [price] = prices;
  if (prices.size === 1 && price && !(question === "expiry" || question === "until_when")) found.push({ field: "amountMinor", value: price });

  for (const [field, values] of OPTIONS) {
    const supported = values.filter((value) => proofFor(field, value, heard));
    if (supported.length === 1) found.push({ field, value: supported[0]! });
  }

  if (question === "expiry" && proofFor("validUntil", "yes", heard)) {
    found.push({ field: "validUntil", value: "yes" });
  } else if (!READY.test(said)) {
    // "Next Friday" can be two dates. Take the earlier: the price surely holds until then.
    const dates = readDates(said, at).map((d) => d.date).filter((date) => date >= harareDate(at)).sort();
    const about = ["expiry", "until_when", "read_back", "correction"].includes(question) || /\b(?:until|till|valid|holds?|good for)\b/i.test(said);
    if (dates[0] && about) found.push({ field: "validUntil", value: dates[0] });
  } else {
    const days = readNumbers(said).filter((n) => /^(?:day|week)s?$/.test(n.unit ?? "")).map((n) => (n.values[0]! / 100) * (/^week/.test(n.unit!) ? 7 : 1));
    if (days.length === 1) found.push({ field: "leadTimeDays", value: days[0]! });
  }

  const condition = said.split(/[.;!?,]|\b(?:and|but)\b/i).map((part) => part.trim()).find((part) => CONDITION.test(part));
  if (condition) found.push({ field: "conditions", value: condition });
  return found.filter(({ field, value }) => proofFor(field, value, heard));
}

const WRONG: [QuoteField, RegExp][] = [
  ["amountMinor", /\b(?:price|amount|figure|money)\b/i],
  ["currency", /\bcurrency\b/i],
  ["basis", /\b(?:per met(?:re|er)|whole job|basis)\b/i],
  ["materials", /\bmaterials?\b/i],
  ["fitting", /\b(?:fitting|installation)\b/i],
  ["transport", /\b(?:transport|delivery)\b/i],
  ["validUntil", /\b(?:date|days?|week)\b/i],
];

/**
 * Handles everything the owner says in one turn, and returns the ticket ready for nextLine().
 * Sending the same turn twice changes nothing.
 * Set heardAll to false if the line before was cut short: a yes to half a read-back is not a yes.
 */
export function hear(ticket: Ticket, words: string, turnId: string, at: Date, heardAll = true): Ticket {
  // A turn that was already dealt with, such as a request sent twice.
  if (ticket.answers.some((a) => a.turnId === turnId && a.words === tidy(words))) return ticket;
  const found = readAnswer(ticket, words, turnId, at);
  const readBack = buildReadBack(ticket);
  if (readBack && !ticket.asked.some((a) => a.turnId === turnId) && found.length === 0 && !refuses(words)) {
    return confirm(ticket, readBack.digest, heardAll || asksToStop(words) ? words : "", turnId, at);
  }
  const correcting = readBack !== null || awaitingCorrection(ticket);
  const changes: { field: QuoteField | null; value: string | number | null }[] = [...found];
  if (found.length === 0 && correcting) {
    changes.push(...WRONG.filter(([, about]) => about.test(words)).map(([field]) => ({ field, value: null })));
  }
  if (changes.length === 0) changes.push({ field: null, value: null });
  return changes.reduce((t, { field, value }) => applyAnswer(t, field, value, words, turnId, at), ticket);
}

const awaitingCorrection = (ticket: Ticket): boolean => {
  if (ticket.state !== "talking") return false;
  const next = decide(ticket);
  return next !== "no_price" && next.question === "correction";
};

/** After his yes, in the same call: "no, wait" or another price takes the quote back. Anything else leaves it. */
export function hearAfterYes(ticket: Ticket, words: string, turnId: string, at: Date): Ticket {
  if (asksToStop(words)) return applyAnswer(ticket, null, null, words, turnId, at);
  return refuses(words) || readPrices(tidy(words)).length > 0 ? moveTo(ticket, "withdrawn") : ticket;
}
