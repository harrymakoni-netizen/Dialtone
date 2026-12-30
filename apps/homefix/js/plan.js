// The gate plan: one page, one project, one price that nobody has published.
// The material prices are invented, and the page says so.

import { askDialtone, DIALTONE, findWelder, readTicket } from "./dialtone.js";

const MATERIALS = [["Hinges, rollers and track", 4600], ["Primer and paint", 2150], ["Cement for the posts", 1300]]; // US cents
const LIVE = {
  requested: "Ringing the welder", placing: "Ringing the welder", ringing: "Ringing the welder", talking: "The welder is answering", awaiting_yes: "The welder is hearing the quote read back",
  no_answer: "No answer. The welder did not pick up, was busy, or it was not a good time.", no_price: "The welder could not give one firm price.",
  unknown: "We are not sure what happened on the call. Nobody will be rung again.", expired: "The quote has expired. Ask again.", replaced: "There is a newer quote for this job.",
  withdrawn: "The welder took the quote back.", cancelled: "The request was cancelled.",
};
const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;
const SAVED = "homefix_plan";

export class Plan {
  static lengthMm = 3000;
  static quantity = 1;
  static key = null;
  static ticket = null;
  static ended = new Set(); // tickets for an older size

  static gate() {
    return `${Plan.quantity === 1 ? "Sliding gate" : `${Plan.quantity} sliding gates`}, ${Plan.lengthMm / 1000} m`;
  }

  /** What the agents read. */
  static read() {
    const { ticket } = Plan;
    const quote = ticket?.quote;
    return {
      demonstration: "This is a demo site. The material prices are invented.",
      gate: { item: "Sliding gate", lengthMm: Plan.lengthMm, quantity: Plan.quantity },
      materials: MATERIALS.map(([name, cents]) => ({ name, price: dollars(cents) })),
      gatePrice: quote ? { from: ticket.business.name, simulated: ticket.simulated, callMadeByAPerson: ticket.relayed, state: ticket.state, totalStatus: quote.totalStatus, lines: ticket.rows.map((r) => `${r.label}: ${r.text}`) } : "missing",
      request: ticket ? { state: ticket.state, meaning: quote ? "The welder confirmed this exact quote." : LIVE[ticket.state] } : null,
      subtotalSoFar: Plan.sum().text,
      partner: { name: "Dialtone", link: `${DIALTONE}/`, does: "Rings a welder who has agreed to take calls, and shares the price once they confirm it." },
    };
  }

