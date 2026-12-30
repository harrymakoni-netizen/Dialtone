// The quote card. Every state has its own words and its own picture, so it never depends on colour.

import { describeJob } from "../shared/job.js";
import { el, icon } from "./dom.js";

const NAMES = {
  amountMinor: "One price", currency: "US dollars or ZiG", basis: "What the price is for", materials: "Materials",
  fitting: "Fitting", transport: "Transport", validUntil: "How long it lasts",
};
const STATES = {
  requested: ["ringing", "phone", "Ringing the owner", "The call is being placed."],
  placing: ["ringing", "phone", "Ringing the owner", "The call is being placed."],
  ringing: ["ringing", "phone", "Ringing the owner", "Waiting for them to pick up."],
  talking: ["checking", "look", "Checking the price", "The owner is answering. No price is shown until they confirm all of it."],
  awaiting_yes: ["checking", "look", "Reading it back", "The owner is hearing the whole quote. It appears here only if they say yes."],
  clear: ["clear", "tick", "Clear quote", "The owner heard all of this and said yes."],
  no_answer: ["no-answer", "missed", "No answer", "The owner did not pick up, was busy, or it was not a good time."],
  no_price: ["no-price", "noprice", "No clear price", "The owner could not give one firm price."],
  unknown: ["unknown", "unsure", "We are not sure what happened", "The call ended before the owner confirmed. We will not ring again."],
  expired: ["expired", "clock", "This quote has expired", "Its last day has passed. Ask again for a current price."],
  replaced: ["expired", "clock", "Replaced by a newer quote", "The owner has given a newer price for this job."],
  withdrawn: ["withdrawn", "stop", "Taken back", "The owner took this back. No price is shown."],
  cancelled: ["withdrawn", "stop", "Cancelled", "This request was cancelled before any call."],
};
const FIELD_OF = { Price: "amountMinor", Materials: "materials", Fitting: "fitting", Transport: "transport", Tax: "tax", Condition: "conditions", "Ready in": "leadTimeDays", "Good until": "validUntil" };

/** Draws a ticket as the server describes it. */
export function quoteCard(ticket) {
  const [look, picture, title, sentence] = STATES[ticket.state] ?? STATES.unknown;
  const card = el("article", { class: "card", "data-state": look, "data-live": ticket.open, "aria-label": `Quote from ${ticket.business.name}` },
    el("div", { class: "card-top" }, icon(picture),
      el("div", {}, el("h3", {}, title), el("p", { class: "small" }, sentence)),
      ticket.simulated ? el("span", { class: "tag" }, "Simulated") : null),
    el("dl", {}, line("From", ticket.business.name), ticket.relayed ? line("How", "Real owner, call made by a person") : null, line("Job", describeJob(ticket.job))));
  if (ticket.open) card.append(steps(ticket));
  if (ticket.quote) {
    const list = card.querySelector("dl");
    for (const { label, text } of ticket.rows) list.append(line(label, text, words(ticket.quote, label)));
    if (ticket.quote.totalStatus === "incomplete") {
      card.append(el("p", { class: "small soft card-note" }, "This is a subtotal. Anything marked extra or not confirmed could add to it."));
    }
  }
  return card;
}

function line(label, text, said) {
  const row = el("div", label === "Total" || label === "Subtotal" ? { class: "sum" } : {}, el("dt", {}, label), el("dd", text === "Not confirmed" ? { class: "unsure" } : {}, text));
  if (said) row.lastChild.append(el("span", { class: "said" }, `“${said}”`));
  return row;
}

/** The owner's own words for one row, each said once. They are private to this buyer. */
function words({ evidence }, label) {
  const fields = label === "Price" ? ["amountMinor", "currency", "basis"] : [FIELD_OF[label]];
  return [...new Set(fields.map((field) => evidence[field]?.words).filter(Boolean))].join("” “");
}

function steps({ state, missing }) {
  const talking = state === "talking" || state === "awaiting_yes";
  const step = (when, text) => el("li", { class: when }, icon(when === "done" ? "tick" : when === "now" ? "look" : "dot"), el("span", {}, text, when === "done" ? el("span", { class: "skip" }, " (settled)") : null));
  const list = el("ul", { class: "steps", "aria-label": "What Dialtone is settling" }, step(talking ? "done" : "now", talking ? "The owner picked up" : "Waiting for the owner"));
  for (const [field, name] of Object.entries(NAMES)) list.append(step(!talking ? "later" : missing.includes(field) ? "later" : "done", name));
  list.append(step(state === "awaiting_yes" ? "now" : "later", "The owner’s yes to the whole quote"));
  return list;
}
