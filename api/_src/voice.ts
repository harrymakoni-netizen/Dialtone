// What happens during and after a call.

import { asksToStop, hear, hearAfterYes, moveTo, nextLine, type Ticket } from "@dialtone/quote-engine";
import type { Db } from "./db.ts";
import type { CallUpdate, Turn } from "./provider.ts";
import { event, load, save } from "./store.ts";
import { newTicket, withdrawBusiness } from "./tickets.ts";

export type Spoken = { line: string; hangUp: boolean };

const letters = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Works out the call so far and the next line to say.
 * The whole conversation arrives every time, so it is replayed from the start. If the voice service first
 * sent half a sentence ("Eighty") and then all of it ("Eighty... no, ninety"), the second one simply wins.
 */
export async function answer(db: Db, ticketId: string, turns: Turn[], now: Date): Promise<Spoken> {
  return db.tx(async (query) => {
    const stored = await load(query, ticketId, true);
    if (!stored || stored.ticket.quote.channel !== "phone") return sorry;
    const before = stored.ticket;
    const last = turns.at(-1);

    let after = before;
    if (["placing", "ringing", "talking", "awaiting_yes"].includes(before.state)) {
      after = replay(before, turns, now);
    } else if (last) {
      const turnId = `t${turns.length}`;
      const isNew = !before.answers.some((a) => a.turnId === turnId && letters(a.words) === letters(last.words));
      if (before.state === "clear" && isNew) after = hearAfterYes(before, last.words, turnId, now);
      else if (asksToStop(last.words)) after = hear(before, last.words, turnId, now);
    }
    await save(query, before, after, now);
    if (after.state === "withdrawn" && turns.some((turn) => asksToStop(turn.words))) {
      await withdrawBusiness(query, stored.businessId, now);
    } else if (after.state === "withdrawn") {
      return { line: "I have cancelled that quote. The buyer will not see it. Goodbye.", hangUp: true };
    }
    const next = nextLine(after);
    return next ? { line: next.text, hangUp: next.question === null } : sorry;
  });
}

/** The call connected after we had already given up on it. */
const sorry: Spoken = { line: "Sorry, this request has already ended. Goodbye.", hangUp: true };

function replay(saved: Ticket, turns: Turn[], now: Date): Ticket {
  const { quote } = saved;
  let ticket = moveTo(moveTo(newTicket(quote.job, {
    ticketId: saved.ticketId, quoteId: quote.quoteId, businessSlug: quote.businessSlug,
    businessName: saved.businessName, channel: quote.channel, replaces: quote.replaces,
  }), "placing"), "ringing");
  if (turns.length === 0) return moveTo(saved, "ringing");
  for (const [i, { before, words }] of turns.entries()) {
    const turnId = `t${i + 1}`;
    const line = nextLine(ticket);
    if (!line || line.question === null) break; // the call was already over
    const heardAll = line.question !== "read_back" || letters(before).endsWith(letters(line.text));
    const savedAt = saved.answers.find((a) => a.turnId === turnId)?.at;
    ticket = hear(ticket, words, turnId, savedAt ? new Date(savedAt) : now, heardAll);
  }
  return ticket;
}

/** A signed update from the phone provider. Repeats and late ones change nothing. */
export async function update(db: Db, { ticketId, callId, kind, seconds }: CallUpdate, now: Date): Promise<void> {
  await db.tx(async (query) => {
    const stored = await load(query, ticketId, true);
    if (!stored || callId === "") return;
    // The update can arrive before our own request to dial has returned.
    const [call] = await query("update calls set provider_call_id = coalesce(provider_call_id, $2) where ticket_id = $1 returning provider_call_id", [ticketId, callId]);
    if (call?.provider_call_id !== callId) return;
    if (kind !== "other") await event(query, ticketId, `call_${kind}`, now);

    const to = ({ ringing: "ringing", not_answered: "no_answer", failed: "unknown", ended: "unknown", answered: null, other: null } as const)[kind];
    const after = to ? moveTo(stored.ticket, to) : stored.ticket;
    await save(query, stored.ticket, after, now);
    if (["ended", "not_answered", "failed"].includes(kind)) {
      await query("update calls set ended_at = coalesce(ended_at, $2), billed_seconds = coalesce(billed_seconds, $3), outcome = $4 where ticket_id = $1", [ticketId, now, seconds, after.state]);
    }
  });
}
