import { api, keyOf, startPlay } from "./api.js";
import { el } from "./dom.js";
import { jobForm } from "./job-form.js";
import { rememberPlay } from "./phone.js";

const box = document.querySelector("#start");
try {
  const { businesses } = await api("GET", "businesses");
  const wanted = new URLSearchParams(location.search).get("slug");
  const select = el("select", { id: "who", name: "who" }, ...businesses.map((b) => el("option", { value: b.slug, selected: b.slug === (wanted ?? businesses.find((x) => x.isDemo && /weld/i.test(x.trade))?.slug) }, `${b.name}, ${b.trade}`)));
  const { form, read, show } = jobForm({ item: "Sliding gate", lengthMm: 3000 }, "Start the simulated call");
  form.prepend(el("div", { class: "field" }, el("label", { for: "who" }, "Who are you playing?"), select));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    show("");
    try {
      const ticket = await startPlay({ business: select.value, ...read() });
      rememberPlay(ticket);
      location.href = `ticket.html#${keyOf(ticket)}`;
    } catch (error) { show(error.message); }
  });
  box.replaceChildren(form);
} catch (error) {
  box.replaceChildren(el("p", { class: "notice" }, error.message));
}
