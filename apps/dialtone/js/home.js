// The home page: the list of businesses and the ticket this tab holds. site.js and site-actions.js use Home too.

import { api, held, readKey, ringOwner, seeTicket } from "./api.js";
import { quoteCard } from "./card.js";
import { el } from "./dom.js";
import { ticketView } from "./ticket-view.js";

export const SAMPLE = {
  ticketId: "sample", state: "clear", simulated: true, open: false, missing: [], decision: null,
  business: { slug: "demo-welding-mbare", name: "Demo Welding Mbare" },
  job: { item: "Sliding gate", lengthMm: 3000, areaMm2: null, quantity: 1 },
  quote: {
    totalStatus: "incomplete",
    evidence: { amountMinor: { words: "Eighty" }, currency: { words: "US dollars" }, basis: { words: "per metre" }, materials: { words: "with the steel" }, fitting: { words: "fitting is separate" } },
  },
  rows: [
    { label: "Price", text: "80 US dollars per metre" }, { label: "Materials", text: "Included" }, { label: "Fitting", text: "Extra" },
    { label: "Transport", text: "Not confirmed" }, { label: "Tax", text: "Not confirmed" }, { label: "Subtotal", text: "240 US dollars" }, { label: "Good until", text: "17 January 2027" },
  ],
};

export class Home {
  static businesses = [];
  static callsOn = false;
  static ticket = null;

  static async load() {
    const { businesses, callsOn } = await api("GET", "businesses");
    Home.businesses = businesses;
    Home.callsOn = callsOn;
  }

  /** Why the owner cannot be rung now, or null. */
  static ringRefusal({ business, item }) {
    const found = Home.businesses.find((b) => b.slug === business);
    if (!found) return "There is no listed business with that slug. Call find_businesses first.";
    if (!item?.trim()) return "Say what the job is.";
    if (!Home.callsOn || found.isDemo) return `${found.isDemo ? `${found.name} is a demo business with no phone.` : "Live calls are switched off."} Nothing was sent. The visitor can play the owner instead at ${new URL(`play.html?slug=${found.slug}`, document.URL).href}`;
    return null;
  }

  static decideRefusal() {
    if (!Home.ticket?.quote) return "There is no clear quote on this page to decide on.";
    if (Home.ticket.decision) return "The visitor has already decided on this quote.";
    return null;
  }

  static async ring(job) {
    const ticket = await ringOwner({ business: job.business, item: job.item, lengthMm: job.lengthMm ?? null, quantity: job.quantity ?? 1 });
    Home.show();
    return ticket;
  }

  static async decide(decision) {
    const { id, secret } = readKey(held());
    Home.ticket = await api("POST", `tickets/${id}/decision`, { secret, body: { decision } });
    Home.view?.update(Home.ticket);
    return { ok: true, decision, note: "This is an expression of interest, not a purchase." };
  }

  static async refresh() {
    const key = readKey(held());
    Home.ticket = key ? await seeTicket(key) : null;
    return Home.ticket;
  }

  /** Follows the ticket this tab holds, if there is one. */
  static show() {
    const key = readKey(held());
    if (!key) return;
    const box = document.querySelector("#ticket");
    Home.view?.stop();
    Home.view = ticketView(box, key);
    Home.refresh().catch(() => {});
    document.querySelector("#ticket-section").hidden = false;
  }

  static async start() {
    document.querySelector("#sample").replaceChildren(quoteCard(SAMPLE));
    Home.show();
    const list = document.querySelector("#businesses");
    try {
      await Home.load();
      list.replaceChildren(...Home.businesses.map((b) => el("li", {}, el("a", { href: `business.html?slug=${b.slug}` },
        el("strong", {}, b.name, " ", b.isDemo ? el("span", { class: "tag" }, "Demo") : ""), el("span", {}, b.trade), el("span", { class: "soft" }, b.area)))));
      if (!Home.businesses.length) list.replaceChildren(el("li", {}, "No businesses are listed yet."));
    } catch (error) {
      list.replaceChildren(el("li", {}, error.message));
    }
  }
}

if (typeof window !== "undefined" && document.querySelector("#sample")) Home.start();
