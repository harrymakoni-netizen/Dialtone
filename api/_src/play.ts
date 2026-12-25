// Play the owner: the same quote engine with typed answers.
// This file must never import provider.ts, tickets.ts or voice.ts. A test checks it.

import { createTicket, hear, moveTo, nextLine } from "@dialtone/quote-engine";
import type { Job, Line } from "@dialtone/quote-engine";
import type { Db } from "./db.ts";
import { Refusal } from "./http.ts";
import { hash, randomId, same } from "./secrets.ts";
import { deleteOldWords, insert, save, type Stored } from "./store.ts";
import { loadWithSecret, view } from "./view.ts";

const show = (stored: Stored, now: Date, line: Line | null) =>
  ({ ...view(stored, now), says: line?.text ?? null, ended: !line || line.question === null, turn: stored.ticket.asked.length + 1 });

export async function start(db: Db, slug: string, job: Job, session: string, callerOrigin: string, now: Date) {
  return db.tx(async (query) => {
    await deleteOldWords(query, now);
    const [business] = await query("select * from businesses where slug = $1 and state = 'listed'", [slug]);
    if (!business) throw new Refusal(404, "not_listed", "There is no listed business with that name.");
    const [id, secret] = [randomId(), randomId()];
    let ticket;
    try {
      ticket = createTicket(job, { ticketId: id, quoteId: randomId(), businessSlug: slug, businessName: business.name, channel: "simulated" });
    } catch (error) {
      throw error instanceof RangeError ? new Refusal(400, "bad_job", error.message.replace(/^job\./, "")) : error;
    }
    const more = { businessId: business.id, sessionHash: hash(session), secretHash: hash(secret), decision: null, createdAt: now };
    await insert(query, ticket, { ...more, requestHash: hash(randomId()), callerOrigin, now });
    const ringing = moveTo(moveTo(ticket, "placing"), "ringing");
    await save(query, ticket, ringing, now);
    return { ...show({ ...more, ticket: ringing }, now, nextLine(ringing)), secret };
  });
}

export async function reply(db: Db, id: string, secret: string, session: string, said: { turn: number; words: string; hangUp: boolean }, now: Date) {
  return db.tx(async (query) => {
    const stored = await loadWithSecret(query, id, secret, now, true);
    const { ticket } = stored;
    if (ticket.quote.channel !== "simulated" || !same(hash(session), stored.sessionHash)) throw new Refusal(403, "not_yours", "This is not a play ticket from this browser.");
    let after = ticket;
    if (said.hangUp) after = moveTo(ticket, ticket.asked.length === 0 ? "no_answer" : "unknown");
    else if (said.turn === ticket.asked.length + 1 && nextLine(ticket)?.question) after = hear(ticket, said.words, `t${said.turn}`, now);
    await save(query, ticket, after, now);
    return show({ ...stored, ticket: after }, now, said.hangUp ? null : nextLine(after));
  });
}
