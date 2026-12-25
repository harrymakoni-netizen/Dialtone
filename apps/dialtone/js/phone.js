// The owner's phone in play mode: the real questions, with typed answers. Nothing here can ring a phone.

import { api } from "./api.js";
import { el } from "./dom.js";

const IDEAS = {
  "Is now a good time?": ["Yes, go ahead", "Not now"],
  "How much would you charge?": ["Eighty", "Eighty US, per metre", "It depends"],
  "Can you give me one price": ["Eighty", "It depends"],
  "What does that price cover?": ["That's per metre, with the steel, but fitting is separate", "Everything", "Just the gate"],
  "Is that US dollars or ZiG?": ["US dollars", "ZiG"],
  "Is that for the whole job": ["The whole job", "Per metre"],
  "Does that include": ["Yes", "Transport is extra", "I'm not sure"],
  "for seven days?": ["Yes", "Only until Friday"],
  "Until when?": ["Friday", "I don't know"],
  "Is that right?": ["Yes, that's right", "No, ninety", "No"],
  "What should I change?": ["The price is ninety", "Fitting is included"],
};
const saved = (id) => `dialtone_play_${id}`;

/** Remembers what was said, so that a reload does not lose the call. */
export function rememberPlay(ticket, log = [{ who: "Dialtone", text: ticket.says }]) {
  const call = { says: ticket.says, ended: ticket.ended, turn: ticket.turn, log, picked: log.length > 1 };
  try { sessionStorage.setItem(saved(ticket.ticketId), JSON.stringify(call)); } catch { /* the call still works */ }
  return call;
}
function recall(id) {
  try { return JSON.parse(sessionStorage.getItem(saved(id))); } catch { return null; }
}

/** Draws the phone and runs the call. onChange gets the ticket after each answer. */
export function phone(box, key, ticket, onChange) {
  let call = recall(key.id);
  const top = el("header", {}, el("span", { class: "tag" }, "Simulated"), el("h2", {}, ticket.business.name), el("p", { class: "small soft" }, "You are the owner. No real phone is ringing."));
  const body = el("div");
  const problem = el("p", { class: "notice", role: "alert", hidden: true });
  box.replaceChildren(el("section", { class: "phone", "aria-label": "The owner's phone, simulated" }, top, body, problem));

  const answer = async (said) => {
    problem.hidden = true;
    for (const control of body.querySelectorAll("button, input")) control.disabled = true;
    try {
      const reply = await api("POST", `play/${key.id}/answer`, { secret: key.secret, body: { turn: call.turn, ...said } });
      const log = [...call.log, ...(said.words ? [{ who: "You", text: said.words }] : []), ...(reply.says ? [{ who: "Dialtone", text: reply.says }] : [])];
      call = rememberPlay(reply, log);
      onChange(reply);
    } catch (error) {
      problem.textContent = error.message;
      problem.hidden = false;
    }
    draw(true);
  };

  const draw = (focus) => {
    if (!call) {
      body.replaceChildren(el("p", {}, "This call was started in another tab."));
      return;
    }
    if (!call.picked && !call.ended) {
      const pick = el("button", { class: "main", type: "button", onclick: () => { call.picked = true; draw(true); } }, "Answer");
      body.replaceChildren(el("h3", {}, "Dialtone is calling…"), el("div", { class: "buttons" }, pick, el("button", { type: "button", onclick: () => answer({ hangUp: true }) }, "Don’t answer")));
      return;
    }
    const log = el("ol", { class: "talk", "aria-live": "polite" }, ...call.log.map(({ who, text }) => el("li", who === "You" ? { class: "owner" } : {}, el("span", { class: "who" }, who), text)));
    if (call.ended) {
      body.replaceChildren(log, el("p", {}, el("strong", {}, "Call ended.")), el("a", { class: "button", href: "play.html" }, "Play again"));
      return;
    }
    const words = el("input", { id: "said", name: "said", maxlength: 500, autocomplete: "off", required: true });
    const form = el("form", {}, el("label", { for: "said" }, "Your answer"), words, el("div", { class: "buttons" },
      el("button", { class: "main" }, "Say it"), el("button", { type: "button", onclick: () => answer({ hangUp: true }) }, "Hang up")));
    form.addEventListener("submit", (event) => { event.preventDefault(); if (words.value.trim()) answer({ words: words.value.trim() }); });
    const ideas = Object.entries(IDEAS).findLast(([question]) => call.says.includes(question))?.[1] ?? [];
    body.replaceChildren(log, el("div", { class: "quick", role: "group", "aria-label": "Quick answers" },
      ...[...ideas, "Stop calling me"].map((text) => el("button", { type: "button", onclick: () => answer({ words: text }) }, text))), form);
    if (focus) words.focus({ preventScroll: true });
    log.lastChild?.scrollIntoView?.({ block: "nearest" });
  };
  draw(false);
}
