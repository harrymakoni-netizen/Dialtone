// The actions Dialtone's own agents can use on this page. agent-manifest.json loads this file.
// Each one calls the same code as the page's own buttons.

import { keyOf } from "./js/api.js";
import { Home } from "./js/home.js";
import { JOB, PRIVATE_KEY, reads, settled } from "./js/shared-actions.js";

/** Asks one owner for one price. The page's dialog comes first (site.js), and then a phone rings. */
const requestOwnerAnswer = {
  name: "request_owner_answer",
  description: "Ask one business for a price by ringing its owner once. Call find_businesses or get_business first and use its slug. The browser shows the visitor who will be rung and the exact question, and they decide. Returns a ticket at once, without waiting for the answer: call get_quote_status later. Returns ok false with a reason when no call can be made.",
  effect: "irreversible",
  availability: "local-only",
  slyData: { writes: [PRIVATE_KEY] },
  inputSchema: JOB,
  async execute(args) {
    const refusal = Home.ringRefusal(args);
    if (refusal) return { ok: false, reason: refusal };
    return settled(async () => {
      const ticket = await Home.ring(args);
      return { ok: true, ticketId: ticket.ticketId, state: ticket.state, note: "The page now follows this request.", sly_data: { [PRIVATE_KEY]: keyOf(ticket) } };
    });
  },
};

const approveQuote = {
  name: "approve_quote",
  description: "Record whether the visitor is interested in the clear quote on this page, or declines it. It is an expression of interest, not a purchase. Call get_quote_status first.",
  effect: "irreversible",
  availability: "local-only",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["decision"],
    properties: { decision: { type: "string", enum: ["interested", "declined"], description: "What the visitor decided." } },
  },
  async execute({ decision }) {
    const refusal = Home.decideRefusal();
    return refusal ? { ok: false, reason: refusal } : settled(() => Home.decide(decision));
  },
};

export function registerActions(actions) {
  for (const action of reads({ availability: "local-only", heldTicket: () => Home.refresh() })) actions.register(action);
  actions.register(requestOwnerAnswer);
  actions.register(approveQuote);
}
