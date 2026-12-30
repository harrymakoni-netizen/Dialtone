// What a buyer's page may know about a ticket.

import { expireIfDue, quoteRows, visibleQuote } from "@dialtone/quote-engine";
import type { Query } from "./db.ts";
import { Refusal } from "./http.ts";
import { hash, same } from "./secrets.ts";
import { load, save, type Stored } from "./store.ts";

export const OPEN = ["requested", "placing", "ringing", "talking", "awaiting_yes"];
const NEEDED = ["amountMinor", "currency", "basis", "materials", "fitting", "transport", "validUntil"] as const;

export function view({ ticket, decision }: Stored, now: Date) {
  const quote = visibleQuote(ticket, now);
  return {
    ticketId: ticket.ticketId,
    state: ticket.state,
    simulated: ticket.quote.channel === "simulated",
    /** A real owner, but a person made the call and read out the questions. */
    relayed: ticket.quote.channel === "relayed",
    business: { slug: ticket.quote.businessSlug, name: ticket.businessName },
    job: ticket.quote.job,
    open: OPEN.includes(ticket.state),
    /** Names only. A value is never shown before the owner has confirmed the whole quote. */
    missing: NEEDED.filter((field) => ticket.quote[field] === null),
    quote,
    rows: quote ? quoteRows(quote) : [],
    decision,
  };
}

/** Loads a ticket for someone holding its secret. A wrong ID and a wrong secret look the same. */
export async function loadWithSecret(query: Query, id: string, secret: string, now: Date, lock = false): Promise<Stored> {
  const stored = await load(query, id, lock);
  if (!stored || !same(hash(secret), stored.secretHash)) throw new Refusal(404, "not_found", "There is no ticket with that ID and secret.");
  const ticket = expireIfDue(stored.ticket, now);
  if (ticket !== stored.ticket) await save(query, stored.ticket, ticket, now);
  return { ...stored, ticket };
}
