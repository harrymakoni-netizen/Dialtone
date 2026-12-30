// The three reads that this page and partner sites share, and what an agent may be told.

import { api, readKey, seeTicket } from "./api.js";

/** The private field that holds the ticket. The runtime keeps it away from every model. */
export const PRIVATE_KEY = "dialtone_ticket";

export const JOB = {
  type: "object", additionalProperties: false, required: ["business", "item"],
  properties: {
    business: { type: "string", maxLength: 60, description: "The business's slug, from find_businesses." },
    item: { type: "string", minLength: 1, maxLength: 140, description: "The thing or job, in a few words, such as Sliding gate. No names, phone numbers or emails." },
    lengthMm: { type: "integer", minimum: 1, maximum: 10000000, description: "The length in millimetres, if the visitor gave one. 3 metres is 3000." },
    quantity: { type: "integer", minimum: 1, maximum: 999, description: "How many. 1 if the visitor did not say." },
  },
};

/** Runs something that Dialtone's server may refuse, and gives the agent the reason. */
export async function settled(work) {
  try {
    return await work();
  } catch (error) {
    return { ok: false, reason: error.message };
  }
}

/** What an agent may know about a ticket: a price only when the quote is clear. */
export function forAgents(ticket) {
  const { ticketId, state, simulated, relayed, business, job, missing, open, quote, rows, decision } = ticket;
  return {
    ok: true, ticketId, state, simulated, business: business.name, job, decision,
    meaning: {
      no_answer: "The owner did not pick up, was busy, or it was not a good time.", no_price: "The owner could not give one firm price.",
      unknown: "The call ended before the owner confirmed. It is not known why. Nobody is rung again.", clear: "The owner confirmed this exact quote.",
    }[state] ?? (open ? "The call is still going. There is no price yet." : "There is no current quote."),
    ...(relayed ? { howItWasAsked: "A person rang the real owner and read out Dialtone's questions. Say this with the price: Dialtone did not ring by itself." } : {}),
    ...(open ? { stillMissing: missing } : {}),
    quote: quote ? {
      lines: rows.map(({ label, text }) => `${label}: ${text}`), totalStatus: quote.totalStatus, validUntil: quote.validUntil,
      note: quote.totalStatus === "incomplete" ? "Call the sum a subtotal, and list what is extra or not confirmed." : "This is the full total.",
    } : null,
  };
}

const NO_INPUT = { type: "object", properties: {}, additionalProperties: false };

/** The reads, for this page or for the bridge that partner sites load. */
export function reads({ availability, callerOrigins, ticketCallers = callerOrigins, heldTicket }) {
  return [{
    name: "find_businesses",
    description: "List the businesses that can be asked for a price, with their trade, area, services and calling hours. Changes nothing. It has no prices: only the owner can give one.",
    effect: "read", availability, callerOrigins,
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        query: { type: "string", maxLength: 80, description: "Words to look for in the name, trade or services, such as welder. Leave it out for all." },
        area: { type: "string", maxLength: 80, description: "An area, such as Mbare. Leave it out for all." },
      },
    },
    execute: ({ query = "", area = "" }) => settled(async () => {
      const { businesses, callsOn } = await api("GET", "businesses");
      const has = (text, wanted) => text.toLowerCase().includes(wanted.trim().toLowerCase());
      const found = businesses.filter((b) => has(b.area, area) && query.trim().split(/\s+/).every((word) => has([b.name, b.trade, b.area, ...b.services].join(" "), word)));
      return { ok: true, liveCallsOn: callsOn, found: found.length, businesses: (found.length ? found : businesses).slice(0, 20), ...(found.length ? {} : { note: "Nothing matched, so this is the whole list." }) };
    }),
  }, {
    name: "get_business",
    description: "Read one business's public profile by its slug: trade, area, services, language, calling hours and whether it is a demo. Changes nothing.",
    effect: "read", availability, callerOrigins,
    inputSchema: { type: "object", additionalProperties: false, required: ["slug"], properties: { slug: { type: "string", maxLength: 60, description: "The slug from find_businesses." } } },
    execute: ({ slug }) => settled(async () => ({ ok: true, page: new URL(`../business.html?slug=${encodeURIComponent(slug)}`, import.meta.url).href, ...await api("GET", `businesses/${encodeURIComponent(slug)}`) })),
  }, {
    name: "get_quote_status",
    description: "Read how the visitor's request is going and, once the owner has confirmed it, the quote. Changes nothing. It needs no input: the page holds the ticket.",
    effect: "read", availability, callerOrigins: ticketCallers, slyData: { reads: [PRIVATE_KEY] },
    inputSchema: NO_INPUT,
    execute: (_args, context) => settled(async () => {
      const key = readKey(context?.slyData?.[PRIVATE_KEY]);
      const ticket = key ? await seeTicket(key) : await heldTicket();
      return ticket ? forAgents(ticket) : { ok: false, reason: "There is no request on this page yet." };
    }),
  }];
}
