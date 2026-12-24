// One request to one owner, from the buyer's click to a clear quote (DIALTONE.md, sections 3 and 4).
// Every function returns a new ticket, or the same one if nothing changed. None changes its input.

import type { Answer, Job, Quote, QuoteField, Ticket, TicketState } from "./contract.ts";
import { utc } from "./dates.ts";
import { proofFor } from "./evidence.ts";
import { buildReadBack } from "./lines.ts";
import { isCurrent, subtotal, totalStatus } from "./quote.ts";
import { decide, type Next } from "./rules.ts";
import { asksToStop, confirms, hasPhoneNumber, isBadTime, refuses, tidy } from "./words.ts";

export type TicketDetails = {
  ticketId: string;
  quoteId: string;
  businessSlug: string;
  businessName: string;
  channel: Quote["channel"];
  /** The quoteId of an older quote that this one takes the place of. */
  replaces?: string | null;
};

const LONGEST_JOB = 140;

/** Starts a ticket. Throws if the job is not known, because then no call may be placed. */
export function createTicket(job: Job, details: TicketDetails): Ticket {
  const item = typeof job.item === "string" ? job.item.trim() : "";
  if (item === "" || item.length > LONGEST_JOB || /[\u0000-\u001f\u007f]/.test(item)) {
    throw new RangeError(`job.item must be 1 to ${LONGEST_JOB} characters on one line`);
  }
  if (hasPhoneNumber(item)) throw new RangeError("job.item must not contain a phone number");
  const isCount = (n: unknown): boolean => Number.isSafeInteger(n) && (n as number) > 0;
  if (!isCount(job.quantity)) throw new RangeError("job.quantity must be a whole number above 0");
  for (const size of ["lengthMm", "areaMm2"] as const) {
    if (job[size] !== null && !isCount(job[size])) throw new RangeError(`job.${size} must be null or a whole number above 0`);
  }
  return {
    ticketId: details.ticketId,
    businessName: details.businessName,
    state: "requested",
    quote: {
      quoteId: details.quoteId,
      version: 1,
      businessSlug: details.businessSlug,
      channel: details.channel,
      job: { item, lengthMm: job.lengthMm, areaMm2: job.areaMm2, quantity: job.quantity },
      amountMinor: null,
      currency: null,
      basis: null,
      materials: null,
      fitting: null,
      transport: null,
      tax: null,
      conditions: null,
      leadTimeDays: null,
      validUntil: null,
      subtotalMinor: null,
      totalStatus: "incomplete",
      evidence: {},
      confirmedAt: null,
      replaces: details.replaces ?? null,
    },
    asked: [],
    answers: [],
  };
}

// Section 4, "Can move to".
const MOVES: Record<TicketState, TicketState[]> = {
  requested: ["placing", "cancelled"],
  placing: ["ringing", "no_answer", "unknown"],
  ringing: ["talking", "no_answer", "unknown"],
  talking: ["awaiting_yes", "no_price", "unknown", "withdrawn"],
  awaiting_yes: ["clear", "talking", "no_price", "unknown", "withdrawn"],
  clear: ["expired", "replaced", "withdrawn"],
  unknown: ["no_answer"], // a late update, and only if nobody had picked up
  no_answer: [], no_price: [], expired: [], replaced: [], withdrawn: [], cancelled: [],
};

/** States that come from outside the conversation. The rest are only ever reached by what he says. */
export type OutsideState = "placing" | "ringing" | "no_answer" | "unknown" | "replaced" | "withdrawn" | "cancelled";
const OUTSIDE: readonly TicketState[] = ["placing", "ringing", "no_answer", "unknown", "replaced", "withdrawn", "cancelled"];

/** Moves a ticket for a provider update or an admin. A move that is not allowed, or goes backwards, is ignored. */
export function moveTo(ticket: Ticket, state: OutsideState): Ticket {
  const pickedUp = ticket.asked.length > 0;
  const allowed = OUTSIDE.includes(state) && MOVES[ticket.state].includes(state) && !(ticket.state === "unknown" && pickedUp);
  return allowed ? { ...ticket, state } : ticket;
}

const FIELDS: readonly string[] = [
  "amountMinor", "currency", "basis", "materials", "fitting", "transport", "tax", "conditions", "leadTimeDays", "validUntil",
] satisfies QuoteField[];
const isField = (field: string | null): field is QuoteField => field !== null && FIELDS.includes(field);

const withTotals = (quote: Quote): Quote => ({ ...quote, subtotalMinor: subtotal(quote), totalStatus: totalStatus(quote) });

/** He said "stop calling me". It counts from any state, even over our goodbye. The server must also withdraw the business. */
const withdraw = (ticket: Ticket, answer: Answer): Ticket =>
  ticket.state === "withdrawn" ? ticket : { ...ticket, state: "withdrawn", answers: [...ticket.answers, answer] };

