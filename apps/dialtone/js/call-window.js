// The last step before a phone rings: who, the exact words, and one click. It is used on Dialtone's own
// pages and in the window that partner sites open.

import { jobQuestion } from "../shared/job.js";
import { api, ringOwner, startPlay } from "./api.js";
import { el } from "./dom.js";

/**
 * Shows the choice inside a box. The promise gives the new ticket, or null if the buyer cancels.
 * onPlay runs inside the click, so that it may open a window.
 */
export function askToRing(box, { business, job, callerOrigin }, onPlay = () => {}) {
  return new Promise((resolve) => {
    const problem = el("p", { class: "notice", role: "alert", hidden: true });
    const request = { business: business.slug, ...job, ...(callerOrigin ? { callerOrigin } : {}) };
    const run = async (event, start, words) => {
      // Only a real click by a person counts, not one made by a script.
      if (!event.isTrusted) return;
      const buttons = [...box.querySelectorAll("button")];
      const before = event.target.textContent;
      for (const button of buttons) button.disabled = true;
      event.target.textContent = words;
      try {
        resolve(await start(request));
      } catch (error) {
        // Nothing here tries again by itself.
        problem.textContent = error.message;
        problem.hidden = false;
        event.target.textContent = before;
        for (const button of buttons) button.disabled = button === ring;
      }
    };
    const ring = el("button", { class: "main", type: "button", onclick: (event) => run(event, ringOwner, "Ringing…") }, "Ring the owner");
    const play = el("button", { type: "button", onclick: (event) => { if (event.isTrusted) onPlay(); return run(event, startPlay, "Starting…"); } }, "Play the owner (simulated)");
    const cancel = el("button", { type: "button", onclick: () => resolve(null) }, "Cancel");
    const buttons = el("div", { class: "buttons" }, cancel);
    const effect = el("p", { "aria-live": "polite" }, "Checking whether calls are on…");
    box.replaceChildren(
      el("h2", { id: "ask-title", tabindex: "-1" }, `Ask ${business.name}?`),
      el("dl", { class: "facts" }, el("dt", {}, "Who will be asked"), el("dd", {}, `${business.name}, ${business.trade}, ${business.area}`)),
      el("p", { class: "small soft" }, "What the owner will hear"), el("blockquote", {}, `“${jobQuestion(job)}”`), effect, problem, buttons);
    box.querySelector("h2").focus();
    canRing(business).then(({ yes, why }) => {
      effect.textContent = yes ? "The owner’s phone rings once, straight away. This cannot be undone. You can ask for one price at a time." : why;
      buttons.prepend(...(yes ? [ring, play] : [play]));
      if (!yes) play.classList.add("main");
    });
  });
}

/** Whether a phone could ring for this business now. The server checks again. */
export async function canRing(business) {
  if (business.isDemo) return { yes: false, why: "This is a demo business with no phone. You can answer as the owner yourself, to see how it works." };
  const { callsOn } = await api("GET", "businesses").catch(() => ({ callsOn: false }));
  return callsOn ? { yes: true } : { yes: false, why: "Live calls are switched off, so no phone will ring. You can answer as the owner yourself, to see how it works." };
}

/** The same choice in a dialog on Dialtone's own pages. */
export async function askInDialog(details) {
  const box = el("div");
  const dialog = el("dialog", { "aria-labelledby": "ask-title" }, box);
  document.body.append(dialog);
  dialog.showModal();
  const closed = new Promise((resolve) => dialog.addEventListener("close", () => resolve(null)));
  const ticket = await Promise.race([askToRing(box, details), closed]);
  dialog.remove();
  return ticket;
}
