// Calls that a person makes. Dialtone writes every line, a person reads it to a real owner on their own phone,
// and types the owner's exact words. This file must never import provider.ts or voice.ts. A test checks it.

import { asksToStop, hear, hearAfterYes, moveTo, nextLine, type Job, type Line } from "@dialtone/quote-engine";
import type { Db } from "./db.ts";
import { Refusal } from "./http.ts";
import { hash, randomId } from "./secrets.ts";
import { deleteOldWords, insert, load, save, type Stored } from "./store.ts";
import { callsAreStopped, isWithinHours, LIMITS, newTicket, settleOldCalls, startOfDay, withdrawBusiness } from "./tickets.ts";
import { OPEN, view } from "./view.ts";

const show = (stored: Stored, now: Date, line: Line | null) =>
  ({ ...view(stored, now), says: line?.text ?? null, ended: !line || line.question === null, turn: stored.ticket.asked.length + 1 });

/** The same rules as an automated call: consent, a proven number, calling hours, the daily limit and the off switch. */
export async function start(db: Db, slug: string, job: Job, callerOrigin: string, now: Date) {
  return db.tx(async (query) => {
    await query("select pg_advisory_xact_lock(4051)");
    await deleteOldWords(query, now);
    await settleOldCalls(query, now);
    if (await callsAreStopped(query)) throw new Refusal(503, "calls_stopped", "All calls are stopped for now.");
    const [business] = await query("select b.*, c.verified_at from businesses b left join owner_contacts c on c.business_id = b.id where b.slug = $1", [slug]);
    if (!business || business.state !== "listed") throw new Refusal(404, "not_listed", "That business is not taking requests.");
    if (business.is_demo) throw new Refusal(409, "demo_business", "This is a demo business with no owner. Use play mode for it.");
    const [consent] = await query("select 1 from consents where business_id = $1 and scope = 'calls' and withdrawn_at is null", [business.id]);
    if (!consent || !business.verified_at) throw new Refusal(409, "no_consent", "This owner has not agreed to take calls.");
    if (!isWithinHours(business.call_hours, now)) throw new Refusal(409, "outside_hours", `This owner takes calls from ${business.call_hours.start} to ${business.call_hours.end}, Harare time, on the days they chose.`);
    const [busy] = await query("select 1 from tickets where business_id = $1 and channel <> 'simulated' and state = any($2)", [business.id, OPEN]);
    if (busy) throw new Refusal(409, "owner_busy", "There is already a call open with this owner. Finish that one first.");
    const [today] = await query("select count(*) as n from tickets where business_id = $1 and channel <> 'simulated' and created_at >= $2", [business.id, startOfDay(now)]);
    if (Number(today!.n) >= LIMITS.ownerPerDay) throw new Refusal(429, "owner_limit", "This owner has had the most calls we allow in a day. Try again tomorrow.");

    const [id, secret] = [randomId(), randomId()];
    const ticket = newTicket(job, { ticketId: id, quoteId: randomId(), businessSlug: slug, businessName: business.name, channel: "relayed" });
    const more = { businessId: business.id, sessionHash: hash(randomId()), secretHash: hash(secret), decision: null, createdAt: now };
    await insert(query, ticket, { ...more, requestHash: hash(randomId()), callerOrigin, now });
    const ringing = moveTo(moveTo(ticket, "placing"), "ringing");
    await save(query, ticket, ringing, now);
    return { ...show({ ...more, ticket: ringing }, now, nextLine(ringing)), secret };
  });
}

export async function reply(db: Db, id: string, said: { turn: number; words: string; hangUp: boolean }, now: Date) {
  return db.tx(async (query) => {
    await settleOldCalls(query, now);
    const stored = await load(query, id, true);
    if (!stored || stored.ticket.quote.channel !== "relayed") throw new Refusal(404, "not_found", "There is no call like that.");
    const { ticket } = stored;
    let after = ticket;
    const isNext = said.turn === ticket.asked.length + 1;
    if (said.hangUp) {
      if (OPEN.includes(ticket.state)) after = moveTo(ticket, ticket.asked.length === 0 ? "no_answer" : "unknown");
    } else if (ticket.state === "clear") after = hearAfterYes(ticket, said.words, `t${said.turn}`, now);
    else if (isNext && nextLine(ticket)?.question) after = hear(ticket, said.words, `t${said.turn}`, now);
    await save(query, ticket, after, now);
    if (after.state === "withdrawn" && after !== ticket) {
      if (asksToStop(said.words)) await withdrawBusiness(query, stored.businessId, now);
      else return { ...show({ ...stored, ticket: after }, now, null), says: "I have cancelled that quote. The buyer will not see it. Goodbye." };
    }
    return show({ ...stored, ticket: after }, now, said.hangUp ? null : nextLine(after));
  });
}
