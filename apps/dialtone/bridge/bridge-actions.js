// What Dialtone shares with other sites' agents. The public profiles are open to every site.
// Asking an owner is only for the named partners, and it happens in Dialtone's own window.

import { keyOf } from "../js/api.js";
import { askToRing } from "../js/call-window.js";
import { api } from "../js/api.js";
import { el } from "../js/dom.js";
import { rememberPlay } from "../js/phone.js";
import { JOB, PRIVATE_KEY, reads, settled } from "../js/shared-actions.js";
import { PARTNERS } from "../js/sites.js";

const openCallWindow = {
  name: "open_call_window",
  description: "Open Dialtone's own window, where the visitor sees who will be asked and the exact question, and clicks to ring the owner or cancels. Call get_business first and use its slug. Returns a ticket at once, without waiting for the owner's answer: call get_quote_status later. Returns ok false if the visitor cancels.",
  effect: "irreversible",
  availability: "bridge",
  callerOrigins: PARTNERS, // never "*"
  confirmsInWindow: true,
  slyData: { writes: [PRIVATE_KEY] },
  inputSchema: JOB,
  execute: ({ business: slug, item, lengthMm = null, quantity = 1 }, context) => settled(async () => {
    const business = await api("GET", `businesses/${encodeURIComponent(slug)}`);
    const caller = new URL(context.callerOrigin);
    const box = el("div", {}, el("p", {}, "Loading…"));
    const sheet = el("link", { rel: "stylesheet", href: new URL("../styles.css", import.meta.url).href });
    document.title = "Ask an owner · Dialtone";
    document.head.append(sheet, el("meta", { name: "viewport", content: "width=device-width, initial-scale=1" }));
    document.body.replaceChildren(
      el("header", { class: "top" }, el("div", { class: "wrap" }, el("span", { class: "brand" }, "Dialtone"))),
      el("main", { class: "wrap" }, el("p", { class: "soft" }, `${caller.host} asked Dialtone to get a price for you.`), box));

    // A simulated call opens in its own window, made inside the click, because this one closes.
    let playWindow = null;
    const ticket = await askToRing(box, { business, job: { item, lengthMm, areaMm2: null, quantity }, callerOrigin: context.callerOrigin },
      () => { playWindow = window.open("", "_blank"); });
    if (!ticket) return { ok: false, reason: "The visitor cancelled in Dialtone's window. Nobody was rung." };
    if (ticket.simulated) {
      rememberPlay(ticket);
      const address = new URL(`../ticket.html#${keyOf(ticket)}`, import.meta.url).href;
      if (playWindow) playWindow.location.href = address;
    }
    box.replaceChildren(el("h2", {}, ticket.simulated ? "The simulated call has started" : "Your request was sent"), el("p", {}, `${caller.host} will show the answer. This window closes now.`));
    return {
      ok: true, ticketId: ticket.ticketId, state: ticket.state, simulated: ticket.simulated,
      note: "The calling page now follows this request and shows the quote when the owner confirms it.",
      sly_data: { [PRIVATE_KEY]: keyOf(ticket) },
    };
  }),
};

export function registerActions(actions) {
  const none = async () => null;
  for (const action of reads({ availability: "bridge", callerOrigins: ["*"], ticketCallers: PARTNERS, heldTicket: none })) actions.register(action);
  actions.register(openCallWindow);
}
