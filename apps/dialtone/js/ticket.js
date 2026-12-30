import { held, hold, readKey, seeTicket } from "./api.js";
import { el } from "./dom.js";
import { phone } from "./phone.js";
import { ticketView } from "./ticket-view.js";

// The part after # is never sent to a server. It moves out of the address bar straight away.
const given = location.hash.slice(1);
if (readKey(given)) {
  hold(given);
  if (held() === given) history.replaceState(null, "", location.pathname);
}
const key = readKey(given) ?? readKey(held());
const [buyer, owner] = ["#buyer", "#owner"].map((id) => document.querySelector(id));
const buttons = [...document.querySelectorAll(".switch button")];

function choose(name) {
  buyer.hidden = name !== "buyer";
  owner.hidden = name !== "owner";
  for (const button of buttons) button.setAttribute("aria-pressed", String(button.value === name));
}
for (const button of buttons) button.addEventListener("click", () => choose(button.value));

if (!key) {
  document.querySelector("#views").replaceChildren(el("p", {}, "There is no ticket open in this tab."), el("a", { class: "button", href: "./#businesses-title" }, "Ask for a price"));
} else {
  const view = ticketView(buyer.querySelector("div"), key);
  choose("buyer");
  try {
    const ticket = await seeTicket(key);
    const box = owner.querySelector("div");
    if (ticket.simulated) {
      document.querySelector("#views").classList.add("both-views");
      phone(box, key, ticket, view.update);
      choose("owner");
    } else {
      box.replaceChildren(el("p", {}, ticket.relayed ? `A person rang ${ticket.business.name}, read out Dialtone’s questions and typed the exact answers.` : `${ticket.business.name} is answering on an ordinary phone. There is nothing for the owner to install, open or type.`));
    }
  } catch { /* the buyer's side already says what is wrong */ }
}
