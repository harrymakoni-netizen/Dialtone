// The team's page: add an owner, then ring them on an ordinary phone and type what they say.
// The admin secret stays in this page's memory. The server checks it on every request.

import { api, hold, keyOf } from "./api.js";
import { el } from "./dom.js";
import { jobForm } from "./job-form.js";
import { phone, rememberPlay } from "./phone.js";
import { PARTNERS } from "./sites.js";
import { ticketView } from "./ticket-view.js";

const find = (id) => document.querySelector(`#${id}`);
const problem = find("problem");
let secret = "";
const ask = (path, body) => api("POST", path, { secret, body });
const admin = (body) => ask("admin/businesses", body);

/** Runs one step and shows what went wrong, if anything did. */
const step = (work) => async (event) => {
  event.preventDefault();
  problem.hidden = true;
  const button = event.submitter ?? event.currentTarget;
  button.disabled = true;
  try { await work(event); } catch (error) {
    problem.textContent = error.message;
    problem.hidden = false;
    problem.scrollIntoView({ block: "nearest" });
  }
  button.disabled = false;
};
const field = (id, label, attributes = {}) => el("div", { class: "field" }, el("label", { for: id }, label), el("input", { id, name: id, required: true, autocomplete: "off", ...attributes }));
const tick = (id, label, value = "yes") => el("p", {}, el("label", { for: id }, el("input", { id, name: id, type: "checkbox", value }), ` ${label}`));

find("unlock").addEventListener("submit", step(async () => {
  secret = find("secret").value;
  // A harmless question that only the right secret gets an answer to.
  await admin({ action: "preview", slug: "demo-welding-mbare" });
  find("unlock").hidden = true;
  find("work").hidden = false;
  drawAdd();
  await drawOwners();
}));

async function drawOwners() {
  const owners = (await api("GET", "businesses")).businesses.filter((b) => !b.isDemo);
  const choices = (id) => el("div", { class: "field" }, el("label", { for: id }, "Owner"), el("select", { id, name: id }, ...owners.map((b) => el("option", { value: b.slug }, `${b.name}, ${b.trade}, ${b.callHours.start} to ${b.callHours.end}`))));
  if (!owners.length) {
    for (const id of ["call", "remove"]) find(id).replaceChildren(el("p", {}, "No real owners yet. Add one below first."));
    return;
  }
  const { form, read, show } = jobForm({ item: "Sliding gate", lengthMm: 3000 }, "Get the first line");
  form.prepend(choices("owner"));
  form.addEventListener("submit", step(async () => {
    let job;
    try { job = read(); show(""); } catch (error) { return show(error.message); }
    startCall(await ask("relay", { business: form.elements.owner.value, ...job }));
  }));
  find("call").replaceChildren(form);

  const remove = el("form", {}, choices("gone"), tick("sure", "Yes, remove this owner and stop all calls to them"), el("button", {}, "Remove"));
  remove.elements.sure.required = true;
  remove.addEventListener("submit", step(async () => {
    await ask("admin/stop", { slug: remove.elements.gone.value });
    await drawOwners();
  }));
  find("remove").replaceChildren(remove);
}

