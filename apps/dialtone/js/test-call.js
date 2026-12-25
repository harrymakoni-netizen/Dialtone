// One button, one call, to the one number in TEST_PHONE.
import { keyOf, ringOwner } from "./api.js";

const form = document.querySelector("form");
const problem = document.querySelector("#problem");
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!event.isTrusted) return;
  const button = form.querySelector("button");
  button.disabled = true; // it stays off after an unclear result, so that one page can never ring twice
  try {
    const ticket = await ringOwner({ business: "test-phone", item: "Sliding gate", lengthMm: 3000, quantity: 1 }, { authorization: `Bearer ${form.elements.secret.value}` });
    form.elements.secret.value = "";
    location.href = `ticket.html#${keyOf(ticket)}`;
  } catch (error) {
    problem.textContent = `${error.message} Reload the page to try again.`;
    problem.hidden = false;
  }
});
