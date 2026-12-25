import { api, keyOf } from "./api.js";
import { askInDialog } from "./call-window.js";
import { el } from "./dom.js";
import { jobForm } from "./job-form.js";
import { rememberPlay } from "./phone.js";

const DAYS = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const box = document.querySelector("#business");
const asked = new URLSearchParams(location.search);
try {
  const business = await api("GET", `businesses/${encodeURIComponent(asked.get("slug") ?? "none")}`);
  document.title = `${business.name} · Dialtone`;
  const { callHours: { days, start, end } } = business;
  const { form, read, show } = jobForm({ item: asked.get("item") ?? "", lengthMm: Number(asked.get("lengthMm")) || null, quantity: Number(asked.get("quantity")) || 1 }, "Ask for a price");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    show("");
    try {
      const ticket = await askInDialog({ business, job: read() });
      if (!ticket) return;
      if (ticket.simulated) rememberPlay(ticket);
      location.href = `ticket.html#${keyOf(ticket)}`;
    } catch (error) { show(error.message); }
  });
  const fact = (name, value) => [el("dt", {}, name), el("dd", {}, value)];
  box.replaceChildren(
    el("div", {}, el("h1", {}, business.name), business.isDemo ? el("p", {}, el("span", { class: "tag" }, "Demo"), " An invented business, with no phone behind it.") : null,
      el("dl", { class: "facts" }, ...fact("Trade", business.trade), ...fact("Area", business.area), ...fact("Services", business.services.join(", ") || "Not listed"),
        ...fact("Language", business.language), ...fact("Takes calls", `${days.map((d) => DAYS[d]).join(", ")}, ${start} to ${end} Harare time`))),
    el("div", { class: "panel" }, el("h2", {}, "Ask for a price"), form, el("p", { class: "small soft" }, "You will see the exact question before anything happens.")));
} catch (error) {
  box.replaceChildren(el("div", {}, el("h1", {}, "We can’t show this business"), el("p", {}, error.message), el("a", { class: "button", href: "./" }, "See all businesses")));
}