function startCall(ticket) {
  const key = { id: ticket.ticketId, secret: ticket.secret };
  hold(keyOf(ticket));
  rememberPlay(ticket);
  const [call, buyer] = [el("div"), el("div")];
  const isGate = /sliding gate/i.test(ticket.job.item) && ticket.job.lengthMm;
  find("call").replaceChildren(el("div", { class: "split" }, call, el("section", {}, el("h3", {}, "What the buyer sees"), buyer,
    el("div", { class: "buttons" },
      isGate ? el("a", { class: "button", href: `${PARTNERS[0]}/#${keyOf(ticket)}`, target: "_blank", rel: "noopener noreferrer" }, "Show it on HomeFix") : null,
      el("button", { type: "button", onclick: () => { view.stop(); drawOwners(); } }, "Make another call")))));
  const view = ticketView(buyer, key);
  phone(call, key, ticket, view.update, { operator: true, path: `relay/${key.id}/answer`, secret: () => secret });
}

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
function drawAdd() {
  const form = el("form", { class: "panel" },
    field("name", "Business name", { maxlength: 80 }),
    el("div", { class: "row" }, field("trade", "Trade", { maxlength: 60, placeholder: "Welder" }), field("area", "Area", { maxlength: 80, placeholder: "Mbare, Harare" })),
    field("services", "Services, with commas between them", { placeholder: "Sliding gates, Burglar bars" }),
    field("number", "Their phone number, with country code", { type: "tel", placeholder: "+263…" }),
    el("div", { class: "row" }, field("from", "Calls from", { type: "time", value: "08:00" }), field("until", "Calls until", { type: "time", value: "17:00" })),
    el("fieldset", {}, el("legend", {}, "Days they take calls"), ...DAYS.map((day, i) => tick(`day${i + 1}`, day, String(i + 1)))),
    el("button", { class: "main" }, "Make their code"));
  for (let day = 1; day <= 6; day++) form.elements[`day${day}`].checked = true;
  form.addEventListener("submit", step(async () => {
    const value = (name) => form.elements[name].value.trim();
    const slug = `${value("name")} ${value("area").split(",")[0]}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60).replace(/-$/, "");
    const { code, codeMinutes } = await admin({
      action: "add", slug, name: value("name"), trade: value("trade"), area: value("area"), services: value("services").split(",").map((s) => s.trim()).filter(Boolean),
      phone: value("number").replace(/[\s()-]/g, ""),
      callHours: { days: DAYS.map((_, i) => i + 1).filter((day) => form.elements[`day${day}`].checked), start: value("from"), end: value("until") },
    });
    drawConsent(slug, code, codeMinutes);
  }));
  find("add").replaceChildren(form);
}

function drawConsent(slug, code, minutes) {
  const extra = [["public_example", "Show their quote as a public example"], ["study", "Use their answers, without their name, in the published results"], ["video", "Show their voice, face or workplace in the video"], ["other_directories", "List the business in other agent directories"]];
  const form = el("form", { class: "panel" },
    el("p", {}, "1. Send this code to their number, by SMS or WhatsApp. It lasts ", String(minutes), " minutes. ", el("strong", {}, code)),
    field("code", "2. The code they read back to you", { inputmode: "numeric", maxlength: 6 }),
    el("p", {}, "3. Read this to them:"), find("consent").content.cloneNode(true),
    tick("agreed", "They said yes to all of it"),
    el("fieldset", {}, el("legend", {}, "4. Ask each of these separately. A no is fine."), ...extra.map(([scope, label]) => tick(scope, label))),
    field("method", "How did they agree?", { maxlength: 60, placeholder: "Phone call" }),
    el("button", { class: "main" }, "Save their yes"));
  form.elements.agreed.required = true;
  form.addEventListener("submit", step(async () => {
    const reply = await admin({ action: "verify", slug, code: form.elements.code.value.trim(), consentVersion: 2, agreed: form.elements.agreed.checked, method: form.elements.method.value.trim(), alsoAgreed: extra.map(([scope]) => scope).filter((scope) => form.elements[scope].checked) });
    if (reply.error) throw new Error(reply.error.message);
    drawPublish(slug, reply.page);
  }));
  find("add").replaceChildren(form);
}

function drawPublish(slug, page) {
  const form = el("form", { class: "panel" }, el("p", {}, "5. Show or read them their public page:"),
    el("dl", {}, ...[["Name", page.name], ["Trade", page.trade], ["Area", page.area], ["Services", page.services.join(", ")], ["Calls", `${page.callHours.start} to ${page.callHours.end}, ${page.callHours.days.map((d) => DAYS[d - 1].slice(0, 3)).join(", ")}`]].map(([name, text]) => el("div", {}, el("dt", {}, name), el("dd", {}, text)))),
    tick("seen", "They saw it and are happy"), el("button", { class: "main" }, "Put it online"));
  form.elements.seen.required = true;
  form.addEventListener("submit", step(async () => {
    await admin({ action: "publish", slug, ownerSawPage: true });
    drawAdd();
    await drawOwners();
  }));
  find("add").replaceChildren(form);
}