  static update({ lengthMm = Plan.lengthMm, quantity = Plan.quantity }) {
    if (!Number.isInteger(lengthMm) || lengthMm < 500 || lengthMm > 12000) return { ok: false, reason: "The gate must be from 0.5 to 12 metres long." };
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 5) return { ok: false, reason: "The plan takes 1 to 5 gates." };
    const changed = lengthMm !== Plan.lengthMm || quantity !== Plan.quantity;
    Plan.lengthMm = lengthMm;
    Plan.quantity = quantity;
    if (changed && Plan.key) {
      Plan.ended.add(Plan.key);
      Plan.key = Plan.ticket = null;
    }
    Plan.save();
    Plan.draw();
    return { ok: true, gate: Plan.gate(), note: changed ? "The gate changed, so any older quote was removed." : "Nothing changed." };
  }

  /** Never adds two currencies, and never calls an unfinished sum a total. */
  static sum() {
    const parts = MATERIALS.reduce((all, [, cents]) => all + cents, 0);
    const quote = Plan.ticket?.quote;
    if (!quote) return { label: "Subtotal, without the gate", text: dollars(parts) };
    if (quote.currency !== "USD") return { label: "Subtotal, without the gate", text: `${dollars(parts)} (the gate is priced in ZiG, so it is not added)` };
    return { label: quote.totalStatus === "complete" ? "Total" : "Subtotal", text: dollars(parts + quote.subtotalMinor) };
  }

  /** Follows a ticket from the button or from the assistant. Repeats are ignored. */
  static follow(key) {
    if (!key || key === Plan.key || Plan.ended.has(key)) return;
    if (Plan.key) Plan.ended.add(Plan.key);
    Plan.key = key;
    Plan.ticket = null;
    Plan.save();
    Plan.look(key);
  }

  static async look(key) {
    if (key !== Plan.key) return;
    let wait = 3000;
    try {
      const ticket = await readTicket(key);
      if (key !== Plan.key) return;
      Plan.ticket = ticket;
      Plan.tell("");
      if (!ticket.open) wait = ticket.quote ? 15000 : 0;
    } catch (error) {
      if (key !== Plan.key) return;
      Plan.tell(error.message);
      if (/no longer/.test(error.message)) wait = 0;
    }
    Plan.draw();
    if (wait) setTimeout(Plan.look, wait, key);
  }

  static tell(message) {
    const box = document.querySelector("#plan-problem");
    box.textContent = message;
    box.hidden = !message;
  }

  static save() {
    try { sessionStorage.setItem(SAVED, JSON.stringify([Plan.lengthMm, Plan.quantity, Plan.key])); } catch { /* the plan still works */ }
  }

  static drawn = "";
  static draw() {
    const now = JSON.stringify([Plan.lengthMm, Plan.quantity, Plan.ticket]);
    if (now === Plan.drawn) return;
    Plan.drawn = now;
    const { ticket } = Plan;
    const make = (tag, text, className) => Object.assign(document.createElement(tag), { textContent: text, className: className ?? "" });
    const row = (name, price, className) => {
      const tr = make("tr", "", className);
      const th = make("th", name);
      th.scope = "row";
      const td = document.createElement("td");
      td.append(...[price].flat());
      tr.append(th, td);
      return tr;
    };
    const tags = ticket?.simulated ? [make("span", "Simulated", "tag")] : ticket?.relayed ? [make("span", "Call made by a person", "tag")] : [];
    let gate;
    if (ticket?.quote) {
      gate = [make("strong", ticket.rows.find((r) => /total/i.test(r.label)).text), make("span", ` ${ticket.quote.totalStatus === "complete" ? "" : "subtotal"}`),
        ...tags];
    } else gate = [make("span", ticket?.open ? `${LIVE[ticket.state]}…` : "No price yet", "waiting"), ...tags];
    document.querySelector("#plan-rows").replaceChildren(row(Plan.gate(), gate, "gate"), ...MATERIALS.map(([name, cents]) => row(name, dollars(cents))));
    const sum = Plan.sum();
    document.querySelector("#plan-sum").replaceChildren(row(sum.label, sum.text));

    const status = document.querySelector("#plan-status");
    const details = [];
    if (ticket?.quote) {
      details.push(make("h3", `${ticket.business.name} confirmed this quote`));
      const list = document.createElement("dl");
      for (const { label, text } of ticket.rows) list.append(make("dt", label), make("dd", text));
      details.push(list);
    } else if (ticket) details.push(make("p", ticket.open ? "The price fills in by itself when the welder confirms it." : LIVE[ticket.state]));
    status.replaceChildren(...details);
    document.querySelector("#ask").disabled = Boolean(ticket?.open);
    document.querySelector("#metres").value = Plan.lengthMm / 1000;
    document.querySelector("#quantity").value = Plan.quantity;
  }

  /** Opens a ticket from a link. The part after # is never sent to a server, and it leaves the address bar at once. */
  static async open(key) {
    history.replaceState(null, "", location.pathname);
    try {
      const { job } = (await readTicket(key)) ?? {};
      if (!job) return;
      if (!/sliding gate/i.test(job.item) || !job.lengthMm || !Plan.update(job).ok) return Plan.tell("That quote is for a different job, so it does not fit this plan.");
      Plan.follow(key);
    } catch (error) { Plan.tell(error.message); }
  }

  static start() {
    try {
      const [lengthMm, quantity, key] = JSON.parse(sessionStorage.getItem(SAVED)) ?? [];
      if (lengthMm) Object.assign(Plan, { lengthMm, quantity });
      if (key) { Plan.key = key; Plan.look(key); }
    } catch { /* nothing saved */ }
    Plan.draw();
    if (location.hash.length > 1) Plan.open(location.hash.slice(1));
    document.querySelector("#gate-form").addEventListener("change", (event) => {
      const form = event.currentTarget;
      const result = Plan.update({ lengthMm: Math.round(Number(form.elements.metres.value.replace(",", ".")) * 1000), quantity: Number(form.elements.quantity.value) });
      Plan.tell(result.ok ? "" : result.reason);
    });
    document.querySelector("#gate-form").addEventListener("submit", (event) => event.preventDefault());
    // Find the welder before the click, so that the window opens inside it.
    let welder = null;
    findWelder().then((found) => { welder = found; }).catch(() => {});
    document.querySelector("#ask").addEventListener("click", async () => {
      if (!welder) {
        findWelder().then((found) => { welder = found; }).catch(() => {});
        Plan.tell("Dialtone has no welder to ask right now. Try again in a moment.");
        return;
      }
      Plan.tell("");
      try {
        Plan.follow(await askDialtone({ business: welder.slug, item: "Sliding gate", lengthMm: Plan.lengthMm, quantity: Plan.quantity }));
      } catch (error) { Plan.tell(error.message); }
    });
  }
}

if (typeof window !== "undefined") Plan.start();