/**
 * Records one thing the owner said. If one sentence fills several fields, call this once for each, with the same turnId.
 * Use field null for speech that fills nothing, and "goodTime" ("yes" or "no") for the reply to the greeting.
 * This can never make a quote clear.
 */
export function applyAnswer(
  ticket: Ticket, field: string | null, value: string | number | null, words: string, turnId: string, at: Date,
): Ticket {
  const said = tidy(words);
  const kept = typeof value === "string" ? tidy(value) : value;
  const answer: Answer = { turnId, field, value: kept, words: said, at: utc(at), result: "speech" };
  if (asksToStop(words)) return withdraw(ticket, answer);

  const sameTurn = ticket.asked.at(-1)?.turnId === turnId;
  const inCall = ["ringing", "talking", "awaiting_yes"].includes(ticket.state);
  // One sentence can fill several fields in any order, so no_price is not final until his turn is over.
  if (!inCall && !(sameTurn && ticket.state === "no_price")) return ticket;
  // An old update sent again.
  if (!sameTurn && ticket.asked.some((a) => a.turnId === turnId)) return ticket;
  if (ticket.answers.some((a) => a.turnId === turnId && a.field === field && a.value === kept && a.words === said)) return ticket;

  // A new turn means the line before it was spoken, so it now counts towards the limits.
  const asked = sameTurn ? ticket.asked : [...ticket.asked, { ...(decide(ticket) as Next), turnId }];
  const { question } = asked.at(-1)!;

  if (question === "good_time") {
    const no = (field === "goodTime" && value === "no") || isBadTime(said);
    return { ...ticket, state: no ? "no_answer" : "talking", asked, answers: [...ticket.answers, answer] };
  }

  let { quote } = ticket;
  if (isField(field)) {
    const open = (["materials", "fitting", "transport"] as const).filter((f) => quote[f] === null);
    const proof = proofFor(field, value, { said, question, asked: question === "inclusions" ? open : [], at });
    const readBacks = asked.filter((a) => a.question === "read_back").length;
    const alreadySaved = ticket.answers.some((a) => a.turnId === turnId && a.field === field && a.result === "saved");
    if (proof) {
      answer.result = "saved";
      const evidence = { ...quote.evidence, [field]: { words: proof.words, turnId, at: utc(at) } };
      quote = withTotals({ ...quote, [field]: proof.value, evidence, version: readBacks + 1 });
    } else if (value === null && quote[field] !== null && !alreadySaved
      && (question === "correction" || (question === "read_back" && refuses(said)))) {
      // He says this part is wrong but not what it should be, so the old value must not survive.
      answer.result = "disputed";
      const { [field]: _gone, ...evidence } = quote.evidence;
      quote = withTotals({ ...quote, [field]: null, evidence, version: readBacks + 1 });
    }
  }

  const next: Ticket = { ...ticket, asked, quote, answers: [...ticket.answers, answer] };
  const line = decide(next);
  return { ...next, state: line === "no_price" ? "no_price" : line.question === "read_back" ? "awaiting_yes" : "talking" };
}

/**
 * The owner's reply to a read-back. This is the only code that can make a quote clear.
 * The digest must be from the latest read-back, and the reply must be a plain yes in a new turn.
 */
export function confirm(ticket: Ticket, digest: string, answer: string, turnId: string, at: Date): Ticket {
  const said = tidy(answer);
  if (asksToStop(answer)) return withdraw(ticket, { turnId, field: null, value: null, words: said, at: utc(at), result: "speech" });

  if (buildReadBack(ticket)?.digest !== digest) return ticket;
  // The "yes" that answered the last question cannot also answer a read-back he has not heard.
  if (ticket.asked.some((a) => a.turnId === turnId)) return ticket;
  if (!confirms(said)) return applyAnswer(ticket, null, null, answer, turnId, at);

  const heard: Pick<Ticket, "asked" | "answers"> = {
    asked: [...ticket.asked, { question: "read_back", repeat: false, turnId }],
    answers: [...ticket.answers, { turnId, field: null, value: null, words: said, at: utc(at), result: "speech" }],
  };
  const quote: Quote = {
    ...ticket.quote,
    confirmedAt: utc(at),
    evidence: { ...ticket.quote.evidence, confirmedAt: { words: said, turnId, at: utc(at) } },
  };
  // The last day can pass while he is still on the phone.
  return isCurrent(quote, at) ? { ...ticket, ...heard, quote, state: "clear" } : { ...ticket, ...heard, state: "no_price" };
}

/** Marks a clear quote as expired once its last day has passed. */
export const expireIfDue = (ticket: Ticket, now: Date): Ticket =>
  ticket.state === "clear" && !isCurrent(ticket.quote, now) ? { ...ticket, state: "expired" } : ticket;

/** The only quote a buyer may see: clear and still in date. Null means show no price at all. */
export const visibleQuote = (ticket: Ticket, now: Date): Quote | null =>
  ticket.state === "clear" && isCurrent(ticket.quote, now) ? ticket.quote : null;
