// One ticket on a page: the live card, the buyer's decision and the receipt.

import { checkReceipt } from "../shared/receipt.js";
import { api, follow } from "./api.js";
import { quoteCard } from "./card.js";
import { el } from "./dom.js";

/** Follows a ticket and keeps the box up to date. Returns { update, stop }. */
export function ticketView(box, key) {
  const live = el("div", { "aria-live": "polite", "aria-atomic": "false" }, el("p", {}, "Loading the ticket…"));
  const more = el("div");
  const problem = el("p", { class: "notice", role: "status", hidden: true });
  box.replaceChildren(live, more, problem);
  let shown = "";
  const update = (ticket) => {
    problem.hidden = true;
    const { says: _says, turn: _turn, ended: _ended, secret: _secret, ...view } = ticket;
    if (JSON.stringify(view) === shown) return;
    shown = JSON.stringify(view);
    live.replaceChildren(quoteCard(ticket));
    more.replaceChildren(...(ticket.quote ? [decision(key, ticket, update), receipt(key)] : ticket.open ? [] : [again(ticket)]));
  };
  const stop = follow(key, update, (error) => { problem.textContent = error.message; problem.hidden = false; });
  return { update, stop };
}

const again = (ticket) => el("p", { class: "buttons" }, el("a", { class: "button", href: `business.html?slug=${ticket.business.slug}` }, "Ask again"));

function decision(key, ticket, update) {
  if (ticket.decision) return el("p", { class: "notice" }, ticket.decision === "interested" ? "You said you are interested. This is not a purchase." : "You said no to this quote.");
  const problem = el("p", { class: "notice", role: "alert", hidden: true });
  const choose = (choice) => async () => {
    try { update(await api("POST", `tickets/${key.id}/decision`, { secret: key.secret, body: { decision: choice } })); }
    catch (error) { problem.textContent = error.message; problem.hidden = false; }
  };
  return el("div", {}, el("div", { class: "buttons" }, el("button", { class: "main", type: "button", onclick: choose("interested") }, "I’m interested"),
    el("button", { type: "button", onclick: choose("declined") }, "No, thanks")), el("p", { class: "small soft" }, "Saying yes shows interest. It is not a purchase."), problem);
}

function receipt(key) {
  const box = el("div");
  const details = el("details", {}, el("summary", {}, "Receipt"), box);
  details.addEventListener("toggle", async () => {
    if (!details.open || box.childElementCount) return;
    box.replaceChildren(el("p", {}, "Loading the receipt…"));
    try {
      const signed = await api("GET", `receipts/${key.id}`, { secret: key.secret });
      box.replaceChildren(receiptCheck(signed));
    } catch (error) {
      box.replaceChildren(el("p", { class: "notice" }, error.message));
    }
  });
  return details;
}

/** Shows a receipt that can be edited, and checks it in this browser with Dialtone's public key. */
function receiptCheck(signed) {
  const text = el("textarea", { id: "receipt-text", rows: 12, spellcheck: "false" });
  text.value = JSON.stringify(signed, null, 2);
  const result = el("p", { class: "notice", role: "status" }, "Not checked yet.");
  const check = async () => {
    try {
      const { publicKey } = await api("GET", "receipts/key");
      const key = await crypto.subtle.importKey("jwk", publicKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      let parsed = null;
      try { parsed = JSON.parse(text.value); } catch { /* not readable, so it fails the check */ }
      result.textContent = await checkReceipt(parsed, key)
        ? "This receipt matches. Dialtone recorded exactly this quote, and nobody has edited it."
        : "This receipt does not match. Something in it was changed.";
    } catch (error) {
      result.textContent = error.message;
    }
  };
  return el("div", {},
    el("p", { class: "small" }, "It shows that Dialtone recorded this quote and that nobody edited it. It does not prove that the owner’s words were true. Change one character and check again."),
    el("label", { for: "receipt-text" }, "Receipt"), text, el("div", { class: "buttons" }, el("button", { type: "button", onclick: check }, "Check this receipt")), result);
}
