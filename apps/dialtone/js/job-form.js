// The job a buyer types: what, how long, how many.

import { el } from "./dom.js";

export function jobForm({ item = "", lengthMm = null, quantity = 1 } = {}, submit = "Continue") {
  const field = (name, label, attributes) => el("div", { class: "field" }, el("label", { for: `job-${name}` }, label), el("input", { id: `job-${name}`, name, ...attributes }));
  const problem = el("p", { class: "notice", role: "alert", hidden: true });
  const form = el("form", {},
    field("job", "What do you need?", { required: true, maxlength: 140, value: item, placeholder: "Sliding gate", autocomplete: "off" }),
    el("div", { class: "row" },
      field("metres", "Length in metres (optional)", { inputmode: "decimal", value: lengthMm ? lengthMm / 1000 : "", autocomplete: "off" }),
      field("quantity", "How many?", { type: "number", min: 1, max: 999, value: quantity, required: true })),
    problem, el("div", { class: "buttons" }, el("button", { class: "main" }, submit)));
  const read = () => {
    const metres = form.elements.metres.value.trim().replace(",", ".");
    if (metres && !(Number(metres) >= 0.001 && Number(metres) <= 10000)) throw new Error("Write the length as a number of metres, such as 3 or 2.5.");
    return { item: form.elements.job.value.trim(), lengthMm: metres ? Math.round(Number(metres) * 1000) : null, areaMm2: null, quantity: Number(form.elements.quantity.value) };
  };
  return { form, read, show: (message) => { problem.textContent = message; problem.hidden = !message; } };
}
